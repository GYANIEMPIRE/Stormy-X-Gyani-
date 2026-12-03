import {
  REQUEST_STATUS_OPTIONS,
  TARGET_TYPE_OPTIONS,
  type ConversationMessage,
  type RequestCategory,
  type RequestStatus,
  type SupportRequestRecord,
  type TargetType,
} from './src/types/requests.ts';

interface WorkerAssetFetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

interface WorkerKVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
}

interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException?(): void;
}

export interface WorkerEnv {
  ASSETS: WorkerAssetFetcher;
  REQUESTS_KV?: WorkerKVNamespace;
  BACKEND_URL?: string;
  API_BACKEND_URL?: string;
  APP_URL?: string;
  TELEGRAM_BOT_TOKEN?: string;
  SUPPORT_BOT_TOKEN?: string;
  TELEGRAM_ADMIN_CHAT_ID?: string;
  ADMIN_PASSCODE?: string;
  SESSION_SECRET?: string;
}

const SUPPORT_BOT_USERNAME = 'HelpLine24x7bot';
const REQUEST_ID_REGEX = /^(REMOVAL|RECOVERY)-[0-9A-F]{10,16}$/;
const LEGACY_REQUEST_ID_REGEX = /^TT-(RMV|RCV)-[0-9A-F]{8,14}$/;
const KV_REQUESTS_KEY = 'tt_requests_v1';
const KV_ADMIN_PASSCODE_KEY = 'tt_admin_passcode_v1';

// In-memory isolate fallback when Cloudflare KV is not bound
const memoryRequestsStore: SupportRequestRecord[] = [];
const memoryRecentFingerprints = new Map<string, number>();
const memoryRecentIdempotencyKeys = new Map<string, number>();

function cleanEnvValue(value: string | undefined): string {
  return (value || '').trim().replace(/^['"]+|['"]+$/g, '');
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
  const sensitivePatterns = [
    /\b(?:otp|login\s*code|verification\s*code|2fa\s*code|passcode|password)\s*[:=]\s*\S+/i,
    /\bmy\s+(?:telegram\s+)?password\s+is\b/i,
    /\bcode\s+from\s+telegram\s*[:=]?\s*\d{4,8}\b/i,
  ];
  if (lower.includes('telegram password:') || lower.includes('otp code:')) {
    return true;
  }
  return sensitivePatterns.some((pattern) => pattern.test(text));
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
    return {
      valid: false,
      normalized: '',
      error: 'Target link or username must be between 3 and 200 characters.',
    };
  }

  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('vbscript:')
  ) {
    return {valid: false, normalized: '', error: 'Invalid target URL scheme.'};
  }

  if (targetType === 'Instagram Profile') {
    if (trimmed.startsWith('@') || !trimmed.includes('/')) {
      const handle = trimmed.replace(/^@+/, '');
      if (!/^[a-zA-Z0-9._]{1,30}$/.test(handle)) {
        return {
          valid: false,
          normalized: '',
          error:
            'Please enter a valid Instagram username or profile link (e.g. https://instagram.com/username).',
        };
      }
      return {valid: true, normalized: `https://instagram.com/${handle}`};
    }

    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const url = new URL(withProtocol);
      const igHosts = new Set(['instagram.com', 'www.instagram.com']);
      if (!igHosts.has(url.hostname.toLowerCase()) || !url.pathname || url.pathname === '/') {
        return {
          valid: false,
          normalized: '',
          error:
            'Please enter a valid Instagram profile link (https://instagram.com/username) or @username.',
        };
      }
      return {valid: true, normalized: url.toString()};
    } catch {
      return {
        valid: false,
        normalized: '',
        error:
          'Please enter a valid Instagram profile link (https://instagram.com/username) or @username.',
      };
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
      return {
        valid: false,
        normalized: '',
        error:
          targetType === 'Account Username'
            ? 'Please provide a valid Telegram account username (e.g. @username) or Chat ID (e.g. 8819047150).'
            : `Please provide a valid Telegram ${targetType.toLowerCase()} (e.g. @username).`,
      };
    }
    if (targetType === 'Bot Username' && !withoutTme.toLowerCase().endsWith('bot')) {
      return {
        valid: false,
        normalized: '',
        error: 'Bot usernames on Telegram normally end with "bot" (e.g. @example_bot).',
      };
    }
    return {valid: true, normalized: `@${withoutTme}`};
  }

  // Channel Link or Group Link: allow https://t.me/..., t.me/..., or @handle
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
    if (!allowedHosts.has(url.hostname.toLowerCase())) {
      return {
        valid: false,
        normalized: '',
        error: 'Please enter a valid Telegram link (https://t.me/...) or @username.',
      };
    }
    if (!url.pathname || url.pathname === '/') {
      return {
        valid: false,
        normalized: '',
        error: 'Please include the specific channel or group path after t.me/.',
      };
    }
    return {valid: true, normalized: url.toString()};
  } catch {
    return {
      valid: false,
      normalized: '',
      error: 'Please enter a valid Telegram link (https://t.me/...) or @username.',
    };
  }
}

function isValidRequestId(requestId: string, expectedType?: RequestCategory): boolean {
  if (expectedType === 'removal') {
    return /^REMOVAL-[0-9A-F]{10,16}$/.test(requestId);
  }
  if (expectedType === 'recovery') {
    return /^RECOVERY-[0-9A-F]{10,16}$/.test(requestId);
  }
  return REQUEST_ID_REGEX.test(requestId) || LEGACY_REQUEST_ID_REGEX.test(requestId);
}

function generateRequestId(requestType: RequestCategory): string {
  const prefix = requestType === 'removal' ? 'REMOVAL' : 'RECOVERY';
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const randomCode = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
  const timeSuffix = Date.now().toString().slice(-4);
  return `${prefix}-${timeSuffix}${randomCode}`;
}

function buildSupportDeepLink(requestType: RequestCategory, requestId: string): string {
  if (!isValidRequestId(requestId, requestType)) {
    throw new Error('Invalid Request ID or Request Type for support deep link.');
  }
  return `https://t.me/${SUPPORT_BOT_USERNAME}?start=${encodeURIComponent(requestId)}`;
}

function formatSubmissionDate(isoDate: string): string {
  const d = new Date(isoDate);
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function buildTelegramMessage(record: SupportRequestRecord): string {
  const header =
    record.requestType === 'removal' ? '🔔 NEW REMOVAL REQUEST' : '🔔 NEW RECOVERY REQUEST';
  const lines = [
    `<b>${header}</b>`,
    '',
    `👤 <b>Name:</b> ${escapeTelegramHtml(record.fullName)}`,
    `🆔 <b>Username:</b> ${escapeTelegramHtml(record.telegramUsername)}`,
    `🎯 <b>Target Type:</b> ${escapeTelegramHtml(record.targetType)}`,
    `🔗 <b>Target:</b> ${escapeTelegramHtml(record.targetValue)}`,
  ];

  if (record.banReason) {
    lines.push(`🚫 <b>Ban Reason:</b> ${escapeTelegramHtml(record.banReason)}`);
  }
  if (record.bannedMessage) {
    const detailHeading =
      record.targetType === 'Account Username'
        ? '📋 <b>Account Details:</b>'
        : '💬 <b>Banned Message:</b>';
    lines.push(`${detailHeading} ${escapeTelegramHtml(record.bannedMessage)}`);
  } else if (!record.banReason) {
    lines.push(`📝 <b>Reason:</b> ${escapeTelegramHtml(record.reason)}`);
  }
  if (record.hasScreenshot) {
    lines.push('📸 <b>Screenshot:</b> Attached below');
  }
  if (record.additionalDetails) {
    lines.push(`📎 <b>Additional Details:</b> ${escapeTelegramHtml(record.additionalDetails)}`);
  }

  lines.push(
    `📅 <b>Date:</b> ${escapeTelegramHtml(formatSubmissionDate(record.submittedAt))}`,
    `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(record.requestId)}</code>`
  );

  return lines.join('\n');
}

function corsHeaders(origin?: string | null): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
  origin?: string | null
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...corsHeaders(origin),
    },
  });
}

async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): Uint8Array {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function getTokenSecret(env: WorkerEnv): string {
  return (
    cleanEnvValue(env.SESSION_SECRET) ||
    cleanEnvValue(env.ADMIN_PASSCODE) ||
    cleanEnvValue(env.TELEGRAM_BOT_TOKEN) ||
    'team-tornado-worker-signing-fallback'
  );
}

async function createAdminToken(env: WorkerEnv): Promise<string> {
  const payload = {
    role: 'admin',
    iat: Date.now(),
    exp: Date.now() + 8 * 60 * 60 * 1000,
  };
  const encoded = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(getTokenSecret(env)),
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded));
  const sig = toBase64Url(new Uint8Array(sigBuf));
  return `${encoded}.${sig}`;
}

async function verifyAdminToken(token: string, env: WorkerEnv): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return false;

  try {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(getTokenSecret(env)),
      {name: 'HMAC', hash: 'SHA-256'},
      false,
      ['verify']
    );
    const sigBytes = fromBase64Url(sig);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer,
      new TextEncoder().encode(encoded)
    );
    if (!valid) return false;
    const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(encoded))) as {
      role?: string;
      exp?: number;
    };
    return decoded.role === 'admin' && typeof decoded.exp === 'number' && decoded.exp > Date.now();
  } catch {
    return false;
  }
}

async function requireAdmin(request: Request, env: WorkerEnv): Promise<boolean> {
  const auth = request.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return false;
  return verifyAdminToken(auth.slice(7).trim(), env);
}

async function readRecords(env: WorkerEnv): Promise<SupportRequestRecord[]> {
  if (env.REQUESTS_KV) {
    try {
      const raw = await env.REQUESTS_KV.get(KV_REQUESTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as SupportRequestRecord[];
      }
    } catch {
      // fallback to memory store
    }
  }
  return memoryRequestsStore;
}

async function saveRecords(env: WorkerEnv, records: SupportRequestRecord[]): Promise<void> {
  memoryRequestsStore.length = 0;
  memoryRequestsStore.push(...records.slice(0, 500));
  if (env.REQUESTS_KV) {
    try {
      await env.REQUESTS_KV.put(KV_REQUESTS_KEY, JSON.stringify(records.slice(0, 500)));
    } catch {
      // non-fatal KV write error
    }
  }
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
    const data = (await response.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
      description?: string;
    } | null;
    if (!response.ok || !data?.ok) {
      return {ok: false, description: data?.description || `HTTP ${response.status}`};
    }
    return {ok: true, result: data.result};
  } catch {
    return {ok: false, description: 'Unable to reach Telegram API from Cloudflare Worker.'};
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
    form.append(
      'photo',
      new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
        type: mimeType,
      }),
      fileName
    );
    form.append('caption', caption);
    form.append('parse_mode', 'HTML');
    await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
      method: 'POST',
      body: form,
    });
  } catch {
    // Non-fatal photo attachment delivery failure
  }
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function getBackendProxyBaseUrl(env: WorkerEnv, requestUrl: string): string | null {
  const candidate =
    cleanEnvValue(env.BACKEND_URL) ||
    cleanEnvValue(env.API_BACKEND_URL) ||
    cleanEnvValue(env.APP_URL);
  if (!candidate) return null;
  try {
    const parsedBackend = new URL(candidate);
    const parsedReq = new URL(requestUrl);
    if (parsedBackend.origin === parsedReq.origin) return null;
    if (parsedBackend.protocol !== 'https:' && parsedBackend.protocol !== 'http:') return null;
    return candidate.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

async function proxyApiToBackend(request: Request, backendBase: string): Promise<Response> {
  const incomingUrl = new URL(request.url);
  const targetUrl = `${backendBase}${incomingUrl.pathname}${incomingUrl.search}`;
  const headers = new Headers(request.headers);
  headers.delete('host');

  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: 'manual',
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = await request.arrayBuffer();
  }

  const upstreamRes = await fetch(targetUrl, init);
  const resHeaders = new Headers(upstreamRes.headers);
  const origin = request.headers.get('origin');
  for (const [k, v] of Object.entries(corsHeaders(origin))) {
    resHeaders.set(k, v);
  }

  return new Response(upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: resHeaders,
  });
}

async function handleWorkerApi(
  request: Request,
  env: WorkerEnv,
  ctx: WorkerExecutionContext
): Promise<Response> {
  const origin = request.headers.get('origin');
  if (request.method === 'OPTIONS') {
    return new Response(null, {status: 204, headers: corsHeaders(origin)});
  }

  const backendBase = getBackendProxyBaseUrl(env, request.url);
  if (backendBase) {
    try {
      return await proxyApiToBackend(request, backendBase);
    } catch {
      return jsonResponse(
        {
          ok: false,
          message:
            'Unable to reach the configured BACKEND_URL server from Cloudflare Worker.',
        },
        502,
        origin
      );
    }
  }

  const url = new URL(request.url);
  const pathname = url.pathname;
  const adminToken = cleanEnvValue(env.TELEGRAM_BOT_TOKEN);
  const supportToken = cleanEnvValue(env.SUPPORT_BOT_TOKEN) || adminToken;
  const adminChatId = cleanEnvValue(env.TELEGRAM_ADMIN_CHAT_ID);

  if (pathname === '/api/health' && request.method === 'GET') {
    return jsonResponse(
      {
        ok: true,
        runtime: 'cloudflare-worker',
        configured: Boolean(adminToken && adminChatId),
        bots: {
          support: {online: Boolean(supportToken), mode: 'worker', username: `@${SUPPORT_BOT_USERNAME}`},
          admin: {online: Boolean(adminToken), mode: 'worker', username: null},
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
    const records = await readRecords(env);
    const confirmedIds = records
      .filter((rec) => wantedSet.has(rec.requestId) && Boolean(rec.paymentConfirmedAt))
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
      return jsonResponse(
        {ok: false, message: 'Invalid Request ID format for this request type.'},
        400,
        origin
      );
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
      return jsonResponse(
        {ok: false, message: 'Please enter your full name (at least 2 characters).'},
        400,
        origin
      );
    }

    const rawUsername = sanitizeText(body.telegramUsername, 64);
    const usernameCheck = normalizeTelegramUsername(rawUsername);
    if (!usernameCheck.valid) {
      return jsonResponse(
        {
          ok: false,
          message:
            'Please enter a valid Telegram username (e.g. @username, 3–32 alphanumeric/underscore characters).',
        },
        400,
        origin
      );
    }

    const targetTypeRaw = body.targetType;
    if (
      typeof targetTypeRaw !== 'string' ||
      !TARGET_TYPE_OPTIONS.includes(targetTypeRaw as TargetType)
    ) {
      return jsonResponse({ok: false, message: 'Please select a valid Target Type.'}, 400, origin);
    }
    const targetType = targetTypeRaw as TargetType;
    if (requestType === 'recovery' && targetType === 'Bot Username') {
      return jsonResponse(
        {ok: false, message: 'Bot Username is not available for Recovery requests.'},
        400,
        origin
      );
    }

    const rawTargetValue = sanitizeText(body.targetValue, 200);
    const targetCheck = validateTargetValue(targetType, rawTargetValue);
    if (!targetCheck.valid) {
      return jsonResponse(
        {ok: false, message: targetCheck.error || 'Invalid target value.'},
        400,
        origin
      );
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
        return jsonResponse(
          {
            ok: false,
            message:
              targetType === 'Account Username'
                ? 'Please enter Send Account Details (at least 5 characters).'
                : 'Please copy & paste the banned message (at least 5 characters).',
          },
          400,
          origin
        );
      }
      reason = (
        requiresBanReason && banReason ? `${banReason} — ${bannedMessage}` : bannedMessage
      ).slice(0, 1400);
    } else if (reason.length < 10) {
      return jsonResponse(
        {
          ok: false,
          message: 'Please provide a clear reason for your request (at least 10 characters).',
        },
        400,
        origin
      );
    }

    let screenshotBytes: Uint8Array | null = null;
    let screenshotMime = 'image/jpeg';
    let screenshotFileName = 'ban-screenshot.jpg';
    if (typeof body.screenshotDataUrl === 'string' && body.screenshotDataUrl.trim()) {
      const match = body.screenshotDataUrl
        .trim()
        .match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
      if (!match) {
        return jsonResponse(
          {ok: false, message: 'Invalid screenshot format. Please upload a PNG, JPG, or WEBP image.'},
          400,
          origin
        );
      }
      const decoded = decodeBase64ToBytes(match[2]);
      if (decoded.byteLength === 0 || decoded.byteLength > 3 * 1024 * 1024) {
        return jsonResponse(
          {ok: false, message: 'Screenshot image must be under 3 MB.'},
          400,
          origin
        );
      }
      screenshotBytes = decoded;
      screenshotMime =
        match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
      const rawFileName = sanitizeText(body.screenshotFileName, 80).replace(
        /[^a-zA-Z0-9._-]/g,
        '_'
      );
      screenshotFileName =
        rawFileName || `screenshot.${screenshotMime.split('/')[1] || 'jpg'}`;
    }

    const additionalDetails = sanitizeText(body.additionalDetails, 2000);
    if (
      containsSensitiveCredentials(reason) ||
      containsSensitiveCredentials(banReason) ||
      containsSensitiveCredentials(bannedMessage) ||
      containsSensitiveCredentials(additionalDetails) ||
      containsSensitiveCredentials(rawTargetValue)
    ) {
      return jsonResponse(
        {
          ok: false,
          message:
            'Security alert: Do not include Telegram passwords, OTPs, or 2FA login codes in your request.',
        },
        400,
        origin
      );
    }

    if (!adminToken || !adminChatId) {
      return jsonResponse(
        {
          ok: false,
          message:
            'Cloudflare Worker is missing TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID (or BACKEND_URL) in Worker Variables & Secrets.',
        },
        503,
        origin
      );
    }

    const now = Date.now();
    for (const [k, exp] of memoryRecentIdempotencyKeys.entries()) {
      if (exp <= now) memoryRecentIdempotencyKeys.delete(k);
    }
    for (const [k, exp] of memoryRecentFingerprints.entries()) {
      if (exp <= now) memoryRecentFingerprints.delete(k);
    }

    const idempotencyKey = sanitizeText(body.idempotencyKey, 80);
    if (idempotencyKey && memoryRecentIdempotencyKeys.has(idempotencyKey)) {
      return jsonResponse(
        {
          ok: false,
          message: 'This request has already been submitted. Duplicate submission prevented.',
        },
        409,
        origin
      );
    }

    const fingerprint = await sha256Hex(
      `${requestType}|${usernameCheck.normalized.toLowerCase()}|${targetCheck.normalized.toLowerCase()}|${reason.toLowerCase()}`
    );
    if (memoryRecentFingerprints.has(fingerprint)) {
      return jsonResponse(
        {
          ok: false,
          message:
            'A matching request was just submitted recently. Please wait a few minutes before submitting again.',
        },
        409,
        origin
      );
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
      return jsonResponse(
        {
          ok: false,
          message:
            tgResult.description || 'Failed to deliver request to Telegram Admin Chat.',
        },
        422,
        origin
      );
    }

    if (screenshotBytes) {
      const caption = [
        `📸 <b>Ban Screenshot</b> · <code>#${escapeTelegramHtml(record.requestId)}</code>`,
        record.banReason ? `🚫 <b>Ban Reason:</b> ${escapeTelegramHtml(record.banReason)}` : '',
        `🔗 <b>Target:</b> ${escapeTelegramHtml(record.targetValue)}`,
      ]
        .filter(Boolean)
        .join('\n');
      ctx.waitUntil(
        sendTelegramPhoto(
          adminToken,
          adminChatId,
          screenshotBytes,
          screenshotMime,
          screenshotFileName,
          caption
        )
      );
    }

    record.telegramDelivered = true;
    if (idempotencyKey) {
      memoryRecentIdempotencyKeys.set(idempotencyKey, now + 30 * 60 * 1000);
    }
    memoryRecentFingerprints.set(fingerprint, now + 5 * 60 * 1000);

    const existing = await readRecords(env);
    existing.unshift(record);
    ctx.waitUntil(saveRecords(env, existing));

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

  // Admin endpoints (for Cloudflare standalone mode when BACKEND_URL is not set)
  if (pathname === '/api/admin/status' && request.method === 'GET') {
    const envPass = cleanEnvValue(env.ADMIN_PASSCODE);
    if (envPass) {
      return jsonResponse({configured: true, requiresBootstrap: false}, 200, origin);
    }
    const kvPass = env.REQUESTS_KV ? await env.REQUESTS_KV.get(KV_ADMIN_PASSCODE_KEY) : null;
    return jsonResponse(
      {configured: Boolean(kvPass), requiresBootstrap: Boolean(env.REQUESTS_KV) && !kvPass},
      200,
      origin
    );
  }

  if (pathname === '/api/admin/bootstrap' && request.method === 'POST') {
    const envPass = cleanEnvValue(env.ADMIN_PASSCODE);
    if (envPass) {
      return jsonResponse(
        {ok: false, message: 'Admin passcode is managed via Worker environment variables.'},
        403,
        origin
      );
    }
    if (!env.REQUESTS_KV) {
      return jsonResponse(
        {ok: false, message: 'Set ADMIN_PASSCODE in Cloudflare Worker Secrets to sign in.'},
        400,
        origin
      );
    }
    const existingPass = await env.REQUESTS_KV.get(KV_ADMIN_PASSCODE_KEY);
    if (existingPass) {
      return jsonResponse({ok: false, message: 'Admin passcode already set.'}, 409, origin);
    }
    const body = (await request.json().catch(() => null)) as {passcode?: unknown} | null;
    const passcode = typeof body?.passcode === 'string' ? body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 128) {
      return jsonResponse(
        {ok: false, message: 'Choose an admin passcode between 8 and 128 characters.'},
        400,
        origin
      );
    }
    await env.REQUESTS_KV.put(KV_ADMIN_PASSCODE_KEY, await sha256Hex(passcode));
    const token = await createAdminToken(env);
    return jsonResponse({ok: true, token}, 200, origin);
  }

  if (pathname === '/api/admin/login' && request.method === 'POST') {
    const body = (await request.json().catch(() => null)) as {passcode?: unknown} | null;
    const passcode = typeof body?.passcode === 'string' ? body.passcode.trim() : '';
    const envPass = cleanEnvValue(env.ADMIN_PASSCODE);
    if (envPass) {
      if ((await sha256Hex(passcode)) !== (await sha256Hex(envPass))) {
        return jsonResponse({ok: false, message: 'Invalid admin passcode.'}, 401, origin);
      }
      return jsonResponse({ok: true, token: await createAdminToken(env)}, 200, origin);
    }
    if (env.REQUESTS_KV) {
      const storedHash = await env.REQUESTS_KV.get(KV_ADMIN_PASSCODE_KEY);
      if (storedHash && (await sha256Hex(passcode)) === storedHash) {
        return jsonResponse({ok: true, token: await createAdminToken(env)}, 200, origin);
      }
    }
    return jsonResponse(
      {
        ok: false,
        message: 'Invalid admin passcode or ADMIN_PASSCODE not set in Worker Secrets.',
      },
      401,
      origin
    );
  }

  if (pathname === '/api/admin/requests' && request.method === 'GET') {
    if (!(await requireAdmin(request, env))) {
      return jsonResponse({ok: false, message: 'Admin authentication required.'}, 401, origin);
    }
    const records = await readRecords(env);
    const typeFilter = url.searchParams.get('type') || 'all';
    const statusFilter = url.searchParams.get('status') || 'all';
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const filtered = records.filter((item) => {
      if (typeFilter === 'removal' && item.requestType !== 'removal') return false;
      if (typeFilter === 'recovery' && item.requestType !== 'recovery') return false;
      if (
        statusFilter !== 'all' &&
        REQUEST_STATUS_OPTIONS.includes(statusFilter as RequestStatus) &&
        item.status !== statusFilter
      ) {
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
    if (!(await requireAdmin(request, env))) {
      return jsonResponse({ok: false, message: 'Admin authentication required.'}, 401, origin);
    }
    if (!adminToken || !adminChatId) {
      return jsonResponse(
        {
          ok: false,
          configured: false,
          message:
            'Add TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID (or BACKEND_URL) in Cloudflare Worker Variables & Secrets.',
        },
        200,
        origin
      );
    }
    return jsonResponse(
      {
        ok: true,
        configured: true,
        message: 'Cloudflare Worker connected to Telegram Bot API.',
      },
      200,
      origin
    );
  }

  if (pathname.startsWith('/api/admin/requests/') && pathname.endsWith('/status') && request.method === 'PATCH') {
    if (!(await requireAdmin(request, env))) {
      return jsonResponse({ok: false, message: 'Admin authentication required.'}, 401, origin);
    }
    const parts = pathname.split('/');
    const requestId = sanitizeText(parts[4] || '', 40).toUpperCase();
    const body = (await request.json().catch(() => null)) as {status?: unknown} | null;
    const nextStatus = body?.status;
    if (
      !isValidRequestId(requestId) ||
      typeof nextStatus !== 'string' ||
      !REQUEST_STATUS_OPTIONS.includes(nextStatus as RequestStatus)
    ) {
      return jsonResponse({ok: false, message: 'Invalid Request ID or status.'}, 400, origin);
    }
    const records = await readRecords(env);
    const idx = records.findIndex((r) => r.requestId === requestId);
    if (idx === -1) {
      return jsonResponse({ok: false, message: 'Request not found.'}, 404, origin);
    }
    const typedStatus = nextStatus as RequestStatus;
    const conversation: ConversationMessage[] = records[idx].conversation || [];
    records[idx] = {
      ...records[idx],
      status: typedStatus,
      conversation,
    };
    await saveRecords(env, records);
    return jsonResponse({ok: true, request: records[idx]}, 200, origin);
  }

  return jsonResponse({ok: false, message: 'API route not found.'}, 404, origin);
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: WorkerExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return handleWorkerApi(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },
};
