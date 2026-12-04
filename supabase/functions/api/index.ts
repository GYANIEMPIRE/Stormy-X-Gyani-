// Supabase Edge Function Backend for Team Tornado
// Deploy via Supabase CLI:
//   supabase functions deploy api --no-verify-jwt
// Configure Secrets in Supabase Dashboard -> Edge Functions -> Secrets:
//   TELEGRAM_BOT_TOKEN, TELEGRAM_ADMIN_CHAT_ID, ADMIN_PASSCODE, SUPPORT_BOT_TOKEN (optional), SESSION_SECRET (optional)
// Note: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are auto-injected by Supabase Edge Functions.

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
const REQUEST_ID_REGEX = /^(REMOVAL|RECOVERY)-[0-9A-F]{10,16}$/;
const LEGACY_REQUEST_ID_REGEX = /^TT-(RMV|RCV)-[0-9A-F]{8,14}$/;

const recentIdempotencyKeys = new Map<string, number>();
const recentFingerprints = new Map<string, number>();

declare const Deno: {
  env: {
    get(key: string): string | undefined;
  };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

function getEnv(key: string): string {
  return (Deno.env.get(key) || '').trim().replace(/^['"]+|['"]+$/g, '');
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

function generateRequestId(requestType: RequestCategory): string {
  const prefix = requestType === 'removal' ? 'REMOVAL' : 'RECOVERY';
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  const randomCode = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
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
  payload: Record<string, unknown>
): Promise<{ok: boolean; result?: T; description?: string}> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => null)) as {ok?: boolean; result?: T; description?: string} | null;
    if (!response.ok || !data?.ok) {
      return {ok: false, description: data?.description || `HTTP ${response.status}`};
    }
    return {ok: true, result: data.result};
  } catch {
    return {ok: false, description: 'Unable to reach Telegram API.'};
  }
}

async function sendTelegramPhoto(
  botToken: string,
  chatId: string,
  bytes: Uint8Array,
  mimeType: string,
  fileName: string,
  caption: string
): Promise<void> {
  try {
    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('photo', new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {type: mimeType}), fileName);
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
    await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {method: 'POST', body: form});
  } catch {
    // Non-fatal photo attachment delivery failure
  }
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function normalizeRoutePath(rawPathname: string): string {
  // Handle both "/api/..." and "/functions/v1/<name>/api/..." or "/<name>/api/..."
  let p = rawPathname.replace(/^\/functions\/v1\/[^/]+/, '');
  const apiIdx = p.indexOf('/api/');
  if (apiIdx !== -1) {
    p = p.slice(apiIdx);
  } else if (p === '/api') {
    p = '/api/health';
  } else if (!p.startsWith('/api/')) {
    p = `/api${p.startsWith('/') ? p : `/${p}`}`;
  }
  return p;
}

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

Deno.serve(async (request: Request): Promise<Response> => {
  const origin = request.headers.get('origin');
  if (request.method === 'OPTIONS') {
    return new Response(null, {status: 204, headers: corsHeaders(origin)});
  }

  const url = new URL(request.url);
  const pathname = normalizeRoutePath(url.pathname);
  const adminToken = getEnv('TELEGRAM_BOT_TOKEN');
  const supportToken = getEnv('SUPPORT_BOT_TOKEN') || adminToken;
  const adminChatId = getEnv('TELEGRAM_ADMIN_CHAT_ID');

  if (pathname === '/api/health' && request.method === 'GET') {
    const checkRes = await supabaseFetch('support_requests', new URLSearchParams({select: 'request_id', limit: '1'}), {method: 'GET'});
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
          support: {online: Boolean(supportToken), mode: 'supabase-edge', username: `@${SUPPORT_BOT_USERNAME}`},
          admin: {online: Boolean(adminToken), mode: 'supabase-edge', username: null},
        },
      },
      200,
      origin
    );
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

    const tgResult = await callTelegramApi(adminToken, 'sendMessage', {
      chat_id: adminChatId,
      text: buildTelegramMessage(record),
      parse_mode: 'HTML',
      disable_web_page_preview: true,
    });
    if (!tgResult.ok) {
      return jsonResponse({ok: false, message: tgResult.description || 'Failed to deliver request to Telegram Admin Chat.'}, 422, origin);
    }

    if (screenshotBytes) {
      const caption = [
        `📸 <b>Ban Screenshot</b> · <code>#${escapeTelegramHtml(record.requestId)}</code>`,
        record.banReason ? `🚫 <b>Ban Reason:</b> ${escapeTelegramHtml(record.banReason)}` : '',
        `🔗 <b>Target:</b> ${escapeTelegramHtml(record.targetValue)}`,
      ].filter(Boolean).join('\n');
      await sendTelegramPhoto(adminToken, adminChatId, screenshotBytes, screenshotMime, screenshotFileName, caption);
    }

    record.telegramDelivered = true;
    if (idempotencyKey) recentIdempotencyKeys.set(idempotencyKey, now + 30 * 60 * 1000);
    recentFingerprints.set(fingerprint, now + 5 * 60 * 1000);

    await upsertSupabaseRequest(record);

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
    const cfgRes = await supabaseFetch('app_config', new URLSearchParams({select: 'value', key: 'eq.edge_admin_auth', limit: '1'}), {method: 'GET'});
    const rows = cfgRes && cfgRes.ok ? ((await cfgRes.json().catch(() => [])) as Array<{value?: {hash?: string}}>) : [];
    const configured = Boolean(rows[0]?.value?.hash);
    return jsonResponse({configured, requiresBootstrap: Boolean(getSupabaseConfig()) && !configured}, 200, origin);
  }

  if (pathname === '/api/admin/bootstrap' && request.method === 'POST') {
    if (getEnv('ADMIN_PASSCODE')) {
      return jsonResponse({ok: false, message: 'Admin passcode is managed via Supabase Secrets.'}, 403, origin);
    }
    const cfgRes = await supabaseFetch('app_config', new URLSearchParams({select: 'value', key: 'eq.edge_admin_auth', limit: '1'}), {method: 'GET'});
    const rows = cfgRes && cfgRes.ok ? ((await cfgRes.json().catch(() => [])) as Array<{value?: {hash?: string}}>) : [];
    if (rows[0]?.value?.hash) {
      return jsonResponse({ok: false, message: 'Admin passcode already set.'}, 409, origin);
    }
    const body = (await request.json().catch(() => null)) as {passcode?: unknown} | null;
    const passcode = typeof body?.passcode === 'string' ? body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 128) {
      return jsonResponse({ok: false, message: 'Choose an admin passcode between 8 and 128 characters.'}, 400, origin);
    }
    const derived = await hashPasscodePbkdf2(passcode);
    await supabaseFetch('app_config', new URLSearchParams({on_conflict: 'key'}), {
      method: 'POST',
      extraHeaders: {Prefer: 'resolution=merge-duplicates,return=minimal'},
      body: JSON.stringify([{key: 'edge_admin_auth', value: derived, updated_at: new Date().toISOString()}]),
    });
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
    const cfgRes = await supabaseFetch('app_config', new URLSearchParams({select: 'value', key: 'eq.edge_admin_auth', limit: '1'}), {method: 'GET'});
    const rows = cfgRes && cfgRes.ok ? ((await cfgRes.json().catch(() => [])) as Array<{value?: {salt?: string; hash?: string}}>) : [];
    const stored = rows[0]?.value;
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
    return jsonResponse(
      {
        ok: true,
        configured: true,
        database: {provider: 'supabase', connected: Boolean(getSupabaseConfig()), tablesReady},
        message: tablesReady
          ? 'Supabase Edge Function backend & database connected.'
          : 'Telegram connected, but run supabase/schema.sql in Supabase SQL Editor.',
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
    const records = await readSupabaseRequests();
    const existing = records.find((r) => r.requestId === requestId);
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

  return jsonResponse({ok: false, message: 'API route not found.'}, 404, origin);
});
