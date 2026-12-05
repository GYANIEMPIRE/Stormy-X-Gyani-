// Supabase Edge Function Backend for Team Tornado (Full API + 24x7 Telegram Bot Webhooks)
// Deploy via Supabase Dashboard (Edge Functions -> api- -> Code -> index.ts -> Deploy updates)
// or via Supabase CLI:
//   supabase functions deploy api --no-verify-jwt
// Configure Secrets in Supabase Dashboard -> Edge Functions -> Secrets:
//   TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID, ADMIN_PASSCODE, SUPPORT_BOT_TOKEN (optional),
//   SESSION_SECRET (optional), TELEGRAM_WEBHOOK_SECRET (optional), DB_SERVICE_KEY (optional)

type RequestCategory = 'removal' | 'recovery';

type TargetType =
  | 'Channel Link'
  | 'Group Link'
  | 'Account Username'
  | 'Bot Username'
  | 'Instagram Profile';

type RequestStatus =
  | 'Pending'
  | 'Waiting for Admin Price'
  | 'Price Sent'
  | 'Confirmed'
  | 'In Review'
  | 'Resolved'
  | 'Cancelled'
  | 'Declined';

interface ConversationMessage {
  id: string;
  sender: 'system' | 'user' | 'admin';
  text: string;
  timestamp: string;
  action?: string;
}

interface SupportRequestRecord {
  requestId: string;
  requestType: RequestCategory;
  fullName: string;
  telegramUsername: string;
  targetType: TargetType;
  targetValue: string;
  reason: string;
  banReason?: string;
  bannedMessage?: string;
  hasScreenshot?: boolean;
  additionalDetails?: string;
  status: RequestStatus;
  submittedAt: string;
  telegramDelivered: boolean;
  supportChatUrl?: string;
  userChatId?: string;
  userTelegramId?: number;
  userTelegramFirstName?: string;
  userTelegramFullName?: string;
  userTelegramHandle?: string;
  userConfirmedStart?: boolean;
  priceQuote?: string;
  priceMessage?: string;
  priceSentAt?: string;
  priceDecision?: 'proceed' | 'cancel';
  priceDecidedAt?: string;
  paymentConfirmedAt?: string;
  cancelledAt?: string;
  conversation?: ConversationMessage[];
}

interface SupportRequestRow {
  request_id: string;
  request_type: RequestCategory;
  full_name: string;
  telegram_username: string;
  target_type: TargetType;
  target_value: string;
  reason: string;
  ban_reason?: string | null;
  banned_message?: string | null;
  has_screenshot?: boolean | null;
  additional_details?: string | null;
  status: RequestStatus;
  submitted_at: string;
  telegram_delivered?: boolean | null;
  support_chat_url?: string | null;
  user_chat_id?: string | null;
  user_telegram_id?: number | string | null;
  user_telegram_first_name?: string | null;
  user_telegram_full_name?: string | null;
  user_telegram_handle?: string | null;
  user_confirmed_start?: boolean | null;
  price_quote?: string | null;
  price_message?: string | null;
  price_sent_at?: string | null;
  price_decision?: 'proceed' | 'cancel' | null;
  price_decided_at?: string | null;
  payment_confirmed_at?: string | null;
  cancelled_at?: string | null;
  conversation?: ConversationMessage[] | null;
}

interface BotUserEntry {
  chatId: string;
  username?: string;
  firstName?: string;
  lastSeenAt: string;
}

interface BotAdminEntry {
  chatId: string;
  addedBy: string;
  addedAt: string;
}

interface WebPushSubscriptionData {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

interface StoredPushSubscription {
  id: string;
  requestId: string;
  siteUrl: string;
  subscription: WebPushSubscriptionData;
  createdAt: string;
}

interface VapidKeysStore {
  publicKey: string;
  privateKey: string;
}

interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TelegramPhotoSize {
  file_id: string;
  file_unique_id?: string;
  width?: number;
  height?: number;
  file_size?: number;
}

interface TelegramDocument {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

interface TelegramMessage {
  message_id: number;
  chat: {id: number; type?: string};
  from?: TelegramUser;
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
  document?: TelegramDocument;
  media_group_id?: string;
  contact?: {phone_number?: string};
  reply_to_message?: {
    message_id?: number;
    text?: string;
    caption?: string;
  };
}

interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

interface TelegramMyChatMember {
  chat: {
    id: number;
    type: string;
    username?: string;
    first_name?: string;
    last_name?: string;
  };
  from: TelegramUser;
  new_chat_member?: {
    status?: string;
  };
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
  my_chat_member?: TelegramMyChatMember;
}

interface TelegramWebhookInfo {
  url?: string;
  pending_update_count?: number;
  last_error_message?: string;
  allowed_updates?: string[];
}

type BotRole = 'support' | 'admin';

const TARGET_TYPE_OPTIONS: TargetType[] = [
  'Channel Link',
  'Group Link',
  'Account Username',
  'Bot Username',
  'Instagram Profile',
];

const REQUEST_STATUS_OPTIONS: RequestStatus[] = [
  'Pending',
  'Waiting for Admin Price',
  'Price Sent',
  'Confirmed',
  'In Review',
  'Resolved',
  'Cancelled',
  'Declined',
];

const SUPPORT_BOT_USERNAME = 'HelpLine24x7bot';
const DEFAULT_PUBLIC_SITE_URL = 'https://stormy-x-gyani.gyanixstormy.workers.dev';
const REQUEST_ID_REGEX = /^(REMOVAL|RECOVERY)-[0-9A-F]{10,16}$/;
const LEGACY_REQUEST_ID_REGEX = /^TT-(RMV|RCV)-[0-9A-F]{8,14}$/;
const CANCELLED_ORDER_RETENTION_MS = 24 * 60 * 60 * 1000;

const recentIdempotencyKeys = new Map<string, number>();
const recentFingerprints = new Map<string, number>();
const processedTelegramUpdateIds = new Set<string>();
const recentAckedMediaGroups = new Set<string>();
const clearedReplyKeyboardChats = new Set<string>();

let webhooksEnsuredAt = 0;
let webhooksInFlight: Promise<{ok: boolean; supportUrl?: string; adminUrl?: string; error?: string}> | null = null;

declare const Deno: {
  env: {
    get(key: string): string | undefined;
  };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

function getEnv(key: string): string {
  return (Deno.env.get(key) || '').trim().replace(/^['"]+|['"]+$/g, '');
}

function getAdminBotToken(): string {
  return getEnv('TELEGRAM_BOT_TOKEN');
}

function getSupportBotToken(): string {
  return getEnv('SUPPORT_BOT_TOKEN') || getAdminBotToken();
}

function getAdminChatId(): string {
  return getEnv('TELEGRAM_ADMIN_CHAT_ID');
}

function getTokenForRole(role: BotRole): string {
  return role === 'support' ? getSupportBotToken() : getAdminBotToken();
}

function getSupabaseConfig(): {baseUrl: string; apiKey: string} | null {
  const rawUrl = getEnv('SUPABASE_URL');
  const rawProjectId = getEnv('SUPABASE_PROJECT_ID');
  let baseUrl = '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' || parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        baseUrl = `${parsed.origin}${parsed.pathname.replace(/\/(?:rest\/v1)?\/?$/, '')}`.replace(/\/+$/, '');
      }
    } catch {
      baseUrl = '';
    }
  } else if (rawProjectId && /^[a-z0-9-]{6,40}$/i.test(rawProjectId)) {
    baseUrl = `https://${rawProjectId}.supabase.co`;
  }

  const apiKey =
    getEnv('DB_SERVICE_KEY') ||
    getEnv('SUPABASE_SECRET_KEY') ||
    getEnv('SUPABASE_CUSTOM_SECRET_KEY') ||
    getEnv('SUPABASE_SERVICE_ROLE_KEY') ||
    getEnv('SUPABASE_PUBLISHABLE_KEY') ||
    getEnv('SUPABASE_ANON_KEY');

  if (!baseUrl || !apiKey) return null;
  return {baseUrl, apiKey};
}

function buildSupabaseHeaders(apiKey: string, extra?: Record<string, string>): Headers {
  const headers = new Headers();
  headers.set('apikey', apiKey);
  if (apiKey.startsWith('eyJ')) {
    headers.set('Authorization', `Bearer ${apiKey}`);
  }
  headers.set('Content-Type', 'application/json');
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      headers.set(k, v);
    }
  }
  return headers;
}

async function supabaseFetch(
  table: string,
  params?: URLSearchParams,
  init?: RequestInit & {extraHeaders?: Record<string, string>}
): Promise<Response | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;
  const query = params && params.toString() ? `?${params.toString()}` : '';
  const url = `${cfg.baseUrl}/rest/v1/${encodeURIComponent(table)}${query}`;
  return fetch(url, {
    ...init,
    headers: buildSupabaseHeaders(cfg.apiKey, init?.extraHeaders),
  });
}

function mapRowToRequest(row: SupportRequestRow): SupportRequestRecord {
  const numericTgId =
    typeof row.user_telegram_id === 'number'
      ? row.user_telegram_id
      : typeof row.user_telegram_id === 'string' && /^\d+$/.test(row.user_telegram_id)
        ? Number(row.user_telegram_id)
        : undefined;
  return {
    requestId: row.request_id,
    requestType: row.request_type,
    fullName: row.full_name,
    telegramUsername: row.telegram_username,
    targetType: row.target_type,
    targetValue: row.target_value,
    reason: row.reason,
    banReason: row.ban_reason || undefined,
    bannedMessage: row.banned_message || undefined,
    hasScreenshot: Boolean(row.has_screenshot),
    additionalDetails: row.additional_details || undefined,
    status: row.status,
    submittedAt: row.submitted_at,
    telegramDelivered: Boolean(row.telegram_delivered),
    supportChatUrl: row.support_chat_url || undefined,
    userChatId: row.user_chat_id || undefined,
    userTelegramId: numericTgId,
    userTelegramFirstName: row.user_telegram_first_name || undefined,
    userTelegramFullName: row.user_telegram_full_name || undefined,
    userTelegramHandle: row.user_telegram_handle || undefined,
    userConfirmedStart: row.user_confirmed_start ? true : undefined,
    priceQuote: row.price_quote || undefined,
    priceMessage: row.price_message || undefined,
    priceSentAt: row.price_sent_at || undefined,
    priceDecision: row.price_decision || undefined,
    priceDecidedAt: row.price_decided_at || undefined,
    paymentConfirmedAt: row.payment_confirmed_at || undefined,
    cancelledAt: row.cancelled_at || undefined,
    conversation: Array.isArray(row.conversation) ? row.conversation : undefined,
  };
}

function mapRequestToRow(record: SupportRequestRecord): SupportRequestRow {
  return {
    request_id: record.requestId,
    request_type: record.requestType,
    full_name: record.fullName,
    telegram_username: record.telegramUsername,
    target_type: record.targetType,
    target_value: record.targetValue,
    reason: record.reason,
    ban_reason: record.banReason ?? null,
    banned_message: record.bannedMessage ?? null,
    has_screenshot: Boolean(record.hasScreenshot),
    additional_details: record.additionalDetails ?? null,
    status: record.status,
    submitted_at: record.submittedAt,
    telegram_delivered: Boolean(record.telegramDelivered),
    support_chat_url: record.supportChatUrl ?? null,
    user_chat_id: record.userChatId ?? null,
    user_telegram_id: record.userTelegramId ?? null,
    user_telegram_first_name: record.userTelegramFirstName ?? null,
    user_telegram_full_name: record.userTelegramFullName ?? null,
    user_telegram_handle: record.userTelegramHandle ?? null,
    user_confirmed_start: Boolean(record.userConfirmedStart),
    price_quote: record.priceQuote ?? null,
    price_message: record.priceMessage ?? null,
    price_sent_at: record.priceSentAt ?? null,
    price_decision: record.priceDecision ?? null,
    price_decided_at: record.priceDecidedAt ?? null,
    payment_confirmed_at: record.paymentConfirmedAt ?? null,
    cancelled_at: record.cancelledAt ?? null,
    conversation: Array.isArray(record.conversation) ? record.conversation : [],
  };
}

function isAllowedCorsOrigin(rawOrigin?: string | null): rawOrigin is string {
  if (!rawOrigin) return false;
  try {
    const parsed = new URL(rawOrigin);
    return (
      parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))
    );
  } catch {
    return false;
  }
}

function corsHeaders(origin?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey',
  };
  if (isAllowedCorsOrigin(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return headers;
}

function jsonResponse(body: unknown, status = 200, origin?: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders(origin),
    },
  });
}

function sanitizeText(input: unknown, maxLength: number): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[<>]/g, '')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, maxLength);
}

function escapeTelegramHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function containsSensitiveCredentials(text: string): boolean {
  const lower = text.toLowerCase();
  const patterns = [
    /\b(?:otp|login\s*code|verification\s*code|2fa\s*code|passcode|password)\s*[:=]\s*\S+/i,
    /\bmy\s+(?:telegram\s+)?password\s+is\b/i,
    /\bcode\s+from\s+telegram\s*[:=]?\s*\d{4,8}\b/i,
  ];
  if (lower.includes('telegram password:') || lower.includes('otp code:')) return true;
  return patterns.some((pattern) => pattern.test(text));
}

function normalizeTelegramUsername(raw: string): {valid: boolean; normalized: string} {
  const cleaned = raw.trim().replace(/^@+/, '');
  if (!/^[a-zA-Z][a-zA-Z0-9_]{2,31}$/.test(cleaned)) {
    return {valid: false, normalized: ''};
  }
  return {valid: true, normalized: `@${cleaned}`};
}

function validateTargetValue(
  targetType: TargetType,
  rawTarget: string
): {valid: boolean; normalized: string; error?: string} {
  const trimmed = rawTarget.trim();
  if (!trimmed || trimmed.length < 3 || trimmed.length > 200) {
    return {valid: false, normalized: '', error: 'Target link or username must be between 3 and 200 characters.'};
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) {
    return {valid: false, normalized: '', error: 'Invalid target URL scheme.'};
  }

  if (targetType === 'Instagram Profile') {
    if (trimmed.startsWith('@') || !trimmed.includes('/')) {
      const handle = trimmed.replace(/^@+/, '');
      if (!/^[a-zA-Z0-9._]{1,30}$/.test(handle)) {
        return {valid: false, normalized: '', error: 'Please enter a valid Instagram username or profile link.'};
      }
      return {valid: true, normalized: `https://instagram.com/${handle}`};
    }
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const url = new URL(withProtocol);
      const igHosts = new Set(['instagram.com', 'www.instagram.com']);
      if (!igHosts.has(url.hostname.toLowerCase()) || !url.pathname || url.pathname === '/') {
        return {valid: false, normalized: '', error: 'Please enter a valid Instagram profile link or @username.'};
      }
      return {valid: true, normalized: url.toString()};
    } catch {
      return {valid: false, normalized: '', error: 'Please enter a valid Instagram profile link or @username.'};
    }
  }

  if (targetType === 'Account Username' || targetType === 'Bot Username') {
    if (targetType === 'Account Username') {
      const chatIdCandidate = trimmed.replace(/^id:\s*/i, '').trim();
      if (/^-?\d{5,20}$/.test(chatIdCandidate)) {
        return {valid: true, normalized: chatIdCandidate};
      }
    }
    const withoutTme = trimmed
      .replace(/^https?:\/\/(?:www\.)?t\.me\//i, '')
      .replace(/^t\.me\//i, '')
      .replace(/^@+/, '')
      .split(/[/?#]/)[0];
    if (!/^[a-zA-Z][a-zA-Z0-9_]{2,31}$/.test(withoutTme)) {
      return {valid: false, normalized: '', error: `Please provide a valid Telegram ${targetType.toLowerCase()}.`};
    }
    if (targetType === 'Bot Username' && !withoutTme.toLowerCase().endsWith('bot')) {
      return {valid: false, normalized: '', error: 'Bot usernames on Telegram normally end with "bot".'};
    }
    return {valid: true, normalized: `@${withoutTme}`};
  }

  if (trimmed.startsWith('@')) {
    const handle = trimmed.slice(1);
    if (!/^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(handle)) {
      return {valid: false, normalized: '', error: 'Invalid Telegram @handle format.'};
    }
    return {valid: true, normalized: `https://t.me/${handle}`};
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withProtocol);
    const allowedHosts = new Set(['t.me', 'telegram.me', 'telegram.dog', 'www.t.me']);
    if (!allowedHosts.has(url.hostname.toLowerCase()) || !url.pathname || url.pathname === '/') {
      return {valid: false, normalized: '', error: 'Please enter a valid Telegram link (https://t.me/...) or @username.'};
    }
    return {valid: true, normalized: url.toString()};
  } catch {
    return {valid: false, normalized: '', error: 'Please enter a valid Telegram link (https://t.me/...) or @username.'};
  }
}

function isValidRequestId(requestId: string, expectedType?: RequestCategory): boolean {
  if (expectedType === 'removal') return /^REMOVAL-[0-9A-F]{10,16}$/.test(requestId);
  if (expectedType === 'recovery') return /^RECOVERY-[0-9A-F]{10,16}$/.test(requestId);
  return REQUEST_ID_REGEX.test(requestId) || LEGACY_REQUEST_ID_REGEX.test(requestId);
}

function randomHex(byteCount: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteCount));
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function generateRequestId(requestType: RequestCategory): string {
  const prefix = requestType === 'removal' ? 'REMOVAL' : 'RECOVERY';
  const randomCode = randomHex(4).toUpperCase();
  const timeSuffix = Date.now().toString().slice(-4);
  return `${prefix}-${timeSuffix}${randomCode}`;
}

function buildSupportDeepLink(requestType: RequestCategory, requestId: string): string {
  if (!isValidRequestId(requestId, requestType)) {
    throw new Error('Invalid Request ID or Request Type.');
  }
  return `https://t.me/${SUPPORT_BOT_USERNAME}?start=${encodeURIComponent(requestId)}`;
}

function buildTelegramMessage(record: SupportRequestRecord): string {
  const header = record.requestType === 'removal' ? '🔔 NEW REMOVAL REQUEST' : '🔔 NEW RECOVERY REQUEST';
  const dateStr = new Date(record.submittedAt).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const lines = [
    `<b>${header}</b>`,
    '',
    `👤 <b>Name:</b> ${escapeTelegramHtml(record.fullName)}`,
    `🆔 <b>Username:</b> ${escapeTelegramHtml(record.telegramUsername)}`,
    `🎯 <b>Target Type:</b> ${escapeTelegramHtml(record.targetType)}`,
    `🔗 <b>Target:</b> ${escapeTelegramHtml(record.targetValue)}`,
  ];
  if (record.banReason) lines.push(`🚫 <b>Ban Reason:</b> ${escapeTelegramHtml(record.banReason)}`);
  if (record.bannedMessage) {
    const label = record.targetType === 'Account Username' ? '📋 <b>Account Details:</b>' : '💬 <b>Banned Message:</b>';
    lines.push(`${label} ${escapeTelegramHtml(record.bannedMessage)}`);
  } else if (!record.banReason) {
    lines.push(`📝 <b>Reason:</b> ${escapeTelegramHtml(record.reason)}`);
  }
  if (record.hasScreenshot) lines.push('📸 <b>Screenshot:</b> Attached below');
  if (record.additionalDetails) lines.push(`📎 <b>Additional Details:</b> ${escapeTelegramHtml(record.additionalDetails)}`);
  lines.push(`📅 <b>Date:</b> ${escapeTelegramHtml(dateStr)}`, `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(record.requestId)}</code>`);
  return lines.join('\n');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function deriveWebhookSecret(botToken: string): Promise<string> {
  const explicit = getEnv('TELEGRAM_WEBHOOK_SECRET');
  if (explicit) return explicit;
  return (await sha256Hex(`${botToken}:team-tornado-webhook`)).slice(0, 32);
}

function timingSafeEqualStrings(a: string, b: string): boolean {
  const aBytes = new TextEncoder().encode(a);
  const bBytes = new TextEncoder().encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

async function hashPasscodePbkdf2(passcode: string, saltHex?: string): Promise<{salt: string; hash: string}> {
  const saltBytes = saltHex
    ? new Uint8Array((saltHex.match(/.{1,2}/g) || []).map((b) => Number.parseInt(b, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const salt = Array.from(saltBytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(passcode), {name: 'PBKDF2'}, false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations: 100_000}, baseKey, 256);
  const hash = Array.from(new Uint8Array(derived)).map((b) => b.toString(16).padStart(2, '0')).join('');
  return {salt, hash};
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function getTokenSecret(): string {
  return getEnv('SESSION_SECRET') || getEnv('ADMIN_PASSCODE') || getEnv('TELEGRAM_BOT_TOKEN') || 'team-tornado-supabase-signing-fallback';
}

async function createAdminToken(): Promise<string> {
  const payload = {role: 'admin', iat: Date.now(), exp: Date.now() + 8 * 60 * 60 * 1000};
  const encoded = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(getTokenSecret()), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  const sig = toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded))));
  return `${encoded}.${sig}`;
}

async function verifyAdminToken(token: string): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  try {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(getTokenSecret()), {name: 'HMAC', hash: 'SHA-256'}, false, ['verify']);
    const sigBytes = fromBase64Url(parts[1]);
    const valid = await crypto.subtle.verify('HMAC', key, sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer, new TextEncoder().encode(parts[0]));
    if (!valid) return false;
    const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0]))) as {role?: string; exp?: number};
    return decoded.role === 'admin' && typeof decoded.exp === 'number' && decoded.exp > Date.now();
  } catch {
    return false;
  }
}

async function requireAdmin(request: Request): Promise<boolean> {
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  return verifyAdminToken(auth.slice(7).trim());
}

async function callTelegramApi<T = unknown>(
  botToken: string,
  method: string,
  payload: Record<string, unknown>,
  timeoutMs = 10000
): Promise<{ok: boolean; result?: T; description?: string; errorCode?: number}> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
      description?: string;
      error_code?: number;
    } | null;
    if (!response.ok || !data?.ok) {
      return {
        ok: false,
        description: data?.description || `HTTP ${response.status}`,
        errorCode: data?.error_code || response.status,
      };
    }
    return {ok: true, result: data.result};
  } catch {
    return {ok: false, description: 'Unable to reach Telegram API.'};
  }
}

async function fetchTelegramBotUsername(botToken: string): Promise<string | null> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${botToken}/getMe`, {
      signal: AbortSignal.timeout(4000),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: {username?: string};
    } | null;
    if (res.ok && data?.ok && data.result?.username) {
      return `@${data.result.username}`;
    }
    return null;
  } catch {
    return null;
  }
}

async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  text: string,
  extra?: Record<string, unknown>
): Promise<{ok: boolean; error?: string}> {
  if (!botToken || !chatId) {
    return {ok: false, error: 'Telegram Bot token or Chat ID is missing.'};
  }
  const payload: Record<string, unknown> = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...(extra || {}),
  };
  if (!('reply_markup' in payload)) {
    payload.reply_markup = {remove_keyboard: true};
  }
  const res = await callTelegramApi(botToken, 'sendMessage', payload);
  if (!res.ok) {
    return {ok: false, error: res.description || 'Telegram sendMessage failed.'};
  }
  return {ok: true};
}

async function sendTemporaryTelegramMessage(
  botToken: string,
  chatId: string,
  text: string,
  deleteAfterMs = 1500
): Promise<void> {
  if (!botToken || !chatId) return;
  const res = await callTelegramApi<{message_id?: number}>(botToken, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    disable_notification: true,
    reply_markup: {remove_keyboard: true},
  });
  const msgId = res.ok ? res.result?.message_id : undefined;
  if (typeof msgId === 'number') {
    await new Promise((r) => setTimeout(r, Math.min(deleteAfterMs, 1800)));
    await callTelegramApi(botToken, 'deleteMessage', {
      chat_id: chatId,
      message_id: msgId,
    });
  }
}

async function sendTelegramPhoto(
  botToken: string,
  chatId: string,
  bytes: Uint8Array,
  mimeType: string,
  fileName: string,
  caption: string,
  replyMarkup?: Record<string, unknown>
): Promise<{ok: boolean; error?: string}> {
  try {
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append(
      'photo',
      new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
        type: mimeType,
      }),
      fileName
    );
    form.append('caption', caption.slice(0, 1020));
    form.append('parse_mode', 'HTML');
    if (replyMarkup) {
      form.append('reply_markup', JSON.stringify(replyMarkup));
    }
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(20000),
    });
    const data = (await res.json().catch(() => null)) as {ok?: boolean; description?: string} | null;
    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.description || `HTTP ${res.status}`};
    }
    return {ok: true};
  } catch {
    return {ok: false, error: 'Failed to upload photo to Telegram.'};
  }
}

async function sendPaymentQrPhoto(
  botToken: string,
  chatId: string,
  assetFilename: string,
  caption: string,
  replyMarkup?: Record<string, unknown>
): Promise<{ok: boolean; error?: string}> {
  const configuredSite = getEnv('PUBLIC_SITE_URL') || DEFAULT_PUBLIC_SITE_URL;
  let safeOrigin = DEFAULT_PUBLIC_SITE_URL;
  try {
    const parsed = new URL(configuredSite);
    if (parsed.protocol === 'https:') {
      safeOrigin = parsed.origin;
    }
  } catch {
    safeOrigin = DEFAULT_PUBLIC_SITE_URL;
  }

  const safeFile = assetFilename.replace(/[^a-zA-Z0-9._-]/g, '');
  const assetUrl = `${safeOrigin}/assets/aistudio/${safeFile}`;

  try {
    const assetRes = await fetch(assetUrl, {signal: AbortSignal.timeout(8000)});
    if (assetRes.ok) {
      const buf = new Uint8Array(await assetRes.arrayBuffer());
      const ext = safeFile.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
      const uploadRes = await sendTelegramPhoto(
        botToken,
        chatId,
        buf,
        ext,
        safeFile,
        caption,
        replyMarkup
      );
      if (uploadRes.ok) return uploadRes;
    }
  } catch {
    // Fall back to URL / text below
  }

  const directPayload: Record<string, unknown> = {
    chat_id: chatId,
    photo: assetUrl,
    caption: caption.slice(0, 1020),
    parse_mode: 'HTML',
  };
  if (replyMarkup) {
    directPayload.reply_markup = replyMarkup;
  }
  const directUrlRes = await callTelegramApi(botToken, 'sendPhoto', directPayload);
  if (directUrlRes.ok) return {ok: true};
  return {ok: false, error: directUrlRes.description || 'QR image unavailable'};
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function normalizeRoutePath(rawPathname: string): string {
  let p = rawPathname.replace(/^\/functions\/v1\/[^/]+/, '');
  const apiIdx = p.indexOf('/api/');
  if (apiIdx !== -1) {
    p = p.slice(apiIdx);
  } else if (p === '/api' || p.endsWith('/api')) {
    p = '/api/health';
  } else if (!p.startsWith('/api/')) {
    p = `/api${p.startsWith('/') ? p : `/${p}`}`;
  }
  return p;
}

function resolvePublicFunctionBaseUrl(request: Request): string | null {
  const explicit = getEnv('PUBLIC_API_BASE_URL') || getEnv('APP_URL');
  if (explicit) {
    try {
      const parsed = new URL(explicit);
      if (parsed.protocol === 'https:') {
        return explicit.replace(/\/+$/, '');
      }
    } catch {
      // Ignore malformed explicit URL
    }
  }

  const cfg = getSupabaseConfig();
  if (!cfg || !cfg.baseUrl.startsWith('https://')) {
    return null;
  }

  let slug = getEnv('SUPABASE_FUNCTION_SLUG');
  if (!slug || !/^[a-zA-Z0-9_-]{1,64}$/.test(slug)) {
    const pathname = new URL(request.url).pathname;
    const matched = pathname.match(/^\/(?:functions\/v1\/)?([a-zA-Z0-9_-]{1,64})\/api(?:\/|$)/);
    if (matched?.[1]) {
      slug = matched[1];
    } else {
      slug = 'api-';
    }
  }

  return `${cfg.baseUrl}/functions/v1/${slug}`;
}

// Supabase Persistence Helpers

async function readSupabaseRequests(): Promise<SupportRequestRecord[]> {
  const res = await supabaseFetch(
    'support_requests',
    new URLSearchParams({select: '*', order: 'submitted_at.desc', limit: '1000'}),
    {method: 'GET'}
  );
  if (!res || !res.ok) return [];
  const rows = (await res.json().catch(() => [])) as SupportRequestRow[];
  return Array.isArray(rows) ? rows.map(mapRowToRequest) : [];
}

async function readSupabaseRequestById(requestId: string): Promise<SupportRequestRecord | null> {
  const res = await supabaseFetch(
    'support_requests',
    new URLSearchParams({select: '*', request_id: `eq.${requestId}`, limit: '1'}),
    {method: 'GET'}
  );
  if (!res || !res.ok) return null;
  const rows = (await res.json().catch(() => [])) as SupportRequestRow[];
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return mapRowToRequest(rows[0]);
}

async function upsertSupabaseRequest(record: SupportRequestRecord): Promise<boolean> {
  const res = await supabaseFetch(
    'support_requests',
    new URLSearchParams({on_conflict: 'request_id'}),
    {
      method: 'POST',
      extraHeaders: {Prefer: 'resolution=merge-duplicates,return=minimal'},
      body: JSON.stringify([mapRequestToRow(record)]),
    }
  );
  return Boolean(res && res.ok);
}

async function readBotUsersStore(): Promise<BotUserEntry[]> {
  const res = await supabaseFetch(
    'bot_users',
    new URLSearchParams({select: '*', order: 'last_seen_at.desc', limit: '5000'}),
    {method: 'GET'}
  );
  if (!res || !res.ok) return [];
  const rows = (await res.json().catch(() => [])) as Array<{
    chat_id: string;
    username?: string | null;
    first_name?: string | null;
    last_seen_at: string;
  }>;
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => ({
    chatId: row.chat_id,
    username: row.username || undefined,
    firstName: row.first_name || undefined,
    lastSeenAt: row.last_seen_at,
  }));
}

async function upsertBotUser(entry: BotUserEntry): Promise<void> {
  await supabaseFetch('bot_users', new URLSearchParams({on_conflict: 'chat_id'}), {
    method: 'POST',
    extraHeaders: {Prefer: 'resolution=merge-duplicates,return=minimal'},
    body: JSON.stringify([
      {
        chat_id: entry.chatId,
        username: entry.username ?? null,
        first_name: entry.firstName ?? null,
        last_seen_at: entry.lastSeenAt,
      },
    ]),
  });
}

async function readBotAdminsStore(): Promise<BotAdminEntry[]> {
  const res = await supabaseFetch(
    'bot_admins',
    new URLSearchParams({select: '*', order: 'added_at.asc'}),
    {method: 'GET'}
  );
  if (!res || !res.ok) return [];
  const rows = (await res.json().catch(() => [])) as Array<{
    chat_id: string;
    added_by: string;
    added_at: string;
  }>;
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => ({
    chatId: row.chat_id,
    addedBy: row.added_by,
    addedAt: row.added_at,
  }));
}

async function addBotAdminEntry(entry: BotAdminEntry): Promise<void> {
  await supabaseFetch('bot_admins', new URLSearchParams({on_conflict: 'chat_id'}), {
    method: 'POST',
    extraHeaders: {Prefer: 'resolution=merge-duplicates,return=minimal'},
    body: JSON.stringify([
      {
        chat_id: entry.chatId,
        added_by: entry.addedBy,
        added_at: entry.addedAt,
      },
    ]),
  });
}

async function removeBotAdminEntry(chatId: string): Promise<void> {
  await supabaseFetch('bot_admins', new URLSearchParams({chat_id: `eq.${chatId}`}), {
    method: 'DELETE',
  });
}

async function readClearedKeyboardChats(): Promise<string[]> {
  const res = await supabaseFetch(
    'cleared_keyboards',
    new URLSearchParams({select: 'chat_id', limit: '5000'}),
    {method: 'GET'}
  );
  if (!res || !res.ok) return [];
  const rows = (await res.json().catch(() => [])) as Array<{chat_id?: string}>;
  if (!Array.isArray(rows)) return [];
  return rows.map((r) => r.chat_id).filter((id): id is string => typeof id === 'string');
}

async function markKeyboardClearedChat(chatId: string): Promise<void> {
  clearedReplyKeyboardChats.add(chatId);
  await supabaseFetch('cleared_keyboards', new URLSearchParams({on_conflict: 'chat_id'}), {
    method: 'POST',
    extraHeaders: {Prefer: 'resolution=ignore-duplicates,return=minimal'},
    body: JSON.stringify([{chat_id: chatId, cleared_at: new Date().toISOString()}]),
  }).catch(() => {});
}

async function clearLegacyReplyKeyboardForChat(botToken: string, chatId: string): Promise<void> {
  if (!botToken || !chatId) return;
  const existing = await readClearedKeyboardChats();
  for (const id of existing) clearedReplyKeyboardChats.add(id);
  if (clearedReplyKeyboardChats.has(chatId)) return;

  const res = await callTelegramApi<{message_id?: number}>(botToken, 'sendMessage', {
    chat_id: chatId,
    text: '🔄',
    disable_notification: true,
    reply_markup: {remove_keyboard: true},
  });
  await markKeyboardClearedChat(chatId);
  const msgId = res.ok ? res.result?.message_id : undefined;
  if (typeof msgId === 'number') {
    await callTelegramApi(botToken, 'deleteMessage', {
      chat_id: chatId,
      message_id: msgId,
    });
  }
}

async function readAppConfigValue<T = unknown>(key: string): Promise<T | null> {
  const res = await supabaseFetch(
    'app_config',
    new URLSearchParams({select: 'value', key: `eq.${key}`, limit: '1'}),
    {method: 'GET'}
  );
  if (!res || !res.ok) return null;
  const rows = (await res.json().catch(() => [])) as Array<{value?: T}>;
  if (!Array.isArray(rows) || rows.length === 0) return null;
  return rows[0].value ?? null;
}

async function writeAppConfigValue<T = unknown>(key: string, value: T): Promise<void> {
  await supabaseFetch('app_config', new URLSearchParams({on_conflict: 'key'}), {
    method: 'POST',
    extraHeaders: {Prefer: 'resolution=merge-duplicates,return=minimal'},
    body: JSON.stringify([{key, value, updated_at: new Date().toISOString()}]),
  }).catch(() => {});
}

// Web Push (VAPID ES256 + RFC 8291 aes128gcm) Helpers

let cachedEdgeVapidKeys: VapidKeysStore | null = null;

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function concatUint8Arrays(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, arr) => sum + arr.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.length;
  }
  return out;
}

function padFixed32Bytes(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 32) return bytes;
  const out = new Uint8Array(32);
  if (bytes.length > 32) {
    out.set(bytes.slice(bytes.length - 32), 0);
  } else {
    out.set(bytes, 32 - bytes.length);
  }
  return out;
}

function isSafePushEndpoint(rawEndpoint: string): boolean {
  try {
    const parsed = new URL(rawEndpoint);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('127.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function ensureEdgeVapidKeys(): Promise<VapidKeysStore> {
  if (cachedEdgeVapidKeys) {
    return cachedEdgeVapidKeys;
  }
  const existing = await readAppConfigValue<Partial<VapidKeysStore>>('vapid_keys');
  if (
    existing &&
    typeof existing.publicKey === 'string' &&
    existing.publicKey.length > 40 &&
    typeof existing.privateKey === 'string' &&
    existing.privateKey.length > 20
  ) {
    cachedEdgeVapidKeys = {
      publicKey: existing.publicKey,
      privateKey: existing.privateKey,
    };
    return cachedEdgeVapidKeys;
  }

  const generated = await crypto.subtle.generateKey(
    {name: 'ECDSA', namedCurve: 'P-256'},
    true,
    ['sign', 'verify']
  );
  const jwk = await crypto.subtle.exportKey('jwk', generated.privateKey);
  const xBytes = padFixed32Bytes(fromBase64Url(jwk.x || ''));
  const yBytes = padFixed32Bytes(fromBase64Url(jwk.y || ''));
  const dBytes = padFixed32Bytes(fromBase64Url(jwk.d || ''));

  const uncompressedPub = new Uint8Array(65);
  uncompressedPub[0] = 0x04;
  uncompressedPub.set(xBytes, 1);
  uncompressedPub.set(yBytes, 33);

  const keys: VapidKeysStore = {
    publicKey: toBase64Url(uncompressedPub),
    privateKey: toBase64Url(dBytes),
  };
  await writeAppConfigValue('vapid_keys', keys);
  cachedEdgeVapidKeys = keys;
  return keys;
}

async function importVapidPrivateKey(keys: VapidKeysStore): Promise<CryptoKey> {
  const pubBytes = fromBase64Url(keys.publicKey);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid VAPID public key format.');
  }
  const x = toBase64Url(pubBytes.slice(1, 33));
  const y = toBase64Url(pubBytes.slice(33, 65));
  const d = toBase64Url(padFixed32Bytes(fromBase64Url(keys.privateKey)));
  return crypto.subtle.importKey(
    'jwk',
    {kty: 'EC', crv: 'P-256', x, y, d, ext: true},
    {name: 'ECDSA', namedCurve: 'P-256'},
    false,
    ['sign']
  );
}

async function createVapidAuthorizationHeader(
  endpointOrigin: string,
  keys: VapidKeysStore,
  signingKey: CryptoKey
): Promise<string> {
  const enc = new TextEncoder();
  const headerB64 = toBase64Url(enc.encode(JSON.stringify({typ: 'JWT', alg: 'ES256'})));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const payloadB64 = toBase64Url(
    enc.encode(
      JSON.stringify({
        aud: endpointOrigin,
        exp,
        sub: 'mailto:support@teamtornado.org',
      })
    )
  );
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigBuf = await crypto.subtle.sign(
    {name: 'ECDSA', hash: 'SHA-256'},
    signingKey,
    toExactArrayBuffer(enc.encode(signingInput))
  );
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));
  return `vapid t=${signingInput}.${sigB64}, k=${keys.publicKey}`;
}

async function encryptWebPushPayload(
  plaintextBytes: Uint8Array,
  uaPublicKeyB64: string,
  authSecretB64: string
): Promise<Uint8Array> {
  const uaPublicRaw = fromBase64Url(uaPublicKeyB64);
  const authSecret = fromBase64Url(authSecretB64);
  if (uaPublicRaw.length !== 65 || uaPublicRaw[0] !== 0x04 || authSecret.length !== 16) {
    throw new Error('Invalid client Web Push encryption keys.');
  }

  const asKeyPair = await crypto.subtle.generateKey(
    {name: 'ECDH', namedCurve: 'P-256'},
    true,
    ['deriveBits']
  );
  const asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
  const uaPubKey = await crypto.subtle.importKey(
    'raw',
    toExactArrayBuffer(uaPublicRaw),
    {name: 'ECDH', namedCurve: 'P-256'},
    false,
    []
  );
  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({name: 'ECDH', public: uaPubKey}, asKeyPair.privateKey, 256)
  );

  const enc = new TextEncoder();
  const webPushInfo = concatUint8Arrays(enc.encode('WebPush: info\0'), uaPublicRaw, asPublicRaw);
  const sharedPrk = await crypto.subtle.importKey(
    'raw',
    toExactArrayBuffer(sharedSecret),
    'HKDF',
    false,
    ['deriveBits']
  );
  const ikm = new Uint8Array(
    await crypto.subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: toExactArrayBuffer(authSecret),
        info: toExactArrayBuffer(webPushInfo),
      },
      sharedPrk,
      256
    )
  );

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const ikmKey = await crypto.subtle.importKey('raw', toExactArrayBuffer(ikm), 'HKDF', false, [
    'deriveBits',
  ]);
  const cekBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toExactArrayBuffer(salt),
      info: toExactArrayBuffer(enc.encode('Content-Encoding: aes128gcm\0')),
    },
    ikmKey,
    128
  );
  const nonceBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toExactArrayBuffer(salt),
      info: toExactArrayBuffer(enc.encode('Content-Encoding: nonce\0')),
    },
    ikmKey,
    96
  );

  const aesKey = await crypto.subtle.importKey('raw', cekBits, {name: 'AES-GCM'}, false, ['encrypt']);
  const paddedRecord = concatUint8Arrays(plaintextBytes, new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      {name: 'AES-GCM', iv: nonceBits},
      aesKey,
      toExactArrayBuffer(paddedRecord)
    )
  );

  const recordSizeHeader = new Uint8Array([0x00, 0x00, 0x10, 0x00]); // 4096 bytes
  const idLenHeader = new Uint8Array([asPublicRaw.length]);
  return concatUint8Arrays(salt, recordSizeHeader, idLenHeader, asPublicRaw, ciphertext);
}

async function readPushSubscriptionsByRequestId(requestId: string): Promise<StoredPushSubscription[]> {
  const res = await supabaseFetch(
    'push_subscriptions',
    new URLSearchParams({
      select: '*',
      request_id: `eq.${requestId}`,
      order: 'created_at.desc',
      limit: '50',
    }),
    {method: 'GET'}
  );
  if (!res || !res.ok) return [];
  const rows = (await res.json().catch(() => [])) as Array<{
    id: string;
    request_id: string;
    site_url: string;
    subscription: WebPushSubscriptionData;
    created_at: string;
  }>;
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => ({
    id: row.id,
    requestId: row.request_id,
    siteUrl: row.site_url,
    subscription: row.subscription,
    createdAt: row.created_at,
  }));
}

async function saveEdgePushSubscription(entry: StoredPushSubscription): Promise<boolean> {
  const existing = await readPushSubscriptionsByRequestId(entry.requestId);
  const duplicateIds = existing
    .filter((item) => item.subscription?.endpoint === entry.subscription.endpoint)
    .map((item) => item.id);
  if (duplicateIds.length > 0) {
    await supabaseFetch(
      'push_subscriptions',
      new URLSearchParams({id: `in.(${duplicateIds.join(',')})`}),
      {method: 'DELETE'}
    ).catch(() => {});
  }

  const res = await supabaseFetch(
    'push_subscriptions',
    new URLSearchParams({on_conflict: 'id'}),
    {
      method: 'POST',
      extraHeaders: {Prefer: 'resolution=merge-duplicates,return=minimal'},
      body: JSON.stringify([
        {
          id: entry.id,
          request_id: entry.requestId,
          site_url: entry.siteUrl,
          subscription: entry.subscription,
          created_at: entry.createdAt,
        },
      ]),
    }
  );
  return Boolean(res && res.ok);
}

async function sendEdgeWebPushForRequest(
  record: SupportRequestRecord,
  variant: 'payment_done' | 'order_complete' = 'payment_done'
): Promise<void> {
  try {
    const targets = await readPushSubscriptionsByRequestId(record.requestId);
    if (targets.length === 0) return;

    const keys = await ensureEdgeVapidKeys();
    const signingKey = await importVapidPrivateKey(keys);
    const body =
      variant === 'order_complete'
        ? `Successfully Complete ✅ — Your order #${record.requestId} is now complete!`
        : 'Your request appeal has been successfully received. Our Team Tornado will review & Action';

    const staleIds: string[] = [];
    await Promise.allSettled(
      targets.map(async (entry) => {
        const endpoint = entry.subscription?.endpoint || '';
        const p256dh = entry.subscription?.keys?.p256dh || '';
        const auth = entry.subscription?.keys?.auth || '';
        if (!isSafePushEndpoint(endpoint) || !p256dh || !auth) return;

        const cleanSiteUrl =
          entry.siteUrl && entry.siteUrl.startsWith('http')
            ? entry.siteUrl.replace(/\/+$/, '')
            : DEFAULT_PUBLIC_SITE_URL;
        const payloadBytes = new TextEncoder().encode(
          JSON.stringify({
            title: 'Team Tornado',
            body,
            icon: `${cleanSiteUrl}/pwa-192x192.png`,
            url: entry.siteUrl && entry.siteUrl.startsWith('http') ? entry.siteUrl : DEFAULT_PUBLIC_SITE_URL,
            requestId:
              variant === 'order_complete' ? `${record.requestId}-complete` : record.requestId,
          })
        );

        const encryptedBody = await encryptWebPushPayload(payloadBytes, p256dh, auth);
        const endpointOrigin = new URL(endpoint).origin;
        const authorization = await createVapidAuthorizationHeader(endpointOrigin, keys, signingKey);

        const pushRes = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Encoding': 'aes128gcm',
            TTL: '86400',
            Urgency: 'high',
            Authorization: authorization,
          },
          body: toExactArrayBuffer(encryptedBody),
        });

        if (pushRes.status === 404 || pushRes.status === 410) {
          staleIds.push(entry.id);
        }
      })
    );

    if (staleIds.length > 0) {
      await supabaseFetch(
        'push_subscriptions',
        new URLSearchParams({id: `in.(${staleIds.join(',')})`}),
        {method: 'DELETE'}
      ).catch(() => {});
    }
  } catch (err) {
    console.error('Edge Web Push send error:', err);
  }
}

// Bot Admin & User Management Helpers

async function getExtraBotAdminChatIds(): Promise<string[]> {
  const primaryId = getAdminChatId();
  const admins = await readBotAdminsStore();
  return Array.from(
    new Set(
      admins
        .map((a) => String(a.chatId || '').trim())
        .filter((id) => /^-?\d{5,20}$/.test(id) && id !== primaryId)
    )
  );
}

async function resolveBotAdminStatus(
  chatId: string,
  fromId: string
): Promise<{isBotAdmin: boolean; isOwnerAdmin: boolean}> {
  const primaryId = getAdminChatId();
  const isOwnerAdmin = Boolean(primaryId && (chatId === primaryId || (fromId && fromId === primaryId)));
  if (isOwnerAdmin) {
    return {isBotAdmin: true, isOwnerAdmin: true};
  }
  const extraAdmins = await getExtraBotAdminChatIds();
  const isBotAdmin = extraAdmins.some((id) => id === chatId || (fromId && id === fromId));
  return {isBotAdmin, isOwnerAdmin: false};
}

async function recordBotUserInteraction(chatId: string, from?: TelegramUser): Promise<void> {
  if (!chatId || !/^-?\d+$/.test(chatId)) return;
  const adminChatId = getAdminChatId();
  if (adminChatId && (chatId === adminChatId || (from?.id && String(from.id) === adminChatId))) {
    return;
  }
  const username = from?.username ? `@${sanitizeText(from.username, 64)}` : undefined;
  const firstName = from?.first_name ? sanitizeText(from.first_name, 80) : undefined;
  await upsertBotUser({
    chatId,
    username,
    firstName,
    lastSeenAt: new Date().toISOString(),
  }).catch(() => {});
}

async function getAllBroadcastUserChatIds(): Promise<string[]> {
  const adminChatId = getAdminChatId();
  const [botUsers, records, clearedChats] = await Promise.all([
    readBotUsersStore(),
    readSupabaseRequests(),
    readClearedKeyboardChats(),
  ]);

  const chatSet = new Set<string>();
  for (const user of botUsers) {
    if (user.chatId) chatSet.add(user.chatId);
  }
  for (const rec of records) {
    if (rec.userChatId) chatSet.add(String(rec.userChatId));
    if (rec.userTelegramId) chatSet.add(String(rec.userTelegramId));
  }
  for (const cid of clearedChats) {
    if (cid) chatSet.add(String(cid));
  }
  if (adminChatId) {
    chatSet.delete(adminChatId);
  }
  return Array.from(chatSet).filter((id) => /^-?\d+$/.test(id));
}

async function sendTelegramAdminText(text: string): Promise<{ok: boolean; error?: string}> {
  const adminToken = getAdminBotToken();
  const adminChatId = getAdminChatId();
  if (!adminToken || !adminChatId) {
    return {
      ok: false,
      error: 'Telegram Bot integration is missing TELEGRAM_BOT_TOKEN or TELEGRAM_ADMIN_CHAT_ID.',
    };
  }
  const primaryRes = await sendTelegramMessage(adminToken, adminChatId, text);
  const extraAdminIds = await getExtraBotAdminChatIds();
  if (extraAdminIds.length > 0) {
    await Promise.allSettled(
      extraAdminIds.map((extraId) => sendTelegramMessage(adminToken, extraId, text))
    );
  }
  return primaryRes;
}

async function forwardTelegramMedia(options: {
  sourceBotToken: string;
  targetBotToken: string;
  targetChatId: string;
  fileId: string;
  mediaKind: 'photo' | 'document';
  caption: string;
  fileName?: string;
  mimeType?: string;
}): Promise<{ok: boolean; error?: string}> {
  const safeCaption = options.caption.slice(0, 1020);
  const method = options.mediaKind === 'photo' ? 'sendPhoto' : 'sendDocument';
  const fieldName = options.mediaKind === 'photo' ? 'photo' : 'document';

  try {
    if (options.targetBotToken === options.sourceBotToken) {
      const directRes = await callTelegramApi(options.targetBotToken, method, {
        chat_id: options.targetChatId,
        [fieldName]: options.fileId,
        caption: safeCaption,
        parse_mode: 'HTML',
      });
      if (directRes.ok) return {ok: true};
    }

    const fileMeta = await callTelegramApi<{file_path?: string}>(
      options.sourceBotToken,
      'getFile',
      {file_id: options.fileId},
      12000
    );
    const filePath = fileMeta.ok ? fileMeta.result?.file_path : undefined;
    if (!filePath) {
      return {ok: false, error: fileMeta.description || 'Failed to resolve Telegram file path.'};
    }

    const downloadRes = await fetch(
      `https://api.telegram.org/file/bot${options.sourceBotToken}/${filePath}`,
      {signal: AbortSignal.timeout(20000)}
    );
    if (!downloadRes.ok) {
      return {ok: false, error: `Failed to download media (HTTP ${downloadRes.status}).`};
    }

    const bytes = await downloadRes.arrayBuffer();
    const dotIdx = filePath.lastIndexOf('.');
    const ext = dotIdx !== -1 ? filePath.slice(dotIdx) : options.mediaKind === 'photo' ? '.jpg' : '.bin';
    const resolvedName = options.fileName || `telegram_${options.mediaKind}${ext}`;
    const resolvedMime =
      options.mimeType ||
      downloadRes.headers.get('content-type') ||
      (options.mediaKind === 'photo' ? 'image/jpeg' : 'application/octet-stream');

    const form = new FormData();
    form.append('chat_id', options.targetChatId);
    form.append('caption', safeCaption);
    form.append('parse_mode', 'HTML');
    form.append(fieldName, new Blob([bytes], {type: resolvedMime}), resolvedName);

    const uploadRes = await fetch(`https://api.telegram.org/bot${options.targetBotToken}/${method}`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(25000),
    });
    const uploadData = (await uploadRes.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
    } | null;

    if (!uploadRes.ok || !uploadData?.ok) {
      return {
        ok: false,
        error: uploadData?.description || `Failed to forward media (HTTP ${uploadRes.status}).`,
      };
    }
    return {ok: true};
  } catch {
    return {ok: false, error: 'Failed to forward Telegram media.'};
  }
}

async function sendTelegramAdminMedia(options: {
  sourceBotToken: string;
  fileId: string;
  mediaKind: 'photo' | 'document';
  caption: string;
  fileName?: string;
  mimeType?: string;
}): Promise<{ok: boolean; error?: string}> {
  const adminToken = getAdminBotToken();
  const adminChatId = getAdminChatId();
  if (!adminToken || !adminChatId) {
    return {ok: false, error: 'Telegram Admin Bot is not configured.'};
  }
  const primaryRes = await forwardTelegramMedia({
    ...options,
    targetBotToken: adminToken,
    targetChatId: adminChatId,
  });
  const extraAdminIds = await getExtraBotAdminChatIds();
  if (extraAdminIds.length > 0) {
    await Promise.allSettled(
      extraAdminIds.map((extraId) =>
        forwardTelegramMedia({
          ...options,
          targetBotToken: adminToken,
          targetChatId: extraId,
        })
      )
    );
  }
  return primaryRes;
}

async function sendTelegramUserMedia(options: {
  sourceBotToken: string;
  userChatId: string;
  fileId: string;
  mediaKind: 'photo' | 'document';
  caption: string;
  fileName?: string;
  mimeType?: string;
}): Promise<{ok: boolean; error?: string}> {
  const supportToken = getSupportBotToken();
  if (!supportToken) {
    return {ok: false, error: 'Support Telegram Bot token is not configured.'};
  }
  return forwardTelegramMedia({
    sourceBotToken: options.sourceBotToken,
    targetBotToken: supportToken,
    targetChatId: options.userChatId,
    fileId: options.fileId,
    mediaKind: options.mediaKind,
    caption: options.caption,
    fileName: options.fileName,
    mimeType: options.mimeType,
  });
}

// Formatting & Conversation Helpers

function appendConversationEntry(
  record: SupportRequestRecord,
  sender: ConversationMessage['sender'],
  text: string,
  action?: string
): ConversationMessage[] {
  const existing = Array.isArray(record.conversation) ? [...record.conversation] : [];
  existing.push({
    id: randomHex(6),
    sender,
    text,
    timestamp: new Date().toISOString(),
    action,
  });
  return existing.slice(-100);
}

function formatTypeLabel(requestType: RequestCategory): string {
  return requestType === 'removal' ? 'Removal' : 'Recovery';
}

function getUserTargetLabel(record: SupportRequestRecord): string {
  if (
    record.targetType === 'Account Username' &&
    /^-?\d{5,20}$/.test(record.targetValue.trim())
  ) {
    return 'Your Target Chat ID';
  }
  if (
    record.targetType === 'Account Username' ||
    record.targetType === 'Bot Username' ||
    record.targetValue.trim().startsWith('@')
  ) {
    return 'Your Target Username';
  }
  return 'Your Target Link';
}

function isCancelledOrderStatus(status: RequestStatus): boolean {
  return status === 'Cancelled' || status === 'Declined';
}

function getOrderCancelledAtMs(record: SupportRequestRecord): number | null {
  if (!isCancelledOrderStatus(record.status)) return null;
  if (record.cancelledAt) {
    const ms = new Date(record.cancelledAt).getTime();
    if (!Number.isNaN(ms)) return ms;
  }
  if (record.priceDecision === 'cancel' && record.priceDecidedAt) {
    const ms = new Date(record.priceDecidedAt).getTime();
    if (!Number.isNaN(ms)) return ms;
  }
  if (Array.isArray(record.conversation)) {
    const cancelActions = new Set([
      'order_cancel_command',
      'user_cancel',
      'cancelled_by_user',
      'confirm_no',
      'price_declined',
      'price_cancel',
    ]);
    for (let i = record.conversation.length - 1; i >= 0; i -= 1) {
      const entry = record.conversation[i];
      if (entry.action && cancelActions.has(entry.action)) {
        const ms = new Date(entry.timestamp).getTime();
        if (!Number.isNaN(ms)) return ms;
      }
    }
  }
  const submittedMs = new Date(record.submittedAt).getTime();
  return Number.isNaN(submittedMs) ? null : submittedMs;
}

function getTelegramUserFullName(user?: TelegramUser): string | undefined {
  if (!user) return undefined;
  const combined = [user.first_name, user.last_name]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ');
  const cleaned = sanitizeText(combined, 120);
  return cleaned || undefined;
}

function buildUserWelcomeSummary(record: SupportRequestRecord): string {
  const typeLabel = formatTypeLabel(record.requestType);
  const targetLabel = getUserTargetLabel(record);
  const lines = [
    `Hello! Your <b>${typeLabel} request</b> has been received successfully.`,
    '',
    `<b>Request ID:</b> <code>#${escapeTelegramHtml(record.requestId)}</code>`,
    '',
    `📋 <b>Your Submitted Details</b>`,
    `📂 <b>Request Type:</b> ${typeLabel} Request`,
    `👤 <b>Full Name:</b> ${escapeTelegramHtml(record.fullName)}`,
    `🆔 <b>Username:</b> ${escapeTelegramHtml(record.telegramUsername)}`,
    `🎯 <b>Target Type:</b> ${escapeTelegramHtml(record.targetType)}`,
    `🔗 <b>${targetLabel}:</b> ${escapeTelegramHtml(record.targetValue)}`,
  ];

  if (record.banReason) {
    lines.push(`🚫 <b>Ban Reason:</b> ${escapeTelegramHtml(record.banReason)}`);
  }
  if (record.bannedMessage) {
    const detailHeading =
      record.targetType === 'Account Username' ? '📋 <b>Account Details:</b>' : '💬 <b>Banned Message:</b>';
    lines.push(`${detailHeading} ${escapeTelegramHtml(record.bannedMessage)}`);
  } else if (!record.banReason) {
    lines.push(`📝 <b>Reason:</b> ${escapeTelegramHtml(record.reason)}`);
  }

  lines.push(`🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(record.requestId)}</code>`);

  if (record.additionalDetails) {
    lines.push(`📎 <b>Additional Details:</b> ${escapeTelegramHtml(record.additionalDetails)}`);
  }

  return lines.join('\n');
}

function buildReplyUserIdentityLines(record: SupportRequestRecord): string[] {
  const tgFullName =
    record.userTelegramFullName || record.userTelegramFirstName || record.fullName;
  const tgUsername =
    record.userTelegramHandle || (record.userTelegramId ? 'Not set' : record.telegramUsername);
  const tgUserId = record.userTelegramId
    ? String(record.userTelegramId)
    : record.userChatId || 'N/A';
  const targetLabel = getUserTargetLabel(record);

  return [
    `👤 <b>Full Name:</b> ${escapeTelegramHtml(tgFullName)}`,
    `🆔 <b>Username:</b> ${escapeTelegramHtml(tgUsername)}`,
    `🪪 <b>User ID:</b> <code>${escapeTelegramHtml(tgUserId)}</code>`,
    `🔗 <b>${targetLabel}:</b> ${escapeTelegramHtml(record.targetValue)}`,
  ];
}

function isOrderCompleted(rec: SupportRequestRecord): boolean {
  return rec.status === 'Resolved';
}

function isOrderInTelegramReview(rec: SupportRequestRecord): boolean {
  return rec.status === 'In Review';
}

function isOrderProcessing(rec: SupportRequestRecord): boolean {
  return Boolean(
    rec.paymentConfirmedAt &&
      rec.status !== 'In Review' &&
      rec.status !== 'Resolved' &&
      !isCancelledOrderStatus(rec.status)
  );
}

function getOrderStatusDisplayLabel(rec: SupportRequestRecord): string {
  if (isCancelledOrderStatus(rec.status)) return rec.status;
  if (isOrderCompleted(rec)) return 'Successfully Complete ✅';
  if (isOrderInTelegramReview(rec)) return 'Moderation Team Review 🟢';
  if (isOrderProcessing(rec)) return 'Processing';
  if (rec.status === 'Pending' || (rec.status === 'Price Sent' && rec.priceDecision === undefined)) {
    return 'Request Confirm';
  }
  return 'Pending..';
}

function buildOtherOrdersNote(orders: SupportRequestRecord[]): string {
  if (orders.length <= 1) {
    return '💡 Use <code>/myoder</code> anytime to check your order, or <code>/OrderCancel</code> to cancel.';
  }
  const otherLines = orders.slice(1, 15).map((item) => {
    const typeLabel = formatTypeLabel(item.requestType);
    return `• <code>#${escapeTelegramHtml(item.requestId)}</code> — ${typeLabel} (${escapeTelegramHtml(getOrderStatusDisplayLabel(item))})`;
  });
  return [
    `📦 <b>Your Other Orders (${orders.length - 1}):</b>`,
    otherLines.join('\n'),
    '',
    'Send <code>/myoder #REQUEST_ID</code> or paste your Request ID to open any order, or <code>/OrderCancel</code> to cancel.',
  ].join('\n');
}

function formatOrderDateTime(isoDate: string): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  try {
    const formatted = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(d);
    return `${formatted} IST`;
  } catch {
    return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  }
}

function extractRequestIdFromText(text?: string): string | null {
  if (!text) return null;
  const match = text.match(
    /\b((?:REMOVAL|RECOVERY)-[0-9A-F]{10,16}|TT-(?:RMV|RCV)-[0-9A-F]{8,14})\b/i
  );
  return match ? match[1].toUpperCase() : null;
}

function parseAdminReplyCommand(text: string): {
  matched: boolean;
  invalidIdAttempt: boolean;
  explicitRequestId: string | null;
  body: string;
} {
  const cmdMatch = text.match(/^\/reply(?:@\w+)?([\s\S]*)$/i);
  if (!cmdMatch) {
    return {matched: false, invalidIdAttempt: false, explicitRequestId: null, body: ''};
  }

  const remainder = (cmdMatch[1] || '').trimStart();
  const idMatch = remainder.match(
    /^#?((?:REMOVAL|RECOVERY)-[0-9A-F]{10,16}|TT-(?:RMV|RCV)-[0-9A-F]{8,14})(?:[\s:]+([\s\S]*))?$/i
  );

  if (idMatch) {
    return {
      matched: true,
      invalidIdAttempt: false,
      explicitRequestId: idMatch[1].toUpperCase(),
      body: (idMatch[2] || '').trim(),
    };
  }

  if (/^#?(?:REMOVAL|RECOVERY|TT)-/i.test(remainder)) {
    return {
      matched: true,
      invalidIdAttempt: true,
      explicitRequestId: null,
      body: '',
    };
  }

  return {
    matched: true,
    invalidIdAttempt: false,
    explicitRequestId: null,
    body: remainder.trim(),
  };
}

function parseAdminBroadcastCommand(text: string): {
  matched: boolean;
  hasAllFlag: boolean;
  body: string;
} {
  const cmdMatch = text.match(/^\/broadcast(?:@\w+)?(?=$|\s)([\s\S]*)$/i);
  if (!cmdMatch) {
    return {matched: false, hasAllFlag: false, body: ''};
  }
  const remainder = (cmdMatch[1] || '').trim();
  const allMatch = remainder.match(/^-?all(?=$|\s)([\s\S]*)$/i);
  if (!allMatch) {
    return {matched: true, hasAllFlag: false, body: remainder};
  }
  const afterFlag = (allMatch[1] || '').trim();
  const strippedMessageLabel = afterFlag.replace(/^message(?:\s*[:=\-]\s*|\s+)/i, '').trim();
  return {
    matched: true,
    hasAllFlag: true,
    body: strippedMessageLabel,
  };
}

function parsePriceFromReplyBody(body: string): {
  hasPrice: boolean;
  price: string;
  message: string;
} {
  const lines = body.split('\n');
  let extractedPrice = '';
  const remainingLines: string[] = [];

  for (const line of lines) {
    const match = !extractedPrice
      ? line.match(/^\s*price\s*[:=\-]\s*(.+?)\s*$/i)
      : null;
    if (match && match[1]) {
      extractedPrice = match[1].trim();
    } else {
      remainingLines.push(line);
    }
  }

  if (!extractedPrice) {
    return {hasPrice: false, price: '', message: body.trim()};
  }

  return {
    hasPrice: true,
    price: extractedPrice,
    message: remainingLines.join('\n').trim(),
  };
}

async function resolveDefaultAdminReplyRequestId(): Promise<string | null> {
  const records = await readSupabaseRequests();
  const linked = records.filter((r) => Boolean(r.userChatId));
  if (linked.length === 0) return null;

  const waitingForPrice = linked.find((r) => r.status === 'Waiting for Admin Price');
  if (waitingForPrice) return waitingForPrice.requestId;

  const active = linked.find(
    (r) => r.status !== 'Cancelled' && r.status !== 'Declined' && r.status !== 'Resolved'
  );
  if (active) return active.requestId;

  return linked[0].requestId;
}

async function resolveDefaultStageRequestId(stage: 'in_review' | 'complete'): Promise<string | null> {
  const records = await readSupabaseRequests();
  const linked = records.filter((r) => Boolean(r.userChatId));
  if (linked.length === 0) return null;

  if (stage === 'in_review') {
    const processingOrder = linked.find((r) => isOrderProcessing(r));
    if (processingOrder) return processingOrder.requestId;
  } else {
    const inReviewOrder = linked.find((r) => isOrderInTelegramReview(r));
    if (inReviewOrder) return inReviewOrder.requestId;

    const processingOrder = linked.find((r) => isOrderProcessing(r));
    if (processingOrder) return processingOrder.requestId;
  }

  return resolveDefaultAdminReplyRequestId();
}

// Price & Custom Admin Reply Delivery

async function sendAdminPriceToUser(
  requestId: string,
  rawPrice: string,
  rawMessage: string
): Promise<{ok: boolean; statusCode: number; error?: string; request?: SupportRequestRecord}> {
  const normalizedId = sanitizeText(requestId, 40).toUpperCase().replace(/^#/, '');
  if (!isValidRequestId(normalizedId)) {
    return {ok: false, statusCode: 400, error: 'Invalid Request ID format.'};
  }

  const price = sanitizeText(rawPrice, 100);
  if (!price) {
    return {ok: false, statusCode: 400, error: 'Please enter a valid service price.'};
  }

  const adminMessage = sanitizeText(rawMessage, 1200);
  const supportToken = getSupportBotToken();
  if (!supportToken) {
    return {ok: false, statusCode: 500, error: 'Support Telegram Bot token is not configured.'};
  }

  const targetRecord = await readSupabaseRequestById(normalizedId);
  if (!targetRecord) {
    return {ok: false, statusCode: 404, error: 'Request ID not found.'};
  }
  if (!targetRecord.userChatId) {
    return {
      ok: false,
      statusCode: 409,
      error: 'User has not started @HelpLine24x7bot yet for this Request ID.',
    };
  }
  if (targetRecord.status === 'Cancelled' || targetRecord.status === 'Declined') {
    return {
      ok: false,
      statusCode: 409,
      error: `Cannot send price quotation because this request is ${targetRecord.status}.`,
    };
  }

  const typeLabel = formatTypeLabel(targetRecord.requestType);
  const messageLines = [
    `💬 <b>Message from Team Tornado</b>`,
    `🆔 <b>Request ID:</b> <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>`,
    '',
    ...buildReplyUserIdentityLines(targetRecord),
    `🎯 <b>Request Type:</b> ${typeLabel} Request`,
    '',
    `💼 <b>Service Price Quotation</b>`,
    `💰 <b>Service Price:</b> ${escapeTelegramHtml(price)}`,
  ];

  if (adminMessage) {
    messageLines.push(`📩 <b>Admin Message:</b> ${escapeTelegramHtml(adminMessage)}`);
  }
  messageLines.push('', 'Would you like to proceed with your request at this price?');

  const sendRes = await sendTelegramMessage(
    supportToken,
    targetRecord.userChatId,
    messageLines.join('\n'),
    {
      reply_markup: {
        inline_keyboard: [
          [
            {text: 'YES, PROCEED', callback_data: `price_proceed:${targetRecord.requestId}`},
            {text: 'NO, CANCEL', callback_data: `price_cancel:${targetRecord.requestId}`},
          ],
        ],
      },
    }
  );

  if (!sendRes.ok) {
    return {
      ok: false,
      statusCode: 422,
      error: sendRes.error || 'Failed to deliver price quotation to user on Telegram.',
    };
  }

  const logSummary = adminMessage ? `Price: ${price} — ${adminMessage}` : `Price: ${price}`;
  const updated: SupportRequestRecord = {
    ...targetRecord,
    priceQuote: price,
    priceMessage: adminMessage || undefined,
    priceSentAt: new Date().toISOString(),
    priceDecision: undefined,
    priceDecidedAt: undefined,
    status: 'Price Sent',
    conversation: appendConversationEntry(targetRecord, 'admin', logSummary, 'price_sent'),
  };
  await upsertSupabaseRequest(updated);

  return {ok: true, statusCode: 200, request: updated};
}

async function sendAdminCustomReplyToUser(
  requestId: string,
  rawMessage: string
): Promise<{ok: boolean; statusCode: number; error?: string; request?: SupportRequestRecord}> {
  const normalizedId = sanitizeText(requestId, 40).toUpperCase().replace(/^#/, '');
  if (!isValidRequestId(normalizedId)) {
    return {ok: false, statusCode: 400, error: 'Invalid Request ID format.'};
  }

  const messageText = sanitizeText(rawMessage, 1500);
  if (!messageText) {
    return {ok: false, statusCode: 400, error: 'Reply message cannot be empty.'};
  }

  const supportToken = getSupportBotToken();
  if (!supportToken) {
    return {ok: false, statusCode: 500, error: 'Support Telegram Bot token is not configured.'};
  }

  const record = await readSupabaseRequestById(normalizedId);
  if (!record) {
    return {ok: false, statusCode: 404, error: 'Request ID not found.'};
  }
  if (!record.userChatId) {
    return {
      ok: false,
      statusCode: 409,
      error: 'User has not started @HelpLine24x7bot yet for this Request ID.',
    };
  }

  const formatted = [
    `💬 <b>Message from Team Tornado</b>`,
    `🆔 <b>Request ID:</b> <code>#${escapeTelegramHtml(record.requestId)}</code>`,
    '',
    ...buildReplyUserIdentityLines(record),
    '',
    `📩 <b>Admin Message:</b>`,
    escapeTelegramHtml(messageText),
  ].join('\n');

  const sendRes = await sendTelegramMessage(supportToken, record.userChatId, formatted);
  if (!sendRes.ok) {
    return {
      ok: false,
      statusCode: 422,
      error: sendRes.error || 'Failed to deliver message to user on Telegram.',
    };
  }

  const updated: SupportRequestRecord = {
    ...record,
    conversation: appendConversationEntry(record, 'admin', messageText, 'admin_reply'),
  };
  await upsertSupabaseRequest(updated);

  return {ok: true, statusCode: 200, request: updated};
}

// Bot Order & Command Handlers

async function loadAndLinkUserOrders(
  chatId: string,
  from: TelegramUser | undefined,
  isAuthorizedAdmin: boolean,
  actionLabel = '/myoder'
): Promise<{userAllOrders: SupportRequestRecord[]; openOrders: SupportRequestRecord[]}> {
  const senderUsername = from?.username
    ? sanitizeText(from.username, 64).replace(/^@/, '').toLowerCase()
    : '';
  const tgFullName = getTelegramUserFullName(from);

  const records = await readSupabaseRequests();
  const linkedUpdates: SupportRequestRecord[] = [];

  if (!isAuthorizedAdmin && (senderUsername || from?.id)) {
    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      const recUsername = rec.telegramUsername.replace(/^@/, '').trim().toLowerCase();
      const matchesUsername = Boolean(senderUsername && recUsername === senderUsername);
      const matchesTelegramId = Boolean(from?.id && rec.userTelegramId === from.id);
      if (!rec.userChatId && !isCancelledOrderStatus(rec.status) && (matchesUsername || matchesTelegramId)) {
        const updated: SupportRequestRecord = {
          ...rec,
          userChatId: chatId,
          userTelegramId: from?.id ?? rec.userTelegramId,
          userTelegramFirstName: from?.first_name
            ? sanitizeText(from.first_name, 80)
            : rec.userTelegramFirstName,
          userTelegramFullName: tgFullName || rec.userTelegramFullName,
          userTelegramHandle: from?.username
            ? `@${sanitizeText(from.username, 64)}`
            : rec.userTelegramHandle,
          conversation: appendConversationEntry(rec, 'user', actionLabel, 'order_auto_link'),
        };
        records[i] = updated;
        linkedUpdates.push(updated);
      }
    }
  }

  if (linkedUpdates.length > 0) {
    await Promise.allSettled(linkedUpdates.map((item) => upsertSupabaseRequest(item)));
  }

  const mine = records.filter((r) => r.userChatId === chatId);
  const open = mine.filter((r) => !isCancelledOrderStatus(r.status));
  return {userAllOrders: mine, openOrders: open};
}

async function sendOrderSummaryToChat(
  botToken: string,
  chatId: string,
  rec: SupportRequestRecord,
  isAuthorizedAdmin: boolean,
  extraOrdersNote?: string
): Promise<void> {
  const summary = buildUserWelcomeSummary(rec);
  const footer = extraOrdersNote ? `\n\n${extraOrdersNote}` : '';

  if (isCancelledOrderStatus(rec.status)) {
    if (!isAuthorizedAdmin) {
      await sendTelegramMessage(
        botToken,
        chatId,
        `❌ Request <code>#${escapeTelegramHtml(rec.requestId)}</code> is cancelled and is not active.\n\nSubmit a new request on our website anytime if you want to start a fresh order.${footer}`
      );
      return;
    }

    await sendTelegramMessage(
      botToken,
      chatId,
      `${summary}\n\n📌 <b>Order Status:</b> ${escapeTelegramHtml(rec.status)}${footer}`
    );
    return;
  }

  if (
    rec.status === 'Price Sent' &&
    rec.priceQuote &&
    !rec.paymentConfirmedAt &&
    rec.priceDecision === undefined
  ) {
    const priceLines = [
      summary,
      '',
      '📌 <b>Order Status:</b> Request Confirm',
      `💰 <b>Service Price:</b> ${escapeTelegramHtml(rec.priceQuote)}`,
      rec.priceMessage ? `💬 <b>Admin Message:</b> ${escapeTelegramHtml(rec.priceMessage)}` : '',
    ].filter(Boolean);

    if (!isAuthorizedAdmin || String(rec.userChatId || '') === chatId) {
      priceLines.push('', 'Request Confirm — Would you like to proceed at this price?');
      if (extraOrdersNote) priceLines.push('', extraOrdersNote);
      await sendTelegramMessage(botToken, chatId, priceLines.join('\n'), {
        reply_markup: {
          inline_keyboard: [
            [
              {text: 'YES, PROCEED', callback_data: `price_proceed:${rec.requestId}`},
              {text: 'NO, CANCEL', callback_data: `price_cancel:${rec.requestId}`},
            ],
          ],
        },
      });
    } else {
      await sendTelegramMessage(botToken, chatId, `${priceLines.join('\n')}${footer}`);
    }
    return;
  }

  if (
    rec.status === 'Pending' &&
    !rec.paymentConfirmedAt &&
    rec.userConfirmedStart === undefined &&
    (!isAuthorizedAdmin || !rec.userChatId || String(rec.userChatId) === chatId)
  ) {
    await sendTelegramMessage(
      botToken,
      chatId,
      `${summary}\n\n📌 <b>Order Status:</b> Request Confirm\n\nRequest Confirm — Would you like to continue with your request?${footer}`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              {text: 'YES', callback_data: `confirm_yes:${rec.requestId}`},
              {text: 'NO', callback_data: `confirm_no:${rec.requestId}`},
            ],
          ],
        },
      }
    );
    return;
  }

  if (isOrderCompleted(rec)) {
    const completedLines = [
      summary,
      '',
      '📌 <b>Order Status:</b> Successfully Complete ✅',
      rec.priceQuote ? `💰 <b>Agreed Price:</b> ${escapeTelegramHtml(rec.priceQuote)}` : '',
    ].filter(Boolean);

    await sendTelegramMessage(botToken, chatId, `${completedLines.join('\n')}${footer}`);
    return;
  }

  if (isOrderInTelegramReview(rec)) {
    const reviewLines = [
      summary,
      '',
      '📌 <b>Order Status:</b> Moderation Team Review 🟢',
      rec.priceQuote ? `💰 <b>Agreed Price:</b> ${escapeTelegramHtml(rec.priceQuote)}` : '',
    ].filter(Boolean);

    await sendTelegramMessage(botToken, chatId, `${reviewLines.join('\n')}${footer}`);
    return;
  }

  if (isOrderProcessing(rec)) {
    const confirmedLines = [
      summary,
      '',
      '⏳ <b>Order Status:</b> Processing',
      rec.priceQuote ? `💰 <b>Agreed Price:</b> ${escapeTelegramHtml(rec.priceQuote)}` : '',
    ].filter(Boolean);

    await sendTelegramMessage(botToken, chatId, `${confirmedLines.join('\n')}${footer}`);
    return;
  }

  if (!isAuthorizedAdmin || !rec.userChatId || String(rec.userChatId) === chatId) {
    await sendTelegramMessage(
      botToken,
      chatId,
      `${summary}\n\n⏳ <b>Order Status:</b> Pending..${footer}`,
      {
        reply_markup: {
          inline_keyboard: [
            [{text: '❌ Cancel Request', callback_data: `user_cancel:${rec.requestId}`}],
          ],
        },
      }
    );
    return;
  }

  await sendTelegramMessage(
    botToken,
    chatId,
    `${summary}\n\n⏳ <b>Order Status:</b> Pending..${footer}`
  );
}

async function handleTelegramStartCommand(
  supportToken: string,
  msg: TelegramMessage,
  rawPayload: string
): Promise<void> {
  const chatId = String(msg.chat.id);
  const payload = rawPayload.trim().toUpperCase().replace(/^#/, '');

  if (!payload) {
    const {openOrders} = await loadAndLinkUserOrders(chatId, msg.from, false, '/start');
    if (openOrders.length > 0) {
      await sendOrderSummaryToChat(
        supportToken,
        chatId,
        openOrders[0],
        false,
        buildOtherOrdersNote(openOrders)
      );
      return;
    }

    await sendTelegramMessage(
      supportToken,
      chatId,
      '👋 Welcome to <b>Team Tornado Support</b>!\n\nPlease submit your Removal or Recovery request on our website first and tap <b>CHAT WITH SUPPORT</b>, or check your order anytime using:\n<code>/myoder</code> or <code>/myoder #REMOVAL-0612DC936EB8</code>'
    );
    return;
  }

  if (!isValidRequestId(payload)) {
    await sendTelegramMessage(
      supportToken,
      chatId,
      '⚠️ Invalid or unrecognized Request ID link. Please submit your request on the Team Tornado website and click <b>CHAT WITH SUPPORT</b>.'
    );
    return;
  }

  const current = await readSupabaseRequestById(payload);
  if (!current) {
    await sendTelegramMessage(
      supportToken,
      chatId,
      `⚠️ Request ID <code>#${escapeTelegramHtml(payload)}</code> was not found in our system. Please submit a request on the Team Tornado website first.`
    );
    return;
  }

  const tgFullName = getTelegramUserFullName(msg.from);
  const updated: SupportRequestRecord = {
    ...current,
    userChatId: chatId,
    userTelegramId: msg.from?.id ?? current.userTelegramId,
    userTelegramFirstName: msg.from?.first_name
      ? sanitizeText(msg.from.first_name, 80)
      : current.userTelegramFirstName,
    userTelegramFullName: tgFullName || current.userTelegramFullName,
    userTelegramHandle: msg.from?.username
      ? `@${sanitizeText(msg.from.username, 64)}`
      : current.userTelegramHandle,
    conversation: appendConversationEntry(current, 'user', `/start ${payload}`, 'start'),
  };
  await upsertSupabaseRequest(updated);

  if (isCancelledOrderStatus(updated.status)) {
    await sendTelegramMessage(
      supportToken,
      chatId,
      `❌ Request <code>#${escapeTelegramHtml(updated.requestId)}</code> is cancelled and is not active.\n\nYou may submit a new request on our website anytime.`
    );
    return;
  }

  await sendOrderSummaryToChat(supportToken, chatId, updated, false);
}

async function handleTelegramMyOrderCommand(
  botToken: string,
  msg: TelegramMessage,
  rawArgs: string,
  isAuthorizedAdmin: boolean
): Promise<void> {
  const chatId = String(msg.chat.id);
  const trimmed = rawArgs.trim();

  if (!trimmed) {
    const {userAllOrders, openOrders} = await loadAndLinkUserOrders(
      chatId,
      msg.from,
      isAuthorizedAdmin,
      '/myoder'
    );

    if (openOrders.length === 0) {
      if (userAllOrders.length > 0) {
        await sendTelegramMessage(
          botToken,
          chatId,
          'ℹ️ You currently have no active order.\n\nYour previous request(s) have already been cancelled. Submit a new request on our website anytime to start a fresh order.'
        );
        return;
      }

      await sendTelegramMessage(
        botToken,
        chatId,
        'ℹ️ No Request Order is linked to this Telegram chat yet.\n\nSend your Request ID using:\n<code>/myoder #REMOVAL-0612DC936EB8</code>\n\nOr tap <b>CHAT WITH SUPPORT</b> after submitting on our website.'
      );
      return;
    }

    await sendOrderSummaryToChat(
      botToken,
      chatId,
      openOrders[0],
      isAuthorizedAdmin,
      buildOtherOrdersNote(openOrders)
    );
    return;
  }

  const normalizedDirect = trimmed.toUpperCase().replace(/^#/, '');
  const extracted = isValidRequestId(normalizedDirect)
    ? normalizedDirect
    : extractRequestIdFromText(trimmed);

  if (!extracted || !isValidRequestId(extracted)) {
    await sendTelegramMessage(
      botToken,
      chatId,
      '⚠️ Invalid Request ID format.\n\nUse <code>/myoder</code> to view your orders, or pass your Request ID:\n<code>/myoder #REMOVAL-0612DC936EB8</code>'
    );
    return;
  }

  const current = await readSupabaseRequestById(extracted);
  if (!current) {
    await sendTelegramMessage(
      botToken,
      chatId,
      `⚠️ Request Order <code>#${escapeTelegramHtml(extracted)}</code> was not found in our system.`
    );
    return;
  }

  if (current.userChatId && String(current.userChatId) !== chatId && !isAuthorizedAdmin) {
    await sendTelegramMessage(
      botToken,
      chatId,
      `⚠️ Request Order <code>#${escapeTelegramHtml(extracted)}</code> is already linked to another Telegram account.`
    );
    return;
  }

  const shouldLinkChat =
    !current.userChatId && !isAuthorizedAdmin && !isCancelledOrderStatus(current.status);
  const tgFullName = getTelegramUserFullName(msg.from);
  const updated: SupportRequestRecord = {
    ...current,
    userChatId: shouldLinkChat ? chatId : current.userChatId,
    userTelegramId: shouldLinkChat ? msg.from?.id : current.userTelegramId,
    userTelegramFirstName:
      shouldLinkChat && msg.from?.first_name
        ? sanitizeText(msg.from.first_name, 80)
        : current.userTelegramFirstName,
    userTelegramFullName:
      shouldLinkChat && tgFullName ? tgFullName : current.userTelegramFullName,
    userTelegramHandle:
      shouldLinkChat && msg.from?.username
        ? `@${sanitizeText(msg.from.username, 64)}`
        : current.userTelegramHandle,
    conversation: appendConversationEntry(
      current,
      isAuthorizedAdmin ? 'admin' : 'user',
      `/myoder #${extracted}`,
      'myorder_lookup'
    ),
  };
  await upsertSupabaseRequest(updated);

  if (!isAuthorizedAdmin && isCancelledOrderStatus(updated.status)) {
    const {openOrders} = await loadAndLinkUserOrders(chatId, msg.from, false, 'cancelled_lookup');
    const activeHint =
      openOrders.length > 0
        ? `\n\n📦 You have an active order (<code>#${escapeTelegramHtml(openOrders[0].requestId)}</code>). Send that Request ID or tap <code>/myoder</code> to view it.`
        : '\n\nSubmit a new request on our website anytime if you want to start a fresh order.';
    await sendTelegramMessage(
      botToken,
      chatId,
      `❌ Request <code>#${escapeTelegramHtml(updated.requestId)}</code> is cancelled and is not active.${activeHint}`
    );
    return;
  }

  await sendOrderSummaryToChat(botToken, chatId, updated, isAuthorizedAdmin);
}

async function handleTelegramMyAllOrdersCommand(
  botToken: string,
  msg: TelegramMessage,
  isAuthorizedAdmin: boolean
): Promise<void> {
  const chatId = String(msg.chat.id);
  const senderUsername = msg.from?.username
    ? sanitizeText(msg.from.username, 64).replace(/^@/, '').toLowerCase()
    : '';

  await loadAndLinkUserOrders(chatId, msg.from, isAuthorizedAdmin, '/myalloder');
  const records = await readSupabaseRequests();

  const nowMs = Date.now();
  const linkedUserOrders = records
    .filter((r) => {
      if (r.userChatId === chatId) return true;
      if (!r.userChatId && !isAuthorizedAdmin && senderUsername) {
        return r.telegramUsername.replace(/^@/, '').trim().toLowerCase() === senderUsername;
      }
      return false;
    })
    .sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

  const allUserOrders = linkedUserOrders.filter((r) => {
    if (!isCancelledOrderStatus(r.status)) return true;
    const cancelledAtMs = getOrderCancelledAtMs(r);
    if (cancelledAtMs === null) return true;
    return nowMs - cancelledAtMs < CANCELLED_ORDER_RETENTION_MS;
  });

  if (linkedUserOrders.length === 0) {
    await sendTelegramMessage(
      botToken,
      chatId,
      'ℹ️ No Request Appeals are linked to your Telegram account yet.\n\nSubmit a request on our website first, or link an existing Request ID using:\n<code>/myoder #REMOVAL-0612DC936EB8</code>'
    );
    return;
  }

  if (allUserOrders.length === 0) {
    await sendTelegramMessage(
      botToken,
      chatId,
      'ℹ️ You currently have no active or recent Request Appeals.\n\nCancelled orders are automatically removed from /myalloder after 24 hours.\n\nSubmit a new request on our website anytime, or link a Request ID using:\n<code>/myoder #REMOVAL-0612DC936EB8</code>'
    );
    return;
  }

  const entryBlocks = allUserOrders.map((item, idx) => {
    const typeLabel = formatTypeLabel(item.requestType);
    const lines = [
      `<b>${idx + 1}. 🆔 <code>#${escapeTelegramHtml(item.requestId)}</code></b>`,
      `📂 <b>Type:</b> ${typeLabel} Request`,
      `🎯 <b>Target Type:</b> ${escapeTelegramHtml(item.targetType)}`,
      `🔗 <b>Target:</b> ${escapeTelegramHtml(item.targetValue)}`,
      `📌 <b>Status:</b> ${escapeTelegramHtml(getOrderStatusDisplayLabel(item))}`,
      `🕒 <b>Date &amp; Time:</b> ${escapeTelegramHtml(formatOrderDateTime(item.submittedAt))}`,
    ];
    if (item.priceQuote) {
      lines.push(`💰 <b>Price:</b> ${escapeTelegramHtml(item.priceQuote)}`);
    }
    return lines.join('\n');
  });

  const header = `📦 <b>All Your Request Orders (${allUserOrders.length})</b>`;
  const footer =
    '💡 Send <code>/myoder #REQUEST_ID</code> to open full details, or <code>/OrderCancel #REQUEST_ID</code> to cancel an active order.';

  const chunks: string[] = [];
  let currentChunk = header;

  for (const block of entryBlocks) {
    const candidate = `${currentChunk}\n\n${block}`;
    if (candidate.length > 3500) {
      chunks.push(currentChunk);
      currentChunk = block;
    } else {
      currentChunk = candidate;
    }
  }

  if (currentChunk.length + footer.length + 2 <= 3900) {
    chunks.push(`${currentChunk}\n\n${footer}`);
  } else {
    chunks.push(currentChunk);
    chunks.push(footer);
  }

  for (const chunk of chunks) {
    await sendTelegramMessage(botToken, chatId, chunk);
  }
}

async function handleTelegramOrderCancelCommand(
  botToken: string,
  msg: TelegramMessage,
  rawArgs: string,
  isAuthorizedAdmin: boolean
): Promise<void> {
  const chatId = String(msg.chat.id);
  const trimmed = rawArgs.trim();
  const tgFullName = getTelegramUserFullName(msg.from);

  let targetRequestId: string | null = null;
  if (trimmed) {
    const normalizedDirect = trimmed.toUpperCase().replace(/^#/, '');
    const extracted = isValidRequestId(normalizedDirect)
      ? normalizedDirect
      : extractRequestIdFromText(trimmed);

    if (!extracted || !isValidRequestId(extracted)) {
      await sendTelegramMessage(
        botToken,
        chatId,
        '⚠️ Invalid Request ID format.\n\nUse <code>/OrderCancel</code> to cancel your current order, or:\n<code>/OrderCancel #REMOVAL-0612DC936EB8</code>'
      );
      return;
    }
    targetRequestId = extracted;
  }

  await loadAndLinkUserOrders(chatId, msg.from, isAuthorizedAdmin, '/OrderCancel');
  const records = await readSupabaseRequests();

  let current: SupportRequestRecord | undefined;
  if (targetRequestId) {
    current = records.find((r) => r.requestId === targetRequestId);
    if (!current) {
      await sendTelegramMessage(
        botToken,
        chatId,
        `⚠️ Request Order <code>#${escapeTelegramHtml(targetRequestId)}</code> was not found in our system.`
      );
      return;
    }
    if (current.userChatId && current.userChatId !== chatId && !isAuthorizedAdmin) {
      await sendTelegramMessage(
        botToken,
        chatId,
        `⚠️ Request Order <code>#${escapeTelegramHtml(targetRequestId)}</code> belongs to another Telegram account.`
      );
      return;
    }
    if (isCancelledOrderStatus(current.status)) {
      await sendTelegramMessage(
        botToken,
        chatId,
        `ℹ️ Request Order <code>#${escapeTelegramHtml(current.requestId)}</code> is already <b>${escapeTelegramHtml(current.status)}</b>.`
      );
      return;
    }
  } else {
    current = records.find((r) => r.userChatId === chatId && !isCancelledOrderStatus(r.status));
    if (!current) {
      await sendTelegramMessage(
        botToken,
        chatId,
        'ℹ️ You currently have no active order to cancel.\n\nIf your order has a specific Request ID, send:\n<code>/OrderCancel #REMOVAL-0612DC936EB8</code>'
      );
      return;
    }
  }

  const updated: SupportRequestRecord = {
    ...current,
    userChatId: current.userChatId || (!isAuthorizedAdmin ? chatId : current.userChatId),
    userTelegramId: current.userTelegramId ?? msg.from?.id,
    userTelegramFirstName:
      current.userTelegramFirstName ||
      (msg.from?.first_name ? sanitizeText(msg.from.first_name, 80) : undefined),
    userTelegramFullName: current.userTelegramFullName || tgFullName,
    userTelegramHandle:
      current.userTelegramHandle ||
      (msg.from?.username ? `@${sanitizeText(msg.from.username, 64)}` : undefined),
    status: 'Cancelled',
    cancelledAt: new Date().toISOString(),
    conversation: appendConversationEntry(
      current,
      isAuthorizedAdmin ? 'admin' : 'user',
      'Order cancelled via /OrderCancel command.',
      'order_cancel_command'
    ),
  };
  await upsertSupabaseRequest(updated);

  const remainingOpen = records.filter(
    (r) =>
      r.requestId !== updated.requestId &&
      r.userChatId === chatId &&
      !isCancelledOrderStatus(r.status)
  );
  const typeLabel = formatTypeLabel(updated.requestType);
  const remainingNote =
    remainingOpen.length > 0
      ? `\n\n📦 You still have <b>${remainingOpen.length}</b> other order(s). Send <code>/myoder</code> to view or <code>/OrderCancel #REQUEST_ID</code> to cancel another.`
      : '';

  await sendTelegramMessage(
    botToken,
    chatId,
    `❌ Your <b>${typeLabel} request</b> (<code>#${escapeTelegramHtml(updated.requestId)}</code>) has been cancelled successfully.${remainingNote}`
  );

  const displayName = updated.userTelegramFullName || updated.userTelegramFirstName || updated.fullName;
  const displayUsername =
    updated.userTelegramHandle || (updated.userTelegramId ? 'Not set' : updated.telegramUsername);

  await sendTelegramAdminText(
    `🚫 <b>USER CANCELLED REQUEST (/OrderCancel)</b>\n\n🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(updated.requestId)}</code>\n📂 <b>Type:</b> ${typeLabel}\n👤 <b>Name:</b> ${escapeTelegramHtml(displayName)} (${escapeTelegramHtml(displayUsername)})`
  );
}

async function handleTelegramCallbackQuery(
  supportToken: string,
  query: TelegramCallbackQuery
): Promise<void> {
  const data = (query.data || '').trim();
  const [action, rawId] = data.split(':');
  const requestId = (rawId || '').trim().toUpperCase();
  const chatId = query.message?.chat?.id ? String(query.message.chat.id) : String(query.from.id);

  if (!action || !isValidRequestId(requestId)) {
    await callTelegramApi(supportToken, 'answerCallbackQuery', {
      callback_query_id: query.id,
      text: 'Invalid action.',
      show_alert: false,
    });
    return;
  }

  const current = await readSupabaseRequestById(requestId);
  if (!current) {
    await callTelegramApi(supportToken, 'answerCallbackQuery', {
      callback_query_id: query.id,
      text: 'Request ID not found.',
    });
    return;
  }

  if (current.userChatId && current.userChatId !== chatId) {
    await callTelegramApi(supportToken, 'answerCallbackQuery', {
      callback_query_id: query.id,
      text: 'This request belongs to another Telegram chat.',
      show_alert: true,
    });
    return;
  }

  if (action === 'confirm_yes' || action === 'confirm_no') {
    if (query.message?.message_id) {
      await callTelegramApi(supportToken, 'editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: query.message.message_id,
        reply_markup: {inline_keyboard: []},
      });
    }

    if (current.userConfirmedStart !== undefined || current.status !== 'Pending') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: `Already recorded (${current.status}).`,
      });
      return;
    }

    const nextStatus: RequestStatus =
      action === 'confirm_yes' ? 'Waiting for Admin Price' : 'Cancelled';
    const userActionText = action === 'confirm_yes' ? 'Clicked YES' : 'Clicked NO';
    const tgFullName = getTelegramUserFullName(query.from);

    let updated: SupportRequestRecord = {
      ...current,
      userChatId: current.userChatId || chatId,
      userTelegramId: current.userTelegramId || query.from.id,
      userTelegramFirstName:
        current.userTelegramFirstName ||
        (query.from.first_name ? sanitizeText(query.from.first_name, 80) : undefined),
      userTelegramFullName: current.userTelegramFullName || tgFullName,
      userTelegramHandle:
        current.userTelegramHandle ||
        (query.from.username ? `@${sanitizeText(query.from.username, 64)}` : undefined),
      userConfirmedStart: action === 'confirm_yes',
      status: nextStatus,
      cancelledAt: nextStatus === 'Cancelled' ? new Date().toISOString() : undefined,
      conversation: appendConversationEntry(current, 'user', userActionText, action),
    };

    const typeLabel = formatTypeLabel(updated.requestType);

    if (action === 'confirm_yes') {
      updated = {
        ...updated,
        conversation: appendConversationEntry(
          updated,
          'system',
          'Confirmed request. Status set to Waiting for Admin Price.',
          'waiting_for_admin_price'
        ),
      };
      await upsertSupabaseRequest(updated);

      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Request confirmed!',
      });

      const userReply = `✅ Thank you! Your <b>${typeLabel} request</b> (<code>#${escapeTelegramHtml(updated.requestId)}</code>) has been confirmed.\n\n⏳ <b>Status:</b> Waiting for Admin Price\nOur support team has been notified and will send your custom price quotation here shortly.`;
      await sendTelegramMessage(supportToken, chatId, userReply);

      const displayFullName = updated.userTelegramFullName || updated.userTelegramFirstName || updated.fullName;
      const displayUsername = updated.userTelegramHandle || (updated.userTelegramId ? 'Not set' : updated.telegramUsername);

      const adminAlert = [
        `✅ <b>USER CONFIRMED — WAITING FOR ADMIN PRICE</b>`,
        '',
        `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(updated.requestId)}</code>`,
        `📂 <b>Request Type:</b> ${typeLabel} Request`,
        `👤 <b>Full Name:</b> ${escapeTelegramHtml(displayFullName)}`,
        `🆔 <b>Username:</b> ${escapeTelegramHtml(displayUsername)}`,
        `💬 <b>Chat ID:</b> <code>${escapeTelegramHtml(chatId)}</code>`,
        `🎯 <b>Target Type:</b> ${escapeTelegramHtml(updated.targetType)}`,
        `🔗 <b>Target:</b> ${escapeTelegramHtml(updated.targetValue)}`,
        `📝 <b>Reason:</b> ${escapeTelegramHtml(updated.reason)}`,
        `⏳ <b>Status:</b> Waiting for Admin Price`,
        '',
        `💡 Reply with price using:`,
        `<code>/Reply${escapeTelegramHtml(updated.requestId)}\nPrice : 50$</code>`,
        '',
        `💬 Or send any custom message:`,
        `<code>/Reply Your custom message</code>`,
      ].join('\n');

      await sendTelegramAdminText(adminAlert);
    } else {
      updated = {
        ...updated,
        conversation: appendConversationEntry(
          updated,
          'system',
          'Request cancelled by user.',
          'cancelled_by_user'
        ),
      };
      await upsertSupabaseRequest(updated);

      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Request cancelled.',
      });

      const cancelMsg = `Your <b>${typeLabel} request</b> (<code>#${escapeTelegramHtml(updated.requestId)}</code>) has been cancelled politely as requested.\n\nIf you need help again anytime, you can submit a fresh request on the Team Tornado website.`;
      await sendTelegramMessage(supportToken, chatId, cancelMsg);

      await sendTelegramAdminText(
        `🚫 <b>USER CANCELLED REQUEST</b>\n\n🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(updated.requestId)}</code>\n📂 <b>Type:</b> ${typeLabel}\n👤 <b>Name:</b> ${escapeTelegramHtml(updated.fullName)} (${escapeTelegramHtml(updated.telegramUsername)})`
      );
    }
    return;
  }

  if (action === 'price_proceed' || action === 'price_cancel') {
    if (query.message?.message_id) {
      await callTelegramApi(supportToken, 'editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: query.message.message_id,
        reply_markup: {inline_keyboard: []},
      });
    }

    if (
      current.priceDecision !== undefined ||
      current.status === 'Confirmed' ||
      current.status === 'Cancelled'
    ) {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: `Response already recorded (${current.status}).`,
      });
      return;
    }

    const decision = action === 'price_proceed' ? 'proceed' : 'cancel';
    const nextStatus: RequestStatus = decision === 'proceed' ? 'Confirmed' : 'Cancelled';
    const userActionText = decision === 'proceed' ? 'Clicked YES, PROCEED' : 'Clicked NO, CANCEL';
    const nowIso = new Date().toISOString();
    const typeLabel = formatTypeLabel(current.requestType);

    let updated: SupportRequestRecord = {
      ...current,
      priceDecision: decision,
      priceDecidedAt: nowIso,
      status: nextStatus,
      cancelledAt: nextStatus === 'Cancelled' ? nowIso : undefined,
      conversation: appendConversationEntry(current, 'user', userActionText, action),
    };

    if (action === 'price_proceed') {
      updated = {
        ...updated,
        conversation: appendConversationEntry(
          updated,
          'system',
          `User accepted service price (${updated.priceQuote || ''}). Status set to Confirmed.`,
          'price_accepted'
        ),
      };
      await upsertSupabaseRequest(updated);

      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Confirmed! Proceeding with request.',
      });

      await sendTelegramMessage(
        supportToken,
        chatId,
        `✅ <b>Price Confirmed!</b>\n\nThank you for confirming <b>${escapeTelegramHtml(updated.priceQuote || '')}</b> for Request ID <code>#${escapeTelegramHtml(updated.requestId)}</code>.\n⏳ <b>Order Status:</b> Pending..\n\nOnce Admin verifies and marks your order with <code>/Done</code>, it will move to <b>Processing</b>.`
      );

      await sendTelegramAdminText(
        [
          `🎉 <b>USER ACCEPTED PRICE — YES, PROCEED</b>`,
          '',
          `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(updated.requestId)}</code>`,
          `📂 <b>Request Type:</b> ${typeLabel} Request`,
          `💰 <b>Agreed Price:</b> ${escapeTelegramHtml(updated.priceQuote || 'N/A')}`,
          `👤 <b>Full Name:</b> ${escapeTelegramHtml(updated.fullName)}`,
          `💬 <b>Username:</b> ${escapeTelegramHtml(updated.telegramUsername)}`,
          `🔗 <b>Target:</b> ${escapeTelegramHtml(updated.targetValue)}`,
        ].join('\n')
      );
    } else {
      updated = {
        ...updated,
        conversation: appendConversationEntry(
          updated,
          'system',
          'User declined service price. Request cancelled.',
          'price_declined'
        ),
      };
      await upsertSupabaseRequest(updated);

      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Request cancelled.',
      });

      await sendTelegramMessage(
        supportToken,
        chatId,
        `Your <b>${typeLabel} request</b> (<code>#${escapeTelegramHtml(updated.requestId)}</code>) has been cancelled as requested.\n\nThank you for contacting Team Tornado Support.`
      );

      await sendTelegramAdminText(
        [
          `❌ <b>USER DECLINED PRICE — NO, CANCEL</b>`,
          '',
          `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(updated.requestId)}</code>`,
          `📂 <b>Request Type:</b> ${typeLabel} Request`,
          `💰 <b>Quoted Price:</b> ${escapeTelegramHtml(updated.priceQuote || 'N/A')}`,
          `👤 <b>Full Name:</b> ${escapeTelegramHtml(updated.fullName)}`,
          `💬 <b>Username:</b> ${escapeTelegramHtml(updated.telegramUsername)}`,
        ].join('\n')
      );
    }
    return;
  }

  if (action === 'user_cancel') {
    if (query.message?.message_id) {
      await callTelegramApi(supportToken, 'editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: query.message.message_id,
        reply_markup: {inline_keyboard: []},
      });
    }

    if (isCancelledOrderStatus(current.status)) {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: `Request already closed (${current.status}).`,
      });
      return;
    }

    const updated: SupportRequestRecord = {
      ...current,
      userChatId: current.userChatId || chatId,
      status: 'Cancelled',
      cancelledAt: new Date().toISOString(),
      conversation: appendConversationEntry(
        current,
        'user',
        'Cancelled request via ❌ Cancel Request button.',
        'user_cancel'
      ),
    };
    await upsertSupabaseRequest(updated);

    const typeLabel = formatTypeLabel(updated.requestType);
    await callTelegramApi(supportToken, 'answerCallbackQuery', {
      callback_query_id: query.id,
      text: 'Request cancelled.',
    });

    await sendTelegramMessage(
      supportToken,
      chatId,
      `❌ Your <b>${typeLabel} request</b> (<code>#${escapeTelegramHtml(updated.requestId)}</code>) has been cancelled as requested.\n\nIf you need help again anytime, you can submit a new request on the Team Tornado website.`
    );

    const tgFullName = updated.userTelegramFullName || updated.userTelegramFirstName || updated.fullName;
    const tgUsername = updated.userTelegramHandle || (updated.userTelegramId ? 'Not set' : updated.telegramUsername);

    await sendTelegramAdminText(
      `🚫 <b>USER CANCELLED REQUEST</b>\n\n🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(updated.requestId)}</code>\n📂 <b>Type:</b> ${typeLabel}\n👤 <b>Name:</b> ${escapeTelegramHtml(tgFullName)} (${escapeTelegramHtml(tgUsername)})`
    );
    return;
  }

  if (action === 'payqr_bep20' || action === 'payqr_trc20' || action === 'payqr_binance') {
    const paymentIssueReplyMarkup = {
      inline_keyboard: [
        [{text: '• For any issue Contact us •', url: 'https://t.me/TXGMANAGER'}],
      ],
    };

    if (action === 'payqr_bep20') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'USDT (BEP20) details sent!',
      });
      const caption = [
        '🟡 <b>USDT (BEP20)</b>',
        '',
        '•Address:',
        '<code>0x7f7fc7105b11a4c509feec03e7822e58a5e4d20d</code>',
        '',
        '⚠️ Send Only BEP20 (BSC) Network.',
        '',
        'Please send a screenshot after Payment.',
      ].join('\n');
      const photoRes = await sendPaymentQrPhoto(
        supportToken,
        chatId,
        'IMG_20261130_105618_370_68acef22.jpg',
        caption,
        paymentIssueReplyMarkup
      );
      if (!photoRes.ok) {
        await sendTelegramMessage(supportToken, chatId, caption, {
          reply_markup: paymentIssueReplyMarkup,
        });
      }
      await upsertSupabaseRequest({
        ...current,
        conversation: appendConversationEntry(current, 'user', 'Selected BEP 20 payment option.', 'payqr_bep20'),
      });
      return;
    }

    if (action === 'payqr_trc20') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'USDT (TRC20) details sent!',
      });
      const caption = [
        '🔵 <b>USDT (TRC20)</b>',
        '',
        '• Address:',
        '<code>TWSLtfrcKjzPXvADkhCbK8VbJvDgfsu1hJ</code>',
        '',
        '⚠️ Send Only TRC20 (TRON) Network',
        '',
        'Please send a screenshot after Payment.',
      ].join('\n');
      const photoRes = await sendPaymentQrPhoto(
        supportToken,
        chatId,
        'IMG_20261130_110928_658_05d2abe9.jpg',
        caption,
        paymentIssueReplyMarkup
      );
      if (!photoRes.ok) {
        await sendTelegramMessage(supportToken, chatId, caption, {
          reply_markup: paymentIssueReplyMarkup,
        });
      }
      await upsertSupabaseRequest({
        ...current,
        conversation: appendConversationEntry(current, 'user', 'Selected TRC 20 payment option.', 'payqr_trc20'),
      });
      return;
    }

    await callTelegramApi(supportToken, 'answerCallbackQuery', {
      callback_query_id: query.id,
      text: 'Binance Pay ID details sent!',
    });
    const caption = [
      '🟨 <b>Binance Pay ID</b>',
      '',
      'BINANCE 🆔',
      '<code>1071306631</code>',
      '',
      'Please send a screenshot after Payment.',
    ].join('\n');
    const photoRes = await sendPaymentQrPhoto(
      supportToken,
      chatId,
      'IMG_20261130_111305_281_38b75e99.jpg',
      caption,
      paymentIssueReplyMarkup
    );
    if (!photoRes.ok) {
      await sendTelegramMessage(supportToken, chatId, caption, {
        reply_markup: paymentIssueReplyMarkup,
      });
    }
    await upsertSupabaseRequest({
      ...current,
      conversation: appendConversationEntry(current, 'user', 'Selected BINANCE ID payment option.', 'payqr_binance'),
    });
    return;
  }

  await callTelegramApi(supportToken, 'answerCallbackQuery', {
    callback_query_id: query.id,
    text: 'Unsupported action.',
  });
}

async function runAdminBroadcastToAllUsers(options: {
  replyBotToken: string;
  adminReplyChatId: string;
  supportToken: string;
  body: string;
  media?: {
    fileId: string;
    mediaKind: 'photo' | 'document';
    fileName?: string;
    mimeType?: string;
  };
}): Promise<void> {
  const {replyBotToken, adminReplyChatId, supportToken, body, media} = options;
  if (!supportToken) {
    await sendTelegramMessage(replyBotToken, adminReplyChatId, '⚠️ Support bot token is not configured.');
    return;
  }

  const recipients = await getAllBroadcastUserChatIds();
  if (recipients.length === 0) {
    await sendTelegramMessage(
      replyBotToken,
      adminReplyChatId,
      '⚠️ No bot users found yet. Users are added automatically once they start @HelpLine24x7bot.'
    );
    return;
  }

  const cleanBody = sanitizeText(body, media ? 900 : 3500);
  const formattedText = cleanBody
    ? `📢 <b>Team Tornado</b>\n\n${escapeTelegramHtml(cleanBody)}`
    : '📢 <b>Team Tornado</b>';

  let sentCount = 0;
  let failedCount = 0;

  for (const targetChatId of recipients) {
    const res = media
      ? await sendTelegramUserMedia({
          sourceBotToken: supportToken,
          userChatId: targetChatId,
          fileId: media.fileId,
          mediaKind: media.mediaKind,
          caption: formattedText,
          fileName: media.fileName,
          mimeType: media.mimeType,
        })
      : await sendTelegramMessage(supportToken, targetChatId, formattedText);

    if (res.ok) sentCount += 1;
    else failedCount += 1;

    if (recipients.length > 1) {
      await new Promise((resolve) => setTimeout(resolve, 45));
    }
  }

  await sendTelegramMessage(
    replyBotToken,
    adminReplyChatId,
    [
      '📢 <b>Broadcast Completed</b>',
      '',
      `👥 <b>Total Bot Users:</b> ${recipients.length}`,
      `✅ <b>Delivered:</b> ${sentCount}`,
      `❌ <b>Failed/Blocked:</b> ${failedCount}`,
    ].join('\n')
  );
}

async function processTelegramUpdate(
  update: TelegramUpdate,
  sourceBot: BotRole = 'support'
): Promise<void> {
  if (!update || typeof update.update_id !== 'number') return;
  const dedupeKey = `${sourceBot}:${update.update_id}`;
  if (processedTelegramUpdateIds.has(dedupeKey)) return;
  processedTelegramUpdateIds.add(dedupeKey);
  if (processedTelegramUpdateIds.size > 4000) {
    const oldest = processedTelegramUpdateIds.values().next().value;
    if (typeof oldest === 'string') processedTelegramUpdateIds.delete(oldest);
  }

  const supportToken = getSupportBotToken();
  const adminToken = getAdminBotToken();
  const replyBotToken = sourceBot === 'admin' ? adminToken || supportToken : supportToken;
  if (!replyBotToken) return;

  if (update.my_chat_member) {
    if (sourceBot === 'support' && update.my_chat_member.chat?.type === 'private') {
      const memberStatus = update.my_chat_member.new_chat_member?.status;
      if (memberStatus === 'member' || memberStatus === 'administrator' || memberStatus === 'restricted') {
        const memberChatId = String(update.my_chat_member.chat.id);
        const {isBotAdmin} = await resolveBotAdminStatus(
          memberChatId,
          update.my_chat_member.from?.id ? String(update.my_chat_member.from.id) : ''
        );
        if (!isBotAdmin) {
          await recordBotUserInteraction(memberChatId, update.my_chat_member.from);
        }
      }
    }
    return;
  }

  if (update.callback_query) {
    if (sourceBot === 'support' && supportToken) {
      const cbChatId = update.callback_query.message?.chat?.id
        ? String(update.callback_query.message.chat.id)
        : String(update.callback_query.from.id);
      await recordBotUserInteraction(cbChatId, update.callback_query.from);
      await handleTelegramCallbackQuery(supportToken, update.callback_query);
    }
    return;
  }

  const msg = update.message;
  if (!msg) return;

  const chatId = String(msg.chat.id);
  const fromId = msg.from?.id ? String(msg.from.id) : '';
  const {isBotAdmin: isAuthorizedAdmin, isOwnerAdmin} = await resolveBotAdminStatus(chatId, fromId);

  if (sourceBot === 'admin' && !isAuthorizedAdmin) {
    return;
  }

  if (sourceBot === 'support' && !isAuthorizedAdmin) {
    await recordBotUserInteraction(chatId, msg.from);
    if (msg.contact || msg.text?.trim() === '📱 Verify Country (Share Contact)') {
      await clearLegacyReplyKeyboardForChat(replyBotToken, chatId);
      return;
    }
    if (!clearedReplyKeyboardChats.has(chatId)) {
      await clearLegacyReplyKeyboardForChat(replyBotToken, chatId);
    }
  }

  const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
  const isImageDocument = Boolean(
    msg.document?.file_id && msg.document.mime_type?.toLowerCase().startsWith('image/')
  );

  // Forward user photos on support bot to Admin
  if (sourceBot === 'support' && !isAuthorizedAdmin && (hasPhoto || isImageDocument)) {
    const cleanCaption = sanitizeText(msg.caption || '', 400);
    const tgFullName = getTelegramUserFullName(msg.from);
    const tgHandle = msg.from?.username ? `@${sanitizeText(msg.from.username, 64)}` : undefined;
    const senderUsername = msg.from?.username
      ? sanitizeText(msg.from.username, 64).replace(/^@/, '').toLowerCase()
      : '';
    const logEntryText = cleanCaption ? `[Photo] ${cleanCaption}` : '[Photo]';

    const records = await readSupabaseRequests();
    let targetRecord =
      records.find(
        (r) =>
          r.userChatId === chatId &&
          r.status !== 'Cancelled' &&
          r.status !== 'Declined' &&
          r.status !== 'Resolved'
      ) || records.find((r) => r.userChatId === chatId);

    if (!targetRecord && senderUsername) {
      targetRecord = records.find(
        (r) =>
          !r.userChatId &&
          !isCancelledOrderStatus(r.status) &&
          r.telegramUsername.replace(/^@/, '').trim().toLowerCase() === senderUsername
      );
    }

    if (!targetRecord) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        'Please send <code>/myoder</code> or start the bot from your website receipt link so we can link your photo to a Request ID.'
      );
      return;
    }

    const updatedRecord: SupportRequestRecord = {
      ...targetRecord,
      userChatId: targetRecord.userChatId || chatId,
      userTelegramId: msg.from?.id ?? targetRecord.userTelegramId,
      userTelegramFirstName: msg.from?.first_name
        ? sanitizeText(msg.from.first_name, 80)
        : targetRecord.userTelegramFirstName,
      userTelegramFullName: tgFullName || targetRecord.userTelegramFullName,
      userTelegramHandle: tgHandle || targetRecord.userTelegramHandle,
      conversation: appendConversationEntry(targetRecord, 'user', logEntryText, 'user_photo'),
    };
    await upsertSupabaseRequest(updatedRecord);

    const displayFullName =
      updatedRecord.userTelegramFullName ||
      updatedRecord.userTelegramFirstName ||
      updatedRecord.fullName;
    const displayUsername =
      updatedRecord.userTelegramHandle ||
      (updatedRecord.userTelegramId ? 'Not set' : updatedRecord.telegramUsername);

    const captionLines = [
      `📸 <b>USER PHOTO</b>`,
      `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(updatedRecord.requestId)}</code>`,
      `👤 <b>Full Name:</b> ${escapeTelegramHtml(displayFullName)}`,
      `🆔 <b>Username:</b> ${escapeTelegramHtml(displayUsername)}`,
      `💬 <b>Chat ID:</b> <code>${escapeTelegramHtml(chatId)}</code>`,
    ];
    if (cleanCaption) {
      captionLines.push('', `💬 <b>Caption:</b>`, escapeTelegramHtml(cleanCaption));
    }
    captionLines.push(
      '',
      `Reply: <code>/Reply${escapeTelegramHtml(updatedRecord.requestId)} Your message</code>`,
      `Or price: <code>/Reply${escapeTelegramHtml(updatedRecord.requestId)}\nPrice : 50$</code>`
    );

    const mediaGroupId = msg.media_group_id;
    let shouldSendAck = true;
    if (mediaGroupId) {
      if (recentAckedMediaGroups.has(mediaGroupId)) {
        shouldSendAck = false;
      } else {
        recentAckedMediaGroups.add(mediaGroupId);
        if (recentAckedMediaGroups.size > 500) {
          const oldest = recentAckedMediaGroups.values().next().value;
          if (typeof oldest === 'string') recentAckedMediaGroups.delete(oldest);
        }
      }
    }

    const chosenPhoto = hasPhoto ? msg.photo![msg.photo!.length - 1] : null;
    const fileId = chosenPhoto ? chosenPhoto.file_id : msg.document!.file_id;
    const mediaKind: 'photo' | 'document' = chosenPhoto ? 'photo' : 'document';

    const forwardPromise = sendTelegramAdminMedia({
      sourceBotToken: replyBotToken,
      fileId,
      mediaKind,
      caption: captionLines.join('\n'),
      fileName: msg.document?.file_name,
      mimeType: msg.document?.mime_type,
    }).then(async (res) => {
      if (!res.ok) {
        await sendTelegramAdminText(
          `${captionLines.join('\n')}\n\n⚠️ <i>Photo attachment could not be mirrored (${escapeTelegramHtml(res.error || 'error')}).</i>`
        );
      }
    });

    await Promise.all([
      shouldSendAck
        ? sendTemporaryTelegramMessage(replyBotToken, chatId, 'Your message received ✅', 1500)
        : Promise.resolve(),
      forwardPromise,
    ]);
    return;
  }

  // Forward Admin photos directly to user or broadcast
  if (isAuthorizedAdmin && (hasPhoto || isImageDocument)) {
    const rawCaption = (msg.caption || '').trim();
    const parsedCaptionBroadcast = rawCaption
      ? parseAdminBroadcastCommand(rawCaption)
      : {matched: false, hasAllFlag: false, body: ''};

    if (parsedCaptionBroadcast.matched) {
      if (!parsedCaptionBroadcast.hasAllFlag) {
        await sendTelegramMessage(
          replyBotToken,
          chatId,
          '📢 <b>Broadcast Usage (Admin Only):</b>\n\n<code>/broadcast -all\nMessage Hello Dear</code>'
        );
        return;
      }
      const chosenPhoto = hasPhoto ? msg.photo![msg.photo!.length - 1] : null;
      const fileId = chosenPhoto ? chosenPhoto.file_id : msg.document!.file_id;
      const mediaKind: 'photo' | 'document' = chosenPhoto ? 'photo' : 'document';
      await runAdminBroadcastToAllUsers({
        replyBotToken,
        adminReplyChatId: chatId,
        supportToken,
        body: parsedCaptionBroadcast.body,
        media: {
          fileId,
          mediaKind,
          fileName: msg.document?.file_name,
          mimeType: msg.document?.mime_type,
        },
      });
      return;
    }

    const parsedCaptionReply = rawCaption
      ? parseAdminReplyCommand(rawCaption)
      : {matched: false, invalidIdAttempt: false, explicitRequestId: null, body: ''};

    if (parsedCaptionReply.matched && parsedCaptionReply.invalidIdAttempt) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⚠️ Invalid Request ID format in photo caption. Example:\n<code>/ReplyREMOVAL-2753C0FA1D90 Optional caption</code>'
      );
      return;
    }

    const targetRequestId =
      parsedCaptionReply.explicitRequestId ||
      extractRequestIdFromText(rawCaption) ||
      extractRequestIdFromText(msg.reply_to_message?.text || msg.reply_to_message?.caption) ||
      (await resolveDefaultAdminReplyRequestId());

    if (!targetRequestId) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⚠️ No active user chat found to send photo to. Wait for the user to start @HelpLine24x7bot, or include a Request ID in the photo caption:\n<code>/ReplyREMOVAL-2753C0FA1D90 Optional caption</code>'
      );
      return;
    }

    const targetRecord = await readSupabaseRequestById(targetRequestId);
    if (!targetRecord) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Request ID <code>#${escapeTelegramHtml(targetRequestId)}</code> was not found.`
      );
      return;
    }
    if (!targetRecord.userChatId) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ User has not started @HelpLine24x7bot yet for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.`
      );
      return;
    }

    let cleanCaption = parsedCaptionReply.matched ? parsedCaptionReply.body : rawCaption;
    if (!parsedCaptionReply.matched && cleanCaption) {
      cleanCaption = cleanCaption
        .replace(/#?(?:REMOVAL|RECOVERY)-[0-9A-F]{10,16}|#?TT-(?:RMV|RCV)-[0-9A-F]{8,14}/gi, '')
        .trim();
    }
    cleanCaption = sanitizeText(cleanCaption, 500);

    const userCaptionLines = [
      `📸 <b>Photo from Team Tornado</b>`,
      `🆔 <b>Request ID:</b> <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>`,
    ];
    if (cleanCaption) {
      userCaptionLines.push('', `📩 <b>Admin Message:</b>`, escapeTelegramHtml(cleanCaption));
    }

    const chosenPhoto = hasPhoto ? msg.photo![msg.photo!.length - 1] : null;
    const fileId = chosenPhoto ? chosenPhoto.file_id : msg.document!.file_id;
    const mediaKind: 'photo' | 'document' = chosenPhoto ? 'photo' : 'document';

    const sendRes = await sendTelegramUserMedia({
      sourceBotToken: replyBotToken,
      userChatId: targetRecord.userChatId,
      fileId,
      mediaKind,
      caption: userCaptionLines.join('\n'),
      fileName: msg.document?.file_name,
      mimeType: msg.document?.mime_type,
    });

    if (!sendRes.ok) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Failed to deliver photo to user: ${escapeTelegramHtml(sendRes.error || 'Unknown error')}`
      );
      return;
    }

    const logText = cleanCaption ? `[Photo] ${cleanCaption}` : '[Photo]';
    await upsertSupabaseRequest({
      ...targetRecord,
      conversation: appendConversationEntry(targetRecord, 'admin', logText, 'admin_photo'),
    });

    const mediaGroupId = msg.media_group_id;
    let shouldSendConfirm = true;
    if (mediaGroupId) {
      const groupKey = `admin:${mediaGroupId}`;
      if (recentAckedMediaGroups.has(groupKey)) {
        shouldSendConfirm = false;
      } else {
        recentAckedMediaGroups.add(groupKey);
        if (recentAckedMediaGroups.size > 500) {
          const oldest = recentAckedMediaGroups.values().next().value;
          if (typeof oldest === 'string') recentAckedMediaGroups.delete(oldest);
        }
      }
    }

    if (shouldSendConfirm) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `✅ Photo delivered to user for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.`
      );
    }
    return;
  }

  if (!msg.text) return;
  const text = msg.text.trim();

  // /start <RequestID>
  if (/^\/start(?:\b|@)/i.test(text)) {
    if (sourceBot === 'admin') {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '👋 <b>Team Tornado Admin Bot</b> is active.\n\nUse <code>/ReplyREMOVAL-XXXXXXXXXXXX</code> with <code>Price : 50$</code>, <code>/Reply Your message</code>, <code>/payqr</code>, <code>/Done</code>, <code>/Review</code>, <code>/Complete</code>, <code>/alluser</code>, or <code>/broadcast -all\nMessage Hello Dear</code>.'
      );
      return;
    }
    const payload = text.replace(/^\/start(?:@\w+)?/i, '').trim();
    await handleTelegramStartCommand(replyBotToken, msg, payload);
    return;
  }

  // /myalloder
  if (/^\/myallo(?:d|rd)er(?:@\w+)?(?=$|\s)/i.test(text)) {
    await handleTelegramMyAllOrdersCommand(replyBotToken, msg, isAuthorizedAdmin);
    return;
  }

  // /myoder
  const myOrderMatch = text.match(
    /^\/myo(?:d|rd)er(?:@\w+)?(?=$|\s|#|(?:REMOVAL|RECOVERY|TT)-)([\s\S]*)$/i
  );
  if (myOrderMatch) {
    const rawArgs = (myOrderMatch[1] || '').trim();
    await handleTelegramMyOrderCommand(replyBotToken, msg, rawArgs, isAuthorizedAdmin);
    return;
  }

  // /OrderCancel
  const orderCancelMatch = text.match(
    /^\/OrderCancel(?:@\w+)?(?=$|\s|#|(?:REMOVAL|RECOVERY|TT)-)([\s\S]*)$/i
  );
  if (orderCancelMatch) {
    const rawArgs = (orderCancelMatch[1] || '').trim();
    await handleTelegramOrderCancelCommand(replyBotToken, msg, rawArgs, isAuthorizedAdmin);
    return;
  }

  // /payqr
  const payQrMatch = text.match(
    /^\/payqr(?:@\w+)?(?=$|\s|#|(?:REMOVAL|RECOVERY|TT)-)([\s\S]*)$/i
  );
  if (payQrMatch) {
    if (!isAuthorizedAdmin) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⛔ Unauthorized: Only authorized Admins can send payment QR options.'
      );
      return;
    }

    const rawArgs = (payQrMatch[1] || '').trim();
    const normalizedDirect = rawArgs.toUpperCase().replace(/^#/, '');
    let targetRequestId: string | null = null;
    if (rawArgs) {
      targetRequestId = isValidRequestId(normalizedDirect)
        ? normalizedDirect
        : extractRequestIdFromText(rawArgs);
      if (!targetRequestId || !isValidRequestId(targetRequestId)) {
        await sendTelegramMessage(
          replyBotToken,
          chatId,
          '⚠️ Invalid Request ID format. Example:\n<code>/payqr</code> or <code>/payqr #REMOVAL-2753C0FA1D90</code>'
        );
        return;
      }
    } else {
      targetRequestId =
        extractRequestIdFromText(msg.reply_to_message?.text || msg.reply_to_message?.caption) ||
        (await resolveDefaultAdminReplyRequestId());
    }

    if (!targetRequestId) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⚠️ No active user chat found to send payment QR options to. Wait for the user to start @HelpLine24x7bot, or run:\n<code>/payqr #REMOVAL-2753C0FA1D90</code>'
      );
      return;
    }

    const targetRecord = await readSupabaseRequestById(targetRequestId);
    if (!targetRecord) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Request ID <code>#${escapeTelegramHtml(targetRequestId)}</code> was not found.`
      );
      return;
    }
    if (!targetRecord.userChatId || !supportToken) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ User has not started @HelpLine24x7bot yet for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.`
      );
      return;
    }

    const paymentMenuText = [
      '🤝 Thank You For Your Trust &amp; Support',
      '',
      'Your trust means everything to us.',
      'We appreciate every customer who chooses our payment method ⚡',
      '',
      '(Only Received USDT Payment)',
      '',
      'Thank you 😊',
    ].join('\n');

    const userSendRes = await sendTelegramMessage(supportToken, targetRecord.userChatId, paymentMenuText, {
      reply_markup: {
        inline_keyboard: [
          [
            {text: 'BEP 20', callback_data: `payqr_bep20:${targetRecord.requestId}`},
            {text: 'TRC 20', callback_data: `payqr_trc20:${targetRecord.requestId}`},
          ],
          [
            {text: 'BINANCE ID', callback_data: `payqr_binance:${targetRecord.requestId}`},
          ],
        ],
      },
    });

    if (!userSendRes.ok) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Failed to deliver payment options to user: ${escapeTelegramHtml(userSendRes.error || 'Unknown error')}`
      );
      return;
    }

    await upsertSupabaseRequest({
      ...targetRecord,
      conversation: appendConversationEntry(
        targetRecord,
        'admin',
        'Sent USDT payment method options (/payqr).',
        'admin_payqr'
      ),
    });

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `✅ Payment options sent to user for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.`
    );
    return;
  }

  // /Done
  const doneCmdMatch = text.match(
    /^\/done(?:@\w+)?(?=$|\s|#|(?:REMOVAL|RECOVERY|TT)-)([\s\S]*)$/i
  );
  if (doneCmdMatch) {
    if (!isAuthorizedAdmin) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⛔ Unauthorized: Only authorized Admins can confirm payments.'
      );
      return;
    }

    const rawArgs = (doneCmdMatch[1] || '').trim();
    const normalizedDirect = rawArgs.toUpperCase().replace(/^#/, '');
    let targetRequestId: string | null = null;
    if (rawArgs) {
      targetRequestId = isValidRequestId(normalizedDirect)
        ? normalizedDirect
        : extractRequestIdFromText(rawArgs);
      if (!targetRequestId || !isValidRequestId(targetRequestId)) {
        await sendTelegramMessage(
          replyBotToken,
          chatId,
          '⚠️ Invalid Request ID format. Example:\n<code>/Done</code> or <code>/Done #REMOVAL-2753C0FA1D90</code>'
        );
        return;
      }
    } else {
      targetRequestId =
        extractRequestIdFromText(msg.reply_to_message?.text || msg.reply_to_message?.caption) ||
        (await resolveDefaultAdminReplyRequestId());
    }

    if (!targetRequestId) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⚠️ No active user chat found to confirm payment for. Wait for the user to start @HelpLine24x7bot, or run:\n<code>/Done #REMOVAL-2753C0FA1D90</code>'
      );
      return;
    }

    const targetRecord = await readSupabaseRequestById(targetRequestId);
    if (!targetRecord) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Request ID <code>#${escapeTelegramHtml(targetRequestId)}</code> was not found.`
      );
      return;
    }
    if (!targetRecord.userChatId || !supportToken) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ User has not started @HelpLine24x7bot yet for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.`
      );
      return;
    }

    const typeLabel = formatTypeLabel(targetRecord.requestType);
    const targetLabel = getUserTargetLabel(targetRecord);
    const doneLines = [
      '✅ <b>Payment received</b>',
      '',
      '📋 <b>Your Submitted Request Details</b>',
      `🆔 <b>Request ID:</b> <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>`,
      `📂 <b>Request Type:</b> ${typeLabel} Request`,
      `👤 <b>Full Name:</b> ${escapeTelegramHtml(targetRecord.fullName)}`,
      `🆔 <b>Username:</b> ${escapeTelegramHtml(targetRecord.telegramUsername)}`,
      `🎯 <b>Target Type:</b> ${escapeTelegramHtml(targetRecord.targetType)}`,
      `🔗 <b>${targetLabel}:</b> ${escapeTelegramHtml(targetRecord.targetValue)}`,
      `📝 <b>Reason:</b> ${escapeTelegramHtml(targetRecord.reason)}`,
    ];

    if (targetRecord.additionalDetails) {
      doneLines.push(`📎 <b>Additional Details:</b> ${escapeTelegramHtml(targetRecord.additionalDetails)}`);
    }
    if (targetRecord.priceQuote) {
      doneLines.push(`💰 <b>Amount:</b> ${escapeTelegramHtml(targetRecord.priceQuote)}`);
    }

    doneLines.push(
      '',
      `Your request appeal has been successfully received. Our Team Tornado will review &amp; start processing your <b>${typeLabel} (${escapeTelegramHtml(targetRecord.targetType)})</b> case right away.`,
      '',
      '🙏 <b>Thank you!</b>'
    );

    const userSendRes = await sendTelegramMessage(supportToken, targetRecord.userChatId, doneLines.join('\n'));
    if (!userSendRes.ok) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Failed to send payment confirmation to user: ${escapeTelegramHtml(userSendRes.error || 'Unknown error')}`
      );
      return;
    }

    const nextStatus: RequestStatus =
      targetRecord.status === 'Pending' ||
      targetRecord.status === 'Waiting for Admin Price' ||
      targetRecord.status === 'Price Sent'
        ? 'Confirmed'
        : targetRecord.status;

    const confirmedRecord: SupportRequestRecord = {
      ...targetRecord,
      status: nextStatus,
      paymentConfirmedAt: targetRecord.paymentConfirmedAt || new Date().toISOString(),
      conversation: appendConversationEntry(
        targetRecord,
        'admin',
        'Payment confirmed via /Done command.',
        'admin_payment_done'
      ),
    };

    await upsertSupabaseRequest(confirmedRecord);

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `✅ Payment confirmation delivered to user for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.\n⏳ Order is now <b>Processing</b>.`
    );
    await sendEdgeWebPushForRequest(confirmedRecord, 'payment_done');
    return;
  }

  // /Review
  const telegramReviewMatch = text.match(
    /^\/(?:review|telegraminreviews?)(?:@\w+)?(?=$|\s|#|(?:REMOVAL|RECOVERY|TT)-)([\s\S]*)$/i
  );
  if (telegramReviewMatch) {
    if (!isAuthorizedAdmin) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⛔ Unauthorized: Only authorized Admins can update order review status.'
      );
      return;
    }

    const rawArgs = (telegramReviewMatch[1] || '').trim();
    const normalizedDirect = rawArgs.toUpperCase().replace(/^#/, '');
    let targetRequestId: string | null = null;
    if (rawArgs) {
      targetRequestId = isValidRequestId(normalizedDirect)
        ? normalizedDirect
        : extractRequestIdFromText(rawArgs);
      if (!targetRequestId || !isValidRequestId(targetRequestId)) {
        await sendTelegramMessage(
          replyBotToken,
          chatId,
          '⚠️ Invalid Request ID format. Example:\n<code>/Review</code> or <code>/Review #REMOVAL-2753C0FA1D90</code>'
        );
        return;
      }
    } else {
      targetRequestId =
        extractRequestIdFromText(msg.reply_to_message?.text || msg.reply_to_message?.caption) ||
        (await resolveDefaultStageRequestId('in_review'));
    }

    if (!targetRequestId) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⚠️ No active order in Processing found. Run:\n<code>/Review #REMOVAL-2753C0FA1D90</code>'
      );
      return;
    }

    const targetRecord = await readSupabaseRequestById(targetRequestId);
    if (!targetRecord) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Request ID <code>#${escapeTelegramHtml(targetRequestId)}</code> was not found.`
      );
      return;
    }
    if (isCancelledOrderStatus(targetRecord.status)) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Request <code>#${escapeTelegramHtml(targetRecord.requestId)}</code> is already <b>${escapeTelegramHtml(targetRecord.status)}</b>.`
      );
      return;
    }
    if (!targetRecord.paymentConfirmedAt && targetRecord.status !== 'In Review') {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Request <code>#${escapeTelegramHtml(targetRecord.requestId)}</code> is still <b>Pending..</b>.\n\nPlease run <code>/Done #${escapeTelegramHtml(targetRecord.requestId)}</code> first before running <code>/Review</code>.`
      );
      return;
    }
    if (!targetRecord.userChatId || !supportToken) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ User has not started @HelpLine24x7bot yet for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.`
      );
      return;
    }

    const typeLabel = formatTypeLabel(targetRecord.requestType);
    const targetLabel = getUserTargetLabel(targetRecord);
    const reviewLines = [
      '<b>Moderation Team Review 🟢</b>',
      '',
      `🆔 <b>Request ID:</b> <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>`,
      `📂 <b>Request Type:</b> ${typeLabel} Request`,
      `🎯 <b>Target Type:</b> ${escapeTelegramHtml(targetRecord.targetType)}`,
      `🔗 <b>${targetLabel}:</b> ${escapeTelegramHtml(targetRecord.targetValue)}`,
      '📌 <b>Order Status:</b> Moderation Team Review 🟢',
      '',
      'Your request is now under <b>Moderation Team Review 🟢</b>. We will notify you here as soon as your order completes!',
    ].join('\n');

    const userSendRes = await sendTelegramMessage(supportToken, targetRecord.userChatId, reviewLines);
    if (!userSendRes.ok) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Failed to notify user for review: ${escapeTelegramHtml(userSendRes.error || 'Unknown error')}`
      );
      return;
    }

    await upsertSupabaseRequest({
      ...targetRecord,
      status: 'In Review',
      conversation: appendConversationEntry(
        targetRecord,
        'admin',
        'Order moved to Moderation Team Review 🟢 (/Review).',
        'admin_telegram_in_review'
      ),
    });

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `<b>Moderation Team Review 🟢</b> sent to user for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.`
    );
    return;
  }

  // /Complete
  const dealCompleteMatch = text.match(
    /^\/(?:complete|dea(?:l)?successfully(?:l)?complete)(?:@\w+)?(?=$|\s|#|(?:REMOVAL|RECOVERY|TT)-)([\s\S]*)$/i
  );
  if (dealCompleteMatch) {
    if (!isAuthorizedAdmin) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⛔ Unauthorized: Only authorized Admins can complete orders.'
      );
      return;
    }

    const rawArgs = (dealCompleteMatch[1] || '').trim();
    const normalizedDirect = rawArgs.toUpperCase().replace(/^#/, '');
    let targetRequestId: string | null = null;
    if (rawArgs) {
      targetRequestId = isValidRequestId(normalizedDirect)
        ? normalizedDirect
        : extractRequestIdFromText(rawArgs);
      if (!targetRequestId || !isValidRequestId(targetRequestId)) {
        await sendTelegramMessage(
          replyBotToken,
          chatId,
          '⚠️ Invalid Request ID format. Example:\n<code>/Complete</code> or <code>/Complete #REMOVAL-2753C0FA1D90</code>'
        );
        return;
      }
    } else {
      targetRequestId =
        extractRequestIdFromText(msg.reply_to_message?.text || msg.reply_to_message?.caption) ||
        (await resolveDefaultStageRequestId('complete'));
    }

    if (!targetRequestId) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⚠️ No active order in Processing / Moderation Team Review 🟢 found. Run:\n<code>/Complete #REMOVAL-2753C0FA1D90</code>'
      );
      return;
    }

    const targetRecord = await readSupabaseRequestById(targetRequestId);
    if (!targetRecord) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Request ID <code>#${escapeTelegramHtml(targetRequestId)}</code> was not found.`
      );
      return;
    }
    if (isCancelledOrderStatus(targetRecord.status)) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Request <code>#${escapeTelegramHtml(targetRecord.requestId)}</code> is already <b>${escapeTelegramHtml(targetRecord.status)}</b>.`
      );
      return;
    }
    if (
      !targetRecord.paymentConfirmedAt &&
      targetRecord.status !== 'In Review' &&
      targetRecord.status !== 'Resolved'
    ) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Request <code>#${escapeTelegramHtml(targetRecord.requestId)}</code> is still <b>Pending..</b>.\n\nPlease run <code>/Done #${escapeTelegramHtml(targetRecord.requestId)}</code> first before running <code>/Complete</code>.`
      );
      return;
    }
    if (!targetRecord.userChatId || !supportToken) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ User has not started @HelpLine24x7bot yet for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.`
      );
      return;
    }

    const typeLabel = formatTypeLabel(targetRecord.requestType);
    const targetLabel = getUserTargetLabel(targetRecord);
    const completeLines = [
      '<b>Successfully Complete ✅</b>',
      '',
      `🆔 <b>Request ID:</b> <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>`,
      `📂 <b>Request Type:</b> ${typeLabel} Request`,
      `🎯 <b>Target Type:</b> ${escapeTelegramHtml(targetRecord.targetType)}`,
      `🔗 <b>${targetLabel}:</b> ${escapeTelegramHtml(targetRecord.targetValue)}`,
      '📌 <b>Order Status:</b> Successfully Complete ✅',
      '',
      '🎉 Your order is now complete! Thank you for choosing Team Tornado.',
    ].join('\n');

    const userSendRes = await sendTelegramMessage(supportToken, targetRecord.userChatId, completeLines);
    if (!userSendRes.ok) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Failed to notify user for order completion: ${escapeTelegramHtml(userSendRes.error || 'Unknown error')}`
      );
      return;
    }

    const completedRecord: SupportRequestRecord = {
      ...targetRecord,
      status: 'Resolved',
      conversation: appendConversationEntry(
        targetRecord,
        'admin',
        'Order completed via /Complete command (Successfully Complete ✅).',
        'admin_deal_complete'
      ),
    };

    await upsertSupabaseRequest(completedRecord);

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `<b>Successfully Complete ✅</b> sent to user for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.\n🎉 Order Complete!`
    );
    await sendEdgeWebPushForRequest(completedRecord, 'order_complete');
    return;
  }

  // /broadcast -all
  const parsedBroadcast = parseAdminBroadcastCommand(text);
  if (parsedBroadcast.matched) {
    if (!isAuthorizedAdmin) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⛔ Unauthorized: Only authorized Admins can send broadcast messages.'
      );
      return;
    }

    const replyBody = sanitizeText(msg.reply_to_message?.text || msg.reply_to_message?.caption || '', 3500);
    const finalBroadcastBody = parsedBroadcast.body || replyBody;

    if (!parsedBroadcast.hasAllFlag || !finalBroadcastBody) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        [
          '📢 <b>Broadcast Usage (Admin Only):</b>',
          '',
          '<code>/broadcast all\nMessage Hello Dear</code>',
          '<code>/broadcast -all\nMessage Hello Dear</code>',
          '',
          'Or single line:',
          '<code>/broadcast all Hello Dear</code>',
        ].join('\n')
      );
      return;
    }

    await runAdminBroadcastToAllUsers({
      replyBotToken,
      adminReplyChatId: chatId,
      supportToken,
      body: finalBroadcastBody,
    });
    return;
  }

  // /alluser
  if (/^\/allusers?(?:@\w+)?(?=$|\s)/i.test(text)) {
    if (!isAuthorizedAdmin) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⛔ Unauthorized: Only authorized Admins can view all bot users.'
      );
      return;
    }
    const userChatIds = await getAllBroadcastUserChatIds();
    await sendTelegramMessage(replyBotToken, chatId, `👥 <b>All Bot Users (${userChatIds.length})</b>`);
    return;
  }

  // /admin (Owner-Admin only)
  if (/^\/admin(?:@\w+)?(?=$|\s)/i.test(text)) {
    if (!isOwnerAdmin) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⛔ Unauthorized: Only the Primary Owner Admin can add Bot Admins.'
      );
      return;
    }

    const rawId = text.replace(/^\/admin(?:@\w+)?/i, '').trim().replace(/^#/, '');
    if (!rawId) {
      const currentAdmins = await getExtraBotAdminChatIds();
      const listLines =
        currentAdmins.length > 0
          ? currentAdmins.map((id, i) => `${i + 1}. <code>${escapeTelegramHtml(id)}</code>`).join('\n')
          : 'None added yet.';
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        [
          '🛡️ <b>Bot Admin Management</b>',
          '',
          'Add Bot Admin: <code>/admin 8819047150</code>',
          'Remove Bot Admin: <code>/readmin 8819047150</code>',
          '',
          `<b>Current Extra Bot Admins (${currentAdmins.length}):</b>`,
          listLines,
        ].join('\n')
      );
      return;
    }

    if (!/^\d{5,20}$/.test(rawId)) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⚠️ Invalid Telegram User ID. Example:\n<code>/admin 8819047150</code>'
      );
      return;
    }

    const primaryId = getAdminChatId();
    if (primaryId && rawId === primaryId) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `ℹ️ <code>${escapeTelegramHtml(rawId)}</code> is already the Primary Owner Admin.`
      );
      return;
    }

    const existing = await readBotAdminsStore();
    if (existing.some((a) => a.chatId === rawId)) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `ℹ️ <code>${escapeTelegramHtml(rawId)}</code> is already a Bot Admin.`
      );
      return;
    }

    await addBotAdminEntry({
      chatId: rawId,
      addedBy: chatId,
      addedAt: new Date().toISOString(),
    });

    let notifiedViaAdminBot = false;
    if (adminToken) {
      const notifyRes = await sendTelegramMessage(
        adminToken,
        rawId,
        '🛡️ <b>You have been granted Bot Admin access!</b>\n\nYou will now receive request notifications and can use Bot Admin commands (<code>/Reply</code>, <code>/payqr</code>, <code>/Done</code>, <code>/broadcast -all</code>, <code>/alluser</code>).\n\n<i>Note: This is Bot Admin access only (no Website Admin access).</i>'
      );
      notifiedViaAdminBot = notifyRes.ok;
    }
    if (!notifiedViaAdminBot && supportToken) {
      const adminBotUsername = adminToken ? await fetchTelegramBotUsername(adminToken) : null;
      const botHint = adminBotUsername || '@TakerTeamTornadoBot';
      await sendTelegramMessage(
        supportToken,
        rawId,
        `🛡️ <b>You have been granted Bot Admin access!</b>\n\nPlease open ${escapeTelegramHtml(botHint)} and send <code>/start</code> to receive requests and use Bot Admin commands.`
      );
    }

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `✅ <b>New Bot Admin Added:</b> <code>${escapeTelegramHtml(rawId)}</code>\n\n<i>Bot Admin only — no Website Admin access granted.</i>${
        notifiedViaAdminBot
          ? ''
          : '\n\n💡 Ask them to open @TakerTeamTornadoBot and tap /start if they have not started it yet.'
      }`
    );
    return;
  }

  // /readmin (Owner-Admin only)
  if (/^\/readmin(?:@\w+)?(?=$|\s)/i.test(text)) {
    if (!isOwnerAdmin) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⛔ Unauthorized: Only the Primary Owner Admin can remove Bot Admins.'
      );
      return;
    }

    const rawId = text.replace(/^\/readmin(?:@\w+)?/i, '').trim().replace(/^#/, '');
    if (!/^\d{5,20}$/.test(rawId)) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⚠️ Please provide a valid Telegram User ID. Example:\n<code>/readmin 8819047150</code>'
      );
      return;
    }

    const primaryId = getAdminChatId();
    if (primaryId && rawId === primaryId) {
      await sendTelegramMessage(replyBotToken, chatId, '⚠️ Primary Owner Admin cannot be removed.');
      return;
    }

    const existing = await readBotAdminsStore();
    if (!existing.some((a) => a.chatId === rawId)) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ User ID <code>${escapeTelegramHtml(rawId)}</code> is not currently a Bot Admin.`
      );
      return;
    }

    await removeBotAdminEntry(rawId);
    if (adminToken) {
      await sendTelegramMessage(
        adminToken,
        rawId,
        'ℹ️ Your Bot Admin access has been removed by the Owner Admin.'
      ).catch(() => {});
    }

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `✅ <b>Bot Admin Removed:</b> <code>${escapeTelegramHtml(rawId)}</code>`
    );
    return;
  }

  // /price
  if (/^\/price(?:\b|@)/i.test(text)) {
    if (!isAuthorizedAdmin) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⛔ Unauthorized: Only authorized Admins can send price quotations.'
      );
      return;
    }

    const args = text.replace(/^\/price(?:@\w+)?/i, '').trim();
    const firstSpace = args.search(/\s+/);
    if (firstSpace === -1) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        'Usage: <code>/price REQUEST_ID $50 | Optional message to user</code>\nOr use:\n<code>/ReplyREQUEST_ID\nPrice : 50$</code>'
      );
      return;
    }

    const reqId = args.slice(0, firstSpace).trim();
    const rest = args.slice(firstSpace).trim();
    const pipeIdx = rest.indexOf('|');
    const price = pipeIdx === -1 ? rest : rest.slice(0, pipeIdx).trim();
    const customMsg = pipeIdx === -1 ? '' : rest.slice(pipeIdx + 1).trim();

    const priceRes = await sendAdminPriceToUser(reqId, price, customMsg);
    if (!priceRes.ok) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ ${escapeTelegramHtml(priceRes.error || 'Failed to send price.')}`
      );
      return;
    }

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `✅ Price quotation (<b>${escapeTelegramHtml(price)}</b>) sent to user for <code>#${escapeTelegramHtml(priceRes.request!.requestId)}</code>.`
    );
    return;
  }

  // /Reply
  const parsedReply = parseAdminReplyCommand(text);
  if (parsedReply.matched) {
    if (!isAuthorizedAdmin) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⛔ Unauthorized: Only authorized Admins can send support replies.'
      );
      return;
    }

    if (parsedReply.invalidIdAttempt) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⚠️ Invalid Request ID format. Example:\n<code>/ReplyREMOVAL-2753C0FA1D90\nPrice : 50$</code>'
      );
      return;
    }

    if (!parsedReply.body) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        [
          '💡 <b>Admin Reply Usage:</b>',
          '',
          '1️⃣ Send Price Quotation:',
          '<code>/ReplyREMOVAL-2753C0FA1D90\nPrice : 50$</code>',
          '',
          '2️⃣ Send Custom Message:',
          '<code>/Reply Your custom message</code>',
        ].join('\n')
      );
      return;
    }

    let targetRequestId = parsedReply.explicitRequestId;
    if (!targetRequestId) {
      targetRequestId =
        extractRequestIdFromText(msg.reply_to_message?.text || msg.reply_to_message?.caption) ||
        (await resolveDefaultAdminReplyRequestId());
    }

    if (!targetRequestId) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⚠️ No active user chat found to reply to. Please wait for the user to click <b>CHAT WITH SUPPORT</b> and start @HelpLine24x7bot, or include a Request ID:\n<code>/ReplyREMOVAL-2753C0FA1D90\nPrice : 50$</code>'
      );
      return;
    }

    const parsedPrice = parsePriceFromReplyBody(parsedReply.body);
    if (parsedPrice.hasPrice) {
      const priceRes = await sendAdminPriceToUser(
        targetRequestId,
        parsedPrice.price,
        parsedPrice.message
      );
      if (!priceRes.ok) {
        await sendTelegramMessage(
          replyBotToken,
          chatId,
          `⚠️ ${escapeTelegramHtml(priceRes.error || 'Failed to send price quotation.')}`
        );
        return;
      }

      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `✅ Price quotation (<b>${escapeTelegramHtml(parsedPrice.price)}</b>) delivered to user for <code>#${escapeTelegramHtml(priceRes.request!.requestId)}</code>.`
      );
      return;
    }

    const replyRes = await sendAdminCustomReplyToUser(targetRequestId, parsedReply.body);
    if (!replyRes.ok) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ ${escapeTelegramHtml(replyRes.error || 'Failed to deliver reply.')}`
      );
      return;
    }

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `✅ Reply delivered to user for <code>#${escapeTelegramHtml(replyRes.request!.requestId)}</code>.`
    );
    return;
  }

  // Regular user message on support bot: Direct Request ID lookup OR forward to Admin
  if (sourceBot === 'support' && !isAuthorizedAdmin) {
    const cleanMsg = sanitizeText(text, 1500);
    if (!cleanMsg) return;

    const directNormalized = cleanMsg.replace(/^#/, '').trim().toUpperCase();
    const extractedFromMsg = extractRequestIdFromText(cleanMsg);
    const wordCount = cleanMsg.split(/\s+/).filter(Boolean).length;
    if (isValidRequestId(directNormalized) || (extractedFromMsg && wordCount <= 5)) {
      const lookupId = isValidRequestId(directNormalized) ? directNormalized : extractedFromMsg!;
      await handleTelegramMyOrderCommand(replyBotToken, msg, lookupId, false);
      return;
    }

    const tgFullName = getTelegramUserFullName(msg.from);
    const tgHandle = msg.from?.username ? `@${sanitizeText(msg.from.username, 64)}` : undefined;
    const records = await readSupabaseRequests();
    const current =
      records.find(
        (r) =>
          r.userChatId === chatId &&
          r.status !== 'Cancelled' &&
          r.status !== 'Declined' &&
          r.status !== 'Resolved'
      ) || records.find((r) => r.userChatId === chatId);

    if (!current) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        'Please start the bot from your website receipt link (<b>CHAT WITH SUPPORT</b>) so we can link your message to a Request ID.'
      );
      return;
    }

    const updated: SupportRequestRecord = {
      ...current,
      userTelegramId: msg.from?.id ?? current.userTelegramId,
      userTelegramFirstName: msg.from?.first_name
        ? sanitizeText(msg.from.first_name, 80)
        : current.userTelegramFirstName,
      userTelegramFullName: tgFullName || current.userTelegramFullName,
      userTelegramHandle: tgHandle || current.userTelegramHandle,
      conversation: appendConversationEntry(current, 'user', cleanMsg, 'user_message'),
    };
    await upsertSupabaseRequest(updated);

    const displayFullName =
      updated.userTelegramFullName || updated.userTelegramFirstName || updated.fullName;
    const displayUsername =
      updated.userTelegramHandle || (updated.userTelegramId ? 'Not set' : updated.telegramUsername);

    await Promise.all([
      sendTemporaryTelegramMessage(replyBotToken, chatId, 'Your message received ✅', 1500),
      sendTelegramAdminText(
        [
          `💬 <b>USER MESSAGE</b>`,
          `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(updated.requestId)}</code>`,
          `👤 <b>Full Name:</b> ${escapeTelegramHtml(displayFullName)}`,
          `🆔 <b>Username:</b> ${escapeTelegramHtml(displayUsername)}`,
          `💬 <b>Chat ID:</b> <code>${escapeTelegramHtml(chatId)}</code>`,
          '',
          `💬 <b>User Message:</b>`,
          escapeTelegramHtml(cleanMsg),
          '',
          `Reply with custom message: <code>/Reply${escapeTelegramHtml(updated.requestId)} Your message</code>`,
          `Or send price: <code>/Reply${escapeTelegramHtml(updated.requestId)}\nPrice : 50$</code>`,
        ].join('\n')
      ),
    ]);
  }
}

// Webhook Auto-Registration Helper
async function ensureEdgeTelegramWebhooks(
  request: Request,
  forceRefresh = false
): Promise<{ok: boolean; supportUrl?: string; adminUrl?: string; error?: string}> {
  const supportToken = getSupportBotToken();
  const adminToken = getAdminBotToken();
  const baseUrl = resolvePublicFunctionBaseUrl(request);

  if (!baseUrl || (!supportToken && !adminToken)) {
    return {ok: false, error: 'Missing function public URL or bot tokens.'};
  }

  const now = Date.now();
  if (!forceRefresh && webhooksEnsuredAt > 0 && now - webhooksEnsuredAt < 5 * 60 * 1000) {
    return {
      ok: true,
      supportUrl: `${baseUrl}/api/telegram/webhook/support`,
      adminUrl: `${baseUrl}/api/telegram/webhook/admin`,
    };
  }

  if (webhooksInFlight && !forceRefresh) {
    return webhooksInFlight;
  }

  const run = async (): Promise<{ok: boolean; supportUrl?: string; adminUrl?: string; error?: string}> => {
    const supportTarget = `${baseUrl}/api/telegram/webhook/support`;
    const adminTarget = `${baseUrl}/api/telegram/webhook/admin`;

    const savedState = !forceRefresh
      ? await readAppConfigValue<{supportUrl?: string; adminUrl?: string; v?: number}>('edge_webhook_v2')
      : null;

    const registerRole = async (role: BotRole, token: string, targetUrl: string): Promise<string | null> => {
      const allowedUpdates =
        role === 'support' ? ['message', 'callback_query', 'my_chat_member'] : ['message'];
      const infoRes = await callTelegramApi<TelegramWebhookInfo>(token, 'getWebhookInfo', {}, 6000);
      const savedMatches =
        savedState?.v === 2 &&
        (role === 'support' ? savedState.supportUrl === targetUrl : savedState.adminUrl === targetUrl);
      const missingCallbackUpdate =
        role === 'support' &&
        Array.isArray(infoRes.result?.allowed_updates) &&
        !infoRes.result!.allowed_updates!.includes('callback_query');

      const needsSet =
        forceRefresh ||
        !savedMatches ||
        !infoRes.ok ||
        infoRes.result?.url !== targetUrl ||
        Boolean(infoRes.result?.last_error_message) ||
        missingCallbackUpdate;

      if (!needsSet) return null;

      const secretToken = await deriveWebhookSecret(token);
      const setRes = await callTelegramApi(
        token,
        'setWebhook',
        {
          url: targetUrl,
          allowed_updates: allowedUpdates,
          secret_token: secretToken,
          drop_pending_updates: false,
          max_connections: 40,
        },
        8000
      );
      return setRes.ok ? null : setRes.description || `Failed to register ${role} webhook.`;
    };

    const errors: string[] = [];
    if (supportToken) {
      const err = await registerRole('support', supportToken, supportTarget);
      if (err) errors.push(err);
    }
    if (adminToken && adminToken !== supportToken) {
      const err = await registerRole('admin', adminToken, adminTarget);
      if (err) errors.push(err);
    }

    if (errors.length === 0) {
      webhooksEnsuredAt = Date.now();
      await writeAppConfigValue('edge_webhook_v2', {
        v: 2,
        supportUrl: supportTarget,
        adminUrl: adminToken && adminToken !== supportToken ? adminTarget : supportTarget,
        updatedAt: new Date().toISOString(),
      });
      return {ok: true, supportUrl: supportTarget, adminUrl: adminTarget};
    }
    return {ok: false, error: errors.join('; ')};
  };

  webhooksInFlight = run().finally(() => {
    webhooksInFlight = null;
  });

  return webhooksInFlight;
}

Deno.serve(async (request: Request): Promise<Response> => {
  const origin = request.headers.get('origin');
  if (request.method === 'OPTIONS') {
    return new Response(null, {status: 204, headers: corsHeaders(origin)});
  }

  const url = new URL(request.url);
  const pathname = normalizeRoutePath(url.pathname);
  const adminToken = getAdminBotToken();
  const supportToken = getSupportBotToken();
  const adminChatId = getAdminChatId();

  // Telegram Webhook Endpoints
  if (
    (pathname === '/api/telegram/webhook' ||
      pathname === '/api/telegram/webhook/support' ||
      pathname === '/api/telegram/webhook/admin') &&
    request.method === 'POST'
  ) {
    const sourceBot: BotRole = pathname.endsWith('/admin') ? 'admin' : 'support';
    const roleToken = getTokenForRole(sourceBot);
    if (!roleToken) {
      return jsonResponse({ok: false, message: 'Bot token not configured.'}, 503, origin);
    }

    const expectedSecret = await deriveWebhookSecret(roleToken);
    const providedSecret = (request.headers.get('x-telegram-bot-api-secret-token') || '').trim();
    if (!providedSecret || !timingSafeEqualStrings(providedSecret, expectedSecret)) {
      return jsonResponse({ok: false, message: 'Invalid webhook secret.'}, 401, origin);
    }

    const update = (await request.json().catch(() => null)) as TelegramUpdate | null;
    if (!update || typeof update !== 'object') {
      return jsonResponse({ok: false, message: 'Invalid update payload.'}, 400, origin);
    }

    try {
      await processTelegramUpdate(update, sourceBot);
    } catch (err) {
      console.error(`Telegram ${sourceBot} webhook processing error:`, err);
    }
    return jsonResponse({ok: true}, 200, origin);
  }

  if (pathname === '/api/health' && request.method === 'GET') {
    const checkRes = await supabaseFetch(
      'support_requests',
      new URLSearchParams({select: 'request_id', limit: '1'}),
      {method: 'GET'}
    );
    return jsonResponse(
      {
        ok: true,
        runtime: 'supabase-edge-function',
        database: {
          provider: 'supabase',
          connected: Boolean(getSupabaseConfig()),
          tablesReady: Boolean(checkRes && checkRes.ok),
          statusCode: checkRes ? checkRes.status : null,
        },
        bots: {
          support: {online: Boolean(supportToken), mode: 'webhook', username: `@${SUPPORT_BOT_USERNAME}`},
          admin: {online: Boolean(adminToken), mode: adminToken === supportToken ? 'shared' : 'webhook', username: null},
        },
      },
      200,
      origin
    );
  }

  if (pathname === '/api/push/vapid-public-key' && request.method === 'GET') {
    try {
      const keys = await ensureEdgeVapidKeys();
      return jsonResponse({ok: true, publicKey: keys.publicKey}, 200, origin);
    } catch {
      return jsonResponse({ok: false, message: 'Failed to initialize Web Push keys.'}, 500, origin);
    }
  }

  if (pathname === '/api/push/subscribe' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return jsonResponse({ok: false, message: 'Invalid subscription payload.'}, 400, origin);
    }

    const requestId = sanitizeText(body.requestId, 40).toUpperCase().replace(/^#/, '');
    if (!isValidRequestId(requestId)) {
      return jsonResponse({ok: false, message: 'Invalid Request ID.'}, 400, origin);
    }

    const rawSub = body.subscription as Record<string, unknown> | undefined;
    const rawKeys = rawSub?.keys as Record<string, unknown> | undefined;
    const endpoint = typeof rawSub?.endpoint === 'string' ? rawSub.endpoint.trim() : '';
    const p256dh = typeof rawKeys?.p256dh === 'string' ? rawKeys.p256dh.trim() : '';
    const auth = typeof rawKeys?.auth === 'string' ? rawKeys.auth.trim() : '';

    if (!isSafePushEndpoint(endpoint) || !p256dh || !auth) {
      return jsonResponse({ok: false, message: 'Invalid Web Push subscription object.'}, 400, origin);
    }

    const rawSiteUrl =
      (typeof body.siteUrl === 'string' && body.siteUrl.trim()) ||
      (typeof origin === 'string' && origin.trim()) ||
      DEFAULT_PUBLIC_SITE_URL;
    let safeSiteUrl = DEFAULT_PUBLIC_SITE_URL;
    try {
      const parsedUrl = new URL(rawSiteUrl);
      if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') {
        safeSiteUrl = parsedUrl.origin;
      }
    } catch {
      safeSiteUrl = DEFAULT_PUBLIC_SITE_URL;
    }

    const saved = await saveEdgePushSubscription({
      id: randomHex(6),
      requestId,
      siteUrl: safeSiteUrl,
      subscription: {
        endpoint,
        expirationTime:
          typeof rawSub?.expirationTime === 'number' || rawSub?.expirationTime === null
            ? rawSub.expirationTime
            : undefined,
        keys: {p256dh, auth},
      },
      createdAt: new Date().toISOString(),
    });

    if (!saved) {
      return jsonResponse({ok: false, message: 'Failed to store push subscription.'}, 500, origin);
    }
    return jsonResponse({ok: true}, 200, origin);
  }

  if (pathname === '/api/requests/confirmed-status' && request.method === 'GET') {
    const rawIds = url.searchParams.get('ids') || '';
    const requestedIds = rawIds
      .split(',')
      .map((s) => sanitizeText(s, 40).toUpperCase().replace(/^#/, ''))
      .filter((id) => isValidRequestId(id))
      .slice(0, 20);
    if (requestedIds.length === 0) {
      return jsonResponse({ok: true, confirmedIds: []}, 200, origin);
    }
    const wantedSet = new Set(requestedIds);
    const records = await readSupabaseRequests();
    const confirmedIds = records
      .filter(
        (rec) =>
          wantedSet.has(rec.requestId) &&
          (Boolean(rec.paymentConfirmedAt) ||
            Boolean(rec.conversation?.some((entry) => entry.action === 'admin_payment_done')))
      )
      .map((rec) => rec.requestId);
    return jsonResponse({ok: true, confirmedIds}, 200, origin);
  }

  if (pathname === '/api/requests/support-link' && request.method === 'GET') {
    const requestTypeRaw = url.searchParams.get('requestType') || '';
    const requestId = sanitizeText(url.searchParams.get('requestId') || '', 40).toUpperCase();
    if (requestTypeRaw !== 'removal' && requestTypeRaw !== 'recovery') {
      return jsonResponse({ok: false, message: 'Invalid request type.'}, 400, origin);
    }
    if (!isValidRequestId(requestId, requestTypeRaw)) {
      return jsonResponse({ok: false, message: 'Invalid Request ID format for this request type.'}, 400, origin);
    }
    await ensureEdgeTelegramWebhooks(request, false);
    return jsonResponse(
      {
        ok: true,
        requestId,
        requestType: requestTypeRaw,
        supportChatUrl: buildSupportDeepLink(requestTypeRaw, requestId),
      },
      200,
      origin
    );
  }

  if (pathname === '/api/requests' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return jsonResponse({ok: false, message: 'Invalid JSON request body.'}, 400, origin);
    }
    if (typeof body.companyWebsite === 'string' && body.companyWebsite.trim().length > 0) {
      return jsonResponse({ok: false, message: 'Spam protection triggered.'}, 400, origin);
    }

    const requestTypeRaw = body.requestType;
    if (requestTypeRaw !== 'removal' && requestTypeRaw !== 'recovery') {
      return jsonResponse({ok: false, message: 'Invalid request type.'}, 400, origin);
    }
    const requestType: RequestCategory = requestTypeRaw;

    const fullName = sanitizeText(body.fullName, 100);
    if (fullName.length < 2) {
      return jsonResponse({ok: false, message: 'Please enter your full name (at least 2 characters).'}, 400, origin);
    }

    const usernameCheck = normalizeTelegramUsername(sanitizeText(body.telegramUsername, 64));
    if (!usernameCheck.valid) {
      return jsonResponse({ok: false, message: 'Please enter a valid Telegram username (e.g. @username).'}, 400, origin);
    }

    const targetTypeRaw = body.targetType;
    if (typeof targetTypeRaw !== 'string' || !TARGET_TYPE_OPTIONS.includes(targetTypeRaw as TargetType)) {
      return jsonResponse({ok: false, message: 'Please select a valid Target Type.'}, 400, origin);
    }
    const targetType = targetTypeRaw as TargetType;
    if (requestType === 'recovery' && targetType === 'Bot Username') {
      return jsonResponse({ok: false, message: 'Bot Username is not available for Recovery requests.'}, 400, origin);
    }

    const rawTargetValue = sanitizeText(body.targetValue, 200);
    const targetCheck = validateTargetValue(targetType, rawTargetValue);
    if (!targetCheck.valid) {
      return jsonResponse({ok: false, message: targetCheck.error || 'Invalid target value.'}, 400, origin);
    }

    const banReason = sanitizeText(body.banReason, 120);
    const bannedMessage = sanitizeText(body.bannedMessage, 1200);
    let reason = sanitizeText(body.reason, 1400);

    if (requestType === 'recovery' && (banReason || bannedMessage)) {
      const requiresBanReason = targetType !== 'Account Username';
      if (requiresBanReason && !banReason) {
        return jsonResponse({ok: false, message: 'Please select a Ban Reason.'}, 400, origin);
      }
      if (bannedMessage.length < 5) {
        return jsonResponse({ok: false, message: 'Please enter the required details (at least 5 characters).'}, 400, origin);
      }
      reason = (requiresBanReason && banReason ? `${banReason} — ${bannedMessage}` : bannedMessage).slice(0, 1400);
    } else if (reason.length < 10) {
      return jsonResponse({ok: false, message: 'Please provide a clear reason for your request (at least 10 characters).'}, 400, origin);
    }

    let screenshotBytes: Uint8Array | null = null;
    let screenshotMime = 'image/jpeg';
    let screenshotFileName = 'ban-screenshot.jpg';
    if (typeof body.screenshotDataUrl === 'string' && body.screenshotDataUrl.trim()) {
      const match = body.screenshotDataUrl.trim().match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
      if (!match) {
        return jsonResponse({ok: false, message: 'Invalid screenshot format.'}, 400, origin);
      }
      const decoded = decodeBase64ToBytes(match[2]);
      if (decoded.byteLength === 0 || decoded.byteLength > 3 * 1024 * 1024) {
        return jsonResponse({ok: false, message: 'Screenshot image must be under 3 MB.'}, 400, origin);
      }
      screenshotBytes = decoded;
      screenshotMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
      screenshotFileName = sanitizeText(body.screenshotFileName, 80).replace(/[^a-zA-Z0-9._-]/g, '_') || 'screenshot.jpg';
    }

    const additionalDetails = sanitizeText(body.additionalDetails, 2000);
    if (
      containsSensitiveCredentials(reason) ||
      containsSensitiveCredentials(banReason) ||
      containsSensitiveCredentials(bannedMessage) ||
      containsSensitiveCredentials(additionalDetails) ||
      containsSensitiveCredentials(rawTargetValue)
    ) {
      return jsonResponse({ok: false, message: 'Security alert: Do not include Telegram passwords, OTPs, or 2FA codes.'}, 400, origin);
    }

    if (!adminToken || !adminChatId) {
      return jsonResponse(
        {ok: false, message: 'Supabase Edge Function is missing TELEGRAM_BOT_TOKEN or TELEGRAM_ADMIN_CHAT_ID secrets.'},
        503,
        origin
      );
    }

    const now = Date.now();
    for (const [k, exp] of recentIdempotencyKeys.entries()) if (exp <= now) recentIdempotencyKeys.delete(k);
    for (const [k, exp] of recentFingerprints.entries()) if (exp <= now) recentFingerprints.delete(k);

    const idempotencyKey = sanitizeText(body.idempotencyKey, 80);
    if (idempotencyKey && recentIdempotencyKeys.has(idempotencyKey)) {
      return jsonResponse({ok: false, message: 'Duplicate submission prevented.'}, 409, origin);
    }

    const fingerprint = await sha256Hex(`${requestType}|${usernameCheck.normalized.toLowerCase()}|${targetCheck.normalized.toLowerCase()}|${reason.toLowerCase()}`);
    if (recentFingerprints.has(fingerprint)) {
      return jsonResponse({ok: false, message: 'A matching request was submitted recently.'}, 409, origin);
    }

    const requestId = generateRequestId(requestType);
    const supportChatUrl = buildSupportDeepLink(requestType, requestId);
    const submittedAt = new Date().toISOString();

    const record: SupportRequestRecord = {
      requestId,
      requestType,
      fullName,
      telegramUsername: usernameCheck.normalized,
      targetType,
      targetValue: targetCheck.normalized,
      reason,
      banReason: banReason || undefined,
      bannedMessage: bannedMessage || undefined,
      hasScreenshot: Boolean(screenshotBytes),
      additionalDetails: additionalDetails || undefined,
      status: 'Pending',
      submittedAt,
      telegramDelivered: false,
      supportChatUrl,
    };

    // Deliver to primary Admin + extra Bot Admins
    const tgResult = await sendTelegramAdminText(buildTelegramMessage(record));
    if (!tgResult.ok) {
      return jsonResponse({ok: false, message: tgResult.error || 'Failed to deliver request to Telegram Admin Chat.'}, 422, origin);
    }

    if (screenshotBytes) {
      const caption = [
        `📸 <b>Ban Screenshot</b> · <code>#${escapeTelegramHtml(record.requestId)}</code>`,
        record.banReason ? `🚫 <b>Ban Reason:</b> ${escapeTelegramHtml(record.banReason)}` : '',
        `🔗 <b>Target:</b> ${escapeTelegramHtml(record.targetValue)}`,
      ].filter(Boolean).join('\n');
      const extraAdmins = await getExtraBotAdminChatIds();
      await Promise.allSettled([
        sendTelegramPhoto(adminToken, adminChatId, screenshotBytes, screenshotMime, screenshotFileName, caption),
        ...extraAdmins.map((extraId) =>
          sendTelegramPhoto(adminToken, extraId, screenshotBytes, screenshotMime, screenshotFileName, caption)
        ),
      ]);
    }

    record.telegramDelivered = true;
    if (idempotencyKey) recentIdempotencyKeys.set(idempotencyKey, now + 30 * 60 * 1000);
    recentFingerprints.set(fingerprint, now + 5 * 60 * 1000);

    await Promise.all([
      upsertSupabaseRequest(record),
      ensureEdgeTelegramWebhooks(request, false),
    ]);

    return jsonResponse(
      {
        ok: true,
        requestId: record.requestId,
        requestType: record.requestType,
        supportChatUrl: record.supportChatUrl,
        submittedAt: record.submittedAt,
        message: `${requestType === 'removal' ? 'Removal' : 'Recovery'} request verified and delivered to Team Tornado.`,
      },
      201,
      origin
    );
  }

  // Admin auth status
  if (pathname === '/api/admin/status' && request.method === 'GET') {
    const envPass = getEnv('ADMIN_PASSCODE');
    if (envPass) {
      return jsonResponse({configured: true, requiresBootstrap: false}, 200, origin);
    }
    const stored = await readAppConfigValue<{hash?: string}>('edge_admin_auth');
    const configured = Boolean(stored?.hash);
    return jsonResponse({configured, requiresBootstrap: Boolean(getSupabaseConfig()) && !configured}, 200, origin);
  }

  if (pathname === '/api/admin/bootstrap' && request.method === 'POST') {
    if (getEnv('ADMIN_PASSCODE')) {
      return jsonResponse({ok: false, message: 'Admin passcode is managed via Supabase Secrets.'}, 403, origin);
    }
    const stored = await readAppConfigValue<{hash?: string}>('edge_admin_auth');
    if (stored?.hash) {
      return jsonResponse({ok: false, message: 'Admin passcode already set.'}, 409, origin);
    }
    const body = (await request.json().catch(() => null)) as {passcode?: unknown} | null;
    const passcode = typeof body?.passcode === 'string' ? body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 128) {
      return jsonResponse({ok: false, message: 'Choose an admin passcode between 8 and 128 characters.'}, 400, origin);
    }
    const derived = await hashPasscodePbkdf2(passcode);
    await writeAppConfigValue('edge_admin_auth', derived);
    return jsonResponse({ok: true, token: await createAdminToken()}, 201, origin);
  }

  if (pathname === '/api/admin/login' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as {passcode?: unknown} | null;
    const passcode = typeof body?.passcode === 'string' ? body.passcode.trim() : '';
    const envPass = getEnv('ADMIN_PASSCODE');
    if (envPass) {
      const valid = timingSafeEqualStrings(await sha256Hex(passcode), await sha256Hex(envPass));
      if (!valid) return jsonResponse({ok: false, message: 'Invalid admin passcode.'}, 401, origin);
      return jsonResponse({ok: true, token: await createAdminToken()}, 200, origin);
    }
    const stored = await readAppConfigValue<{salt?: string; hash?: string}>('edge_admin_auth');
    if (stored?.salt && stored?.hash) {
      const derived = await hashPasscodePbkdf2(passcode, stored.salt);
      if (timingSafeEqualStrings(derived.hash, stored.hash)) {
        return jsonResponse({ok: true, token: await createAdminToken()}, 200, origin);
      }
    }
    return jsonResponse({ok: false, message: 'Invalid admin passcode.'}, 401, origin);
  }

  if (pathname === '/api/admin/requests' && request.method === 'GET') {
    if (!(await requireAdmin(request))) {
      return jsonResponse({ok: false, message: 'Admin authentication required.'}, 401, origin);
    }
    const records = await readSupabaseRequests();
    const typeFilter = url.searchParams.get('type') || 'all';
    const statusFilter = url.searchParams.get('status') || 'all';
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const filtered = records.filter((item) => {
      if (typeFilter === 'removal' && item.requestType !== 'removal') return false;
      if (typeFilter === 'recovery' && item.requestType !== 'recovery') return false;
      if (statusFilter !== 'all' && REQUEST_STATUS_OPTIONS.includes(statusFilter as RequestStatus) && item.status !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.requestId} ${item.fullName} ${item.telegramUsername} ${item.targetValue}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    return jsonResponse({ok: true, requests: filtered}, 200, origin);
  }

  if (pathname === '/api/admin/telegram-reconnect' && request.method === 'POST') {
    if (!(await requireAdmin(request))) {
      return jsonResponse({ok: false, message: 'Admin authentication required.'}, 401, origin);
    }
    const hookRes = await ensureEdgeTelegramWebhooks(request, true);
    const [adminUsername, supportUsername] = await Promise.all([
      adminToken ? fetchTelegramBotUsername(adminToken) : Promise.resolve(null),
      supportToken ? fetchTelegramBotUsername(supportToken) : Promise.resolve(null),
    ]);
    return jsonResponse(
      {
        ok: hookRes.ok,
        error: hookRes.error,
        bots: {
          support: {online: hookRes.ok && Boolean(supportToken), mode: 'webhook', username: supportUsername || `@${SUPPORT_BOT_USERNAME}`},
          admin: {online: hookRes.ok && Boolean(adminToken), mode: adminToken === supportToken ? 'shared' : 'webhook', username: adminUsername},
        },
      },
      hookRes.ok ? 200 : 500,
      origin
    );
  }

  if (pathname === '/api/admin/telegram-status' && request.method === 'GET') {
    if (!(await requireAdmin(request))) {
      return jsonResponse({ok: false, message: 'Admin authentication required.'}, 401, origin);
    }
    const checkRes = await supabaseFetch('support_requests', new URLSearchParams({select: 'request_id', limit: '1'}), {method: 'GET'});
    const tablesReady = Boolean(checkRes && checkRes.ok);
    if (!adminToken || !adminChatId) {
      return jsonResponse(
        {
          ok: false,
          configured: false,
          database: {provider: 'supabase', connected: Boolean(getSupabaseConfig()), tablesReady},
          message: 'Add TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID in Supabase Edge Function Secrets.',
        },
        200,
        origin
      );
    }

    const [hookRes, botUsername, supportBotUsername] = await Promise.all([
      ensureEdgeTelegramWebhooks(request, true),
      fetchTelegramBotUsername(adminToken),
      supportToken ? fetchTelegramBotUsername(supportToken) : Promise.resolve(null),
    ]);

    const adminName = botUsername || 'Admin Bot';
    const supportName = supportBotUsername || `@${SUPPORT_BOT_USERNAME}`;
    const hookNote = hookRes.ok
      ? '24x7 Webhooks active'
      : `Webhook note: ${hookRes.error || 'check Secrets'}`;
    const dbNote = tablesReady
      ? 'Supabase DB connected.'
      : 'Run supabase/schema.sql in Supabase SQL Editor.';

    return jsonResponse(
      {
        ok: hookRes.ok && tablesReady,
        configured: true,
        botConnected: Boolean(botUsername),
        botUsername,
        chatReachable: true,
        database: {provider: 'supabase', connected: Boolean(getSupabaseConfig()), tablesReady},
        bots: {
          admin: {online: hookRes.ok && Boolean(botUsername), mode: 'webhook', username: botUsername},
          support: {online: hookRes.ok && Boolean(supportBotUsername), mode: 'webhook', username: supportName},
        },
        message: `${adminName} & Support Bot ${supportName} connected (${hookNote}). ${dbNote}`,
      },
      200,
      origin
    );
  }

  if (pathname.startsWith('/api/admin/requests/') && pathname.endsWith('/status') && request.method === 'PATCH') {
    if (!(await requireAdmin(request))) {
      return jsonResponse({ok: false, message: 'Admin authentication required.'}, 401, origin);
    }
    const requestId = sanitizeText(pathname.split('/')[4] || '', 40).toUpperCase();
    const body = (await request.json().catch(() => null)) as {status?: unknown} | null;
    const nextStatus = body?.status;
    if (!isValidRequestId(requestId) || typeof nextStatus !== 'string' || !REQUEST_STATUS_OPTIONS.includes(nextStatus as RequestStatus)) {
      return jsonResponse({ok: false, message: 'Invalid Request ID or status.'}, 400, origin);
    }
    const existing = await readSupabaseRequestById(requestId);
    if (!existing) {
      return jsonResponse({ok: false, message: 'Request not found.'}, 404, origin);
    }
    const updated: SupportRequestRecord = {
      ...existing,
      status: nextStatus as RequestStatus,
      cancelledAt:
        nextStatus === 'Cancelled' || nextStatus === 'Declined'
          ? existing.cancelledAt || new Date().toISOString()
          : undefined,
    };
    await upsertSupabaseRequest(updated);
    return jsonResponse({ok: true, request: updated}, 200, origin);
  }

  if (pathname.startsWith('/api/admin/requests/') && pathname.endsWith('/send-price') && request.method === 'POST') {
    if (!(await requireAdmin(request))) {
      return jsonResponse({ok: false, message: 'Admin authentication required.'}, 401, origin);
    }
    const requestId = sanitizeText(pathname.split('/')[4] || '', 40).toUpperCase();
    const body = (await request.json().catch(() => null)) as {price?: unknown; message?: unknown} | null;
    const price = typeof body?.price === 'string' ? body.price : '';
    const message = typeof body?.message === 'string' ? body.message : '';
    const result = await sendAdminPriceToUser(requestId, price, message);
    if (!result.ok) {
      return jsonResponse({ok: false, message: result.error}, result.statusCode, origin);
    }
    return jsonResponse({ok: true, request: result.request}, 200, origin);
  }

  if (pathname.startsWith('/api/admin/requests/') && pathname.endsWith('/reply') && request.method === 'POST') {
    if (!(await requireAdmin(request))) {
      return jsonResponse({ok: false, message: 'Admin authentication required.'}, 401, origin);
    }
    const requestId = sanitizeText(pathname.split('/')[4] || '', 40).toUpperCase();
    const body = (await request.json().catch(() => null)) as {message?: unknown} | null;
    const message = typeof body?.message === 'string' ? body.message : '';
    const result = await sendAdminCustomReplyToUser(requestId, message);
    if (!result.ok) {
      return jsonResponse({ok: false, message: result.error}, result.statusCode, origin);
    }
    return jsonResponse({ok: true, request: result.request}, 200, origin);
  }

  return jsonResponse({ok: false, message: 'API route not found.'}, 404, origin);
});
