import type {
  ConversationMessage,
  RequestCategory,
  RequestStatus,
  SupportRequestRecord,
  TargetType,
} from '../types/requests.ts';

export interface SupabaseEnvLike {
  DB_SERVICE_KEY?: string;
  SUPABASE_URL?: string;
  SUPABASE_PROJECT_ID?: string;
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_CUSTOM_SECRET_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_KEY?: string;
}

export interface SupabaseResolvedConfig {
  baseUrl: string;
  apiKey: string;
  keyKind: 'service' | 'publishable';
}

export interface SupabaseBotUserEntry {
  chatId: string;
  username?: string;
  firstName?: string;
  lastSeenAt: string;
}

export interface SupabaseBotAdminEntry {
  chatId: string;
  addedBy: string;
  addedAt: string;
}

export interface SupabasePushSubscriptionEntry {
  id: string;
  requestId: string;
  siteUrl: string;
  subscription: {
    endpoint: string;
    expirationTime?: number | null;
    keys: {
      p256dh: string;
      auth: string;
    };
  };
  createdAt: string;
}

export interface SupabaseDiagnostics {
  configured: boolean;
  keyKind: 'service' | 'publishable' | null;
  connected: boolean;
  tablesReady: boolean;
  message: string;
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

interface BotUserRow {
  chat_id: string;
  username?: string | null;
  first_name?: string | null;
  last_seen_at: string;
}

interface BotAdminRow {
  chat_id: string;
  added_by: string;
  added_at: string;
}

interface PushSubRow {
  id: string;
  request_id: string;
  site_url: string;
  subscription: SupabasePushSubscriptionEntry['subscription'];
  created_at: string;
}

const syncedRequestDigestById = new Map<string, string>();
const syncedBotUserDigestById = new Map<string, string>();
let warnedSchemaIssue = false;
let warnedRlsIssue = false;

function cleanEnvValue(value: string | undefined): string {
  return (value || '').trim().replace(/^['"]+|['"]+$/g, '');
}

export function resolveSupabaseConfig(env?: SupabaseEnvLike): SupabaseResolvedConfig | null {
  const source: SupabaseEnvLike =
    env ?? (typeof process !== 'undefined' ? (process.env as SupabaseEnvLike) : {});

  const rawUrl = cleanEnvValue(source.SUPABASE_URL);
  const rawProjectId = cleanEnvValue(source.SUPABASE_PROJECT_ID);

  let baseUrl = '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const isHttps = parsed.protocol === 'https:';
      const isLocalHttp =
        parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
      if (isHttps || isLocalHttp) {
        baseUrl = `${parsed.origin}${parsed.pathname.replace(/\/(?:rest\/v1)?\/?$/, '')}`.replace(
          /\/+$/,
          ''
        );
      }
    } catch {
      baseUrl = '';
    }
  } else if (rawProjectId && /^[a-z0-9-]{6,40}$/i.test(rawProjectId)) {
    baseUrl = `https://${rawProjectId}.supabase.co`;
  }

  const serviceKey =
    cleanEnvValue(source.DB_SERVICE_KEY) ||
    cleanEnvValue(source.SUPABASE_SECRET_KEY) ||
    cleanEnvValue(source.SUPABASE_CUSTOM_SECRET_KEY) ||
    cleanEnvValue(source.SUPABASE_SERVICE_ROLE_KEY);
  const publishableKey =
    cleanEnvValue(source.SUPABASE_PUBLISHABLE_KEY) ||
    cleanEnvValue(source.SUPABASE_ANON_KEY) ||
    cleanEnvValue(source.SUPABASE_KEY);

  const apiKey = serviceKey || publishableKey;
  if (!baseUrl || !apiKey) {
    return null;
  }

  return {
    baseUrl,
    apiKey,
    keyKind: serviceKey ? 'service' : 'publishable',
  };
}

function buildSupabaseHeaders(
  config: SupabaseResolvedConfig,
  extraHeaders?: Record<string, string>
): Headers {
  const headers = new Headers();
  headers.set('apikey', config.apiKey);
  // Legacy JWT keys require Bearer Authorization; sb_publishable_/sb_secret_ work with apikey directly
  if (config.apiKey.startsWith('eyJ')) {
    headers.set('Authorization', `Bearer ${config.apiKey}`);
  }
  headers.set('Content-Type', 'application/json');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return headers;
}

async function supabaseRestFetch(
  config: SupabaseResolvedConfig,
  table: string,
  params?: URLSearchParams,
  init?: RequestInit & {extraHeaders?: Record<string, string>}
): Promise<Response> {
  const query = params && params.toString() ? `?${params.toString()}` : '';
  const url = `${config.baseUrl}/rest/v1/${encodeURIComponent(table)}${query}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 6500);

  try {
    return await fetch(url, {
      ...init,
      headers: buildSupabaseHeaders(config, init?.extraHeaders),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

function noteSupabaseError(status: number, bodyText: string, config: SupabaseResolvedConfig): void {
  if ((bodyText.includes('PGRST205') || bodyText.includes('42P01')) && !warnedSchemaIssue) {
    warnedSchemaIssue = true;
    console.warn(
      '[Supabase] Connected to project, but tables are missing. Run supabase/schema.sql in Supabase SQL Editor.'
    );
    return;
  }
  if (
    (status === 401 || status === 403 || bodyText.includes('42501')) &&
    config.keyKind === 'publishable' &&
    !warnedRlsIssue
  ) {
    warnedRlsIssue = true;
    console.warn(
      '[Supabase] RLS blocked publishable key access. Add SUPABASE_SERVICE_ROLE_KEY (sb_secret_...) for backend read/write.'
    );
  }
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

export async function checkSupabaseHealth(env?: SupabaseEnvLike): Promise<SupabaseDiagnostics> {
  const config = resolveSupabaseConfig(env);
  if (!config) {
    return {
      configured: false,
      keyKind: null,
      connected: false,
      tablesReady: false,
      message: 'Supabase not configured.',
    };
  }

  try {
    const params = new URLSearchParams({select: 'request_id', limit: '1'});
    const res = await supabaseRestFetch(config, 'support_requests', params, {method: 'GET'});
    if (res.ok) {
      return {
        configured: true,
        keyKind: config.keyKind,
        connected: true,
        tablesReady: true,
        message: 'Supabase connected and tables ready.',
      };
    }

    const bodyText = await res.text().catch(() => '');
    noteSupabaseError(res.status, bodyText, config);

    if (bodyText.includes('PGRST205') || bodyText.includes('42P01')) {
      return {
        configured: true,
        keyKind: config.keyKind,
        connected: true,
        tablesReady: false,
        message: 'Supabase reachable, but schema tables are not created yet (run supabase/schema.sql).',
      };
    }

    if (res.status === 401 || res.status === 403 || bodyText.includes('42501')) {
      return {
        configured: true,
        keyKind: config.keyKind,
        connected: true,
        tablesReady: false,
        message:
          'Supabase reachable, but access was denied by RLS. Configure SUPABASE_SERVICE_ROLE_KEY for backend access.',
      };
    }

    return {
      configured: true,
      keyKind: config.keyKind,
      connected: false,
      tablesReady: false,
      message: `Supabase returned HTTP ${res.status}.`,
    };
  } catch {
    return {
      configured: true,
      keyKind: config.keyKind,
      connected: false,
      tablesReady: false,
      message: 'Unable to reach Supabase REST endpoint.',
    };
  }
}

export async function supabaseReadRequests(
  env?: SupabaseEnvLike
): Promise<SupportRequestRecord[] | null> {
  const config = resolveSupabaseConfig(env);
  if (!config) return null;

  try {
    const params = new URLSearchParams({
      select: '*',
      order: 'submitted_at.desc',
      limit: '1000',
    });
    const res = await supabaseRestFetch(config, 'support_requests', params, {method: 'GET'});
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return null;
    }
    const rows = (await res.json()) as SupportRequestRow[];
    if (!Array.isArray(rows)) return null;
    const mapped = rows.map(mapRowToRequest);
    for (const rec of mapped) {
      syncedRequestDigestById.set(rec.requestId, JSON.stringify(rec));
    }
    return mapped;
  } catch {
    return null;
  }
}

export async function supabaseWriteRequests(
  records: SupportRequestRecord[],
  env?: SupabaseEnvLike
): Promise<boolean> {
  const config = resolveSupabaseConfig(env);
  if (!config) return false;
  if (records.length === 0) return true;

  const changedRows: SupportRequestRow[] = [];
  const nextDigests = new Map<string, string>();
  for (const record of records) {
    const digest = JSON.stringify(record);
    nextDigests.set(record.requestId, digest);
    if (syncedRequestDigestById.get(record.requestId) !== digest) {
      changedRows.push(mapRequestToRow(record));
    }
  }

  if (changedRows.length === 0) {
    return true;
  }

  try {
    const params = new URLSearchParams({on_conflict: 'request_id'});
    const res = await supabaseRestFetch(config, 'support_requests', params, {
      method: 'POST',
      extraHeaders: {
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(changedRows),
    });
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return false;
    }
    for (const [id, digest] of nextDigests.entries()) {
      syncedRequestDigestById.set(id, digest);
    }
    return true;
  } catch {
    return false;
  }
}

export async function supabaseReadBotUsers(
  env?: SupabaseEnvLike
): Promise<SupabaseBotUserEntry[] | null> {
  const config = resolveSupabaseConfig(env);
  if (!config) return null;

  try {
    const params = new URLSearchParams({
      select: '*',
      order: 'last_seen_at.desc',
      limit: '5000',
    });
    const res = await supabaseRestFetch(config, 'bot_users', params, {method: 'GET'});
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return null;
    }
    const rows = (await res.json()) as BotUserRow[];
    if (!Array.isArray(rows)) return null;
    const mapped = rows.map((row) => ({
      chatId: row.chat_id,
      username: row.username || undefined,
      firstName: row.first_name || undefined,
      lastSeenAt: row.last_seen_at,
    }));
    for (const u of mapped) {
      syncedBotUserDigestById.set(u.chatId, JSON.stringify(u));
    }
    return mapped;
  } catch {
    return null;
  }
}

export async function supabaseWriteBotUsers(
  users: SupabaseBotUserEntry[],
  env?: SupabaseEnvLike
): Promise<boolean> {
  const config = resolveSupabaseConfig(env);
  if (!config) return false;
  if (users.length === 0) return true;

  const changedRows: BotUserRow[] = [];
  const nextDigests = new Map<string, string>();
  for (const u of users) {
    const digest = JSON.stringify(u);
    nextDigests.set(u.chatId, digest);
    if (syncedBotUserDigestById.get(u.chatId) !== digest) {
      changedRows.push({
        chat_id: u.chatId,
        username: u.username ?? null,
        first_name: u.firstName ?? null,
        last_seen_at: u.lastSeenAt,
      });
    }
  }
  if (changedRows.length === 0) return true;

  try {
    const params = new URLSearchParams({on_conflict: 'chat_id'});
    const res = await supabaseRestFetch(config, 'bot_users', params, {
      method: 'POST',
      extraHeaders: {Prefer: 'resolution=merge-duplicates,return=minimal'},
      body: JSON.stringify(changedRows),
    });
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return false;
    }
    for (const [id, digest] of nextDigests.entries()) {
      syncedBotUserDigestById.set(id, digest);
    }
    return true;
  } catch {
    return false;
  }
}

export async function supabaseReadBotAdmins(
  env?: SupabaseEnvLike
): Promise<SupabaseBotAdminEntry[] | null> {
  const config = resolveSupabaseConfig(env);
  if (!config) return null;

  try {
    const params = new URLSearchParams({select: '*', order: 'added_at.asc'});
    const res = await supabaseRestFetch(config, 'bot_admins', params, {method: 'GET'});
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return null;
    }
    const rows = (await res.json()) as BotAdminRow[];
    if (!Array.isArray(rows)) return null;
    return rows.map((row) => ({
      chatId: row.chat_id,
      addedBy: row.added_by,
      addedAt: row.added_at,
    }));
  } catch {
    return null;
  }
}

export async function supabaseWriteBotAdmins(
  admins: SupabaseBotAdminEntry[],
  env?: SupabaseEnvLike
): Promise<boolean> {
  const config = resolveSupabaseConfig(env);
  if (!config) return false;

  try {
    const current = await supabaseReadBotAdmins(env);
    const keepIds = new Set(admins.map((a) => a.chatId));
    if (current) {
      const removedIds = current.map((a) => a.chatId).filter((id) => !keepIds.has(id));
      if (removedIds.length > 0) {
        const delParams = new URLSearchParams({
          chat_id: `in.(${removedIds.join(',')})`,
        });
        await supabaseRestFetch(config, 'bot_admins', delParams, {method: 'DELETE'});
      }
    }

    if (admins.length === 0) return true;

    const rows: BotAdminRow[] = admins.map((a) => ({
      chat_id: a.chatId,
      added_by: a.addedBy,
      added_at: a.addedAt,
    }));
    const params = new URLSearchParams({on_conflict: 'chat_id'});
    const res = await supabaseRestFetch(config, 'bot_admins', params, {
      method: 'POST',
      extraHeaders: {Prefer: 'resolution=merge-duplicates,return=minimal'},
      body: JSON.stringify(rows),
    });
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function supabaseReadClearedKeyboards(
  env?: SupabaseEnvLike
): Promise<string[] | null> {
  const config = resolveSupabaseConfig(env);
  if (!config) return null;

  try {
    const params = new URLSearchParams({select: 'chat_id', limit: '5000'});
    const res = await supabaseRestFetch(config, 'cleared_keyboards', params, {method: 'GET'});
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return null;
    }
    const rows = (await res.json()) as Array<{chat_id?: string}>;
    if (!Array.isArray(rows)) return null;
    return rows.map((r) => r.chat_id).filter((id): id is string => typeof id === 'string');
  } catch {
    return null;
  }
}

export async function supabaseMarkClearedKeyboard(
  chatId: string,
  env?: SupabaseEnvLike
): Promise<boolean> {
  const config = resolveSupabaseConfig(env);
  if (!config || !chatId) return false;

  try {
    const params = new URLSearchParams({on_conflict: 'chat_id'});
    const res = await supabaseRestFetch(config, 'cleared_keyboards', params, {
      method: 'POST',
      extraHeaders: {Prefer: 'resolution=ignore-duplicates,return=minimal'},
      body: JSON.stringify([{chat_id: chatId, cleared_at: new Date().toISOString()}]),
    });
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function supabaseReadPushSubscriptions(
  env?: SupabaseEnvLike
): Promise<SupabasePushSubscriptionEntry[] | null> {
  const config = resolveSupabaseConfig(env);
  if (!config) return null;

  try {
    const params = new URLSearchParams({
      select: '*',
      order: 'created_at.desc',
      limit: '500',
    });
    const res = await supabaseRestFetch(config, 'push_subscriptions', params, {method: 'GET'});
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return null;
    }
    const rows = (await res.json()) as PushSubRow[];
    if (!Array.isArray(rows)) return null;
    return rows.map((row) => ({
      id: row.id,
      requestId: row.request_id,
      siteUrl: row.site_url,
      subscription: row.subscription,
      createdAt: row.created_at,
    }));
  } catch {
    return null;
  }
}

export async function supabaseWritePushSubscriptions(
  entries: SupabasePushSubscriptionEntry[],
  env?: SupabaseEnvLike
): Promise<boolean> {
  const config = resolveSupabaseConfig(env);
  if (!config) return false;

  try {
    const current = await supabaseReadPushSubscriptions(env);
    const keepIds = new Set(entries.map((e) => e.id));
    if (current) {
      const removedIds = current.map((e) => e.id).filter((id) => !keepIds.has(id));
      if (removedIds.length > 0) {
        const delParams = new URLSearchParams({
          id: `in.(${removedIds.join(',')})`,
        });
        await supabaseRestFetch(config, 'push_subscriptions', delParams, {method: 'DELETE'});
      }
    }

    if (entries.length === 0) return true;

    const rows: PushSubRow[] = entries.map((e) => ({
      id: e.id,
      request_id: e.requestId,
      site_url: e.siteUrl,
      subscription: e.subscription,
      created_at: e.createdAt,
    }));
    const params = new URLSearchParams({on_conflict: 'id'});
    const res = await supabaseRestFetch(config, 'push_subscriptions', params, {
      method: 'POST',
      extraHeaders: {Prefer: 'resolution=merge-duplicates,return=minimal'},
      body: JSON.stringify(rows),
    });
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function supabaseReadAppConfig<T = unknown>(
  key: string,
  env?: SupabaseEnvLike
): Promise<T | null> {
  const config = resolveSupabaseConfig(env);
  if (!config) return null;

  try {
    const params = new URLSearchParams({
      select: 'value',
      key: `eq.${key}`,
      limit: '1',
    });
    const res = await supabaseRestFetch(config, 'app_config', params, {method: 'GET'});
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return null;
    }
    const rows = (await res.json()) as Array<{value?: T}>;
    if (!Array.isArray(rows) || rows.length === 0) return null;
    return rows[0].value ?? null;
  } catch {
    return null;
  }
}

export async function supabaseWriteAppConfig<T = unknown>(
  key: string,
  value: T,
  env?: SupabaseEnvLike
): Promise<boolean> {
  const config = resolveSupabaseConfig(env);
  if (!config) return false;

  try {
    const params = new URLSearchParams({on_conflict: 'key'});
    const res = await supabaseRestFetch(config, 'app_config', params, {
      method: 'POST',
      extraHeaders: {Prefer: 'resolution=merge-duplicates,return=minimal'},
      body: JSON.stringify([{key, value, updated_at: new Date().toISOString()}]),
    });
    if (!res.ok) {
      noteSupabaseError(res.status, await res.text().catch(() => ''), config);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
