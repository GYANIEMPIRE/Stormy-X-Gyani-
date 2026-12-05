import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import {createRequire} from 'node:module';
import path from 'node:path';
import express, {type NextFunction, type Request, type Response} from 'express';
import {createServer as createViteServer} from 'vite';
import type {PushSubscription as WebPushSubscription} from 'web-push';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof import('web-push');
import {
  REQUEST_STATUS_OPTIONS,
  TARGET_TYPE_OPTIONS,
  type ConversationMessage,
  type RequestCategory,
  type RequestStatus,
  type SupportRequestRecord,
  type TargetType,
} from './src/types/requests.ts';
import {
  checkSupabaseHealth,
  resolveSupabaseConfig,
  supabaseMarkClearedKeyboard,
  supabaseReadAppConfig,
  supabaseReadBotAdmins,
  supabaseReadBotUsers,
  supabaseReadClearedKeyboards,
  supabaseReadPushSubscriptions,
  supabaseReadRequests,
  supabaseWriteAppConfig,
  supabaseWriteBotAdmins,
  supabaseWriteBotUsers,
  supabaseWritePushSubscriptions,
  supabaseWriteRequests,
  type SupabaseDiagnostics,
} from './src/lib/supabaseStore.ts';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const REQUESTS_FILE = path.join(DATA_DIR, 'requests.json');
const ADMIN_AUTH_FILE = path.join(DATA_DIR, 'admin-auth.json');
const VAPID_KEYS_FILE = path.join(DATA_DIR, 'vapid.json');
const PUSH_SUBSCRIPTIONS_FILE = path.join(DATA_DIR, 'push-subscriptions.json');
const BOT_USERS_FILE = path.join(DATA_DIR, 'bot-users.json');
const BOT_ADMINS_FILE = path.join(DATA_DIR, 'bot-admins.json');

// Ephemeral in-memory signing secret fallback when SESSION_SECRET is not provided
const TOKEN_SIGNING_KEY =
  process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

interface VapidKeysStore {
  publicKey: string;
  privateKey: string;
}

interface StoredPushSubscription {
  id: string;
  requestId: string;
  siteUrl: string;
  subscription: WebPushSubscription;
  createdAt: string;
}

interface AdminAuthStore {
  salt: string;
  hash: string;
  claimedAt: string;
}

interface RateBucket {
  timestamps: number[];
}

const requestRateBuckets = new Map<string, RateBucket>();
const adminLoginRateBuckets = new Map<string, RateBucket>();
const recentIdempotencyKeys = new Map<string, {requestId: string; expiresAt: number}>();
const recentFingerprints = new Map<string, number>();

let writeChain: Promise<unknown> = Promise.resolve();

function withStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = writeChain.then(fn, fn);
  writeChain = next.catch(() => {});
  return next;
}

async function ensureDataDir(): Promise<void> {
  await fs.mkdir(DATA_DIR, {recursive: true});
}

async function readLocalRequestsFile(): Promise<SupportRequestRecord[]> {
  try {
    const raw = await fs.readFile(REQUESTS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SupportRequestRecord[]) : [];
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

async function readRequestsStore(): Promise<SupportRequestRecord[]> {
  if (resolveSupabaseConfig()) {
    const remote = await supabaseReadRequests();
    if (remote !== null) {
      if (remote.length === 0) {
        const local = await readLocalRequestsFile().catch(() => []);
        if (local.length > 0) {
          await supabaseWriteRequests(local);
          return local;
        }
      }
      return remote;
    }
  }
  return readLocalRequestsFile();
}

async function writeRequestsStore(records: SupportRequestRecord[]): Promise<void> {
  if (resolveSupabaseConfig()) {
    await supabaseWriteRequests(records);
  }
  await ensureDataDir();
  const tmpFile = `${REQUESTS_FILE}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(records, null, 2), 'utf8');
  await fs.rename(tmpFile, REQUESTS_FILE);
}

interface BotUserEntry {
  chatId: string;
  username?: string;
  firstName?: string;
  lastSeenAt: string;
}

async function readLocalBotUsersFile(): Promise<BotUserEntry[]> {
  try {
    const raw = await fs.readFile(BOT_USERS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BotUserEntry[]) : [];
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

async function readBotUsersStore(): Promise<BotUserEntry[]> {
  if (resolveSupabaseConfig()) {
    const remote = await supabaseReadBotUsers();
    if (remote !== null) {
      if (remote.length === 0) {
        const local = await readLocalBotUsersFile().catch(() => []);
        if (local.length > 0) {
          await supabaseWriteBotUsers(local);
          return local;
        }
      }
      return remote;
    }
  }
  return readLocalBotUsersFile();
}

async function writeBotUsersStore(users: BotUserEntry[]): Promise<void> {
  if (resolveSupabaseConfig()) {
    await supabaseWriteBotUsers(users);
  }
  await ensureDataDir();
  const tmpFile = `${BOT_USERS_FILE}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(users, null, 2), 'utf8');
  await fs.rename(tmpFile, BOT_USERS_FILE);
}

async function recordBotUserInteraction(chatId: string, from?: TelegramUser): Promise<void> {
  if (!chatId || !/^-?\d+$/.test(chatId)) return;
  const adminChatId = getAdminChatId();
  if (adminChatId && (chatId === adminChatId || (from?.id && String(from.id) === adminChatId))) {
    return;
  }
  const username = from?.username ? `@${sanitizeText(from.username, 64)}` : undefined;
  const firstName = from?.first_name ? sanitizeText(from.first_name, 80) : undefined;
  const nowIso = new Date().toISOString();

  try {
    await withStoreLock(async () => {
      const users = await readBotUsersStore();
      const idx = users.findIndex((u) => u.chatId === chatId);
      if (idx === -1) {
        users.push({chatId, username, firstName, lastSeenAt: nowIso});
      } else {
        users[idx] = {
          chatId,
          username: username || users[idx].username,
          firstName: firstName || users[idx].firstName,
          lastSeenAt: nowIso,
        };
      }
      await writeBotUsersStore(users);
    });
  } catch {
    // Non-fatal persistence error
  }
}

async function getAllBroadcastUserChatIds(): Promise<string[]> {
  const adminChatId = getAdminChatId();
  const [botUsers, records, clearedChats] = await Promise.all([
    readBotUsersStore(),
    readRequestsStore(),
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
  for (const chatId of clearedChats) {
    if (chatId) chatSet.add(String(chatId));
  }

  if (adminChatId) {
    chatSet.delete(adminChatId);
  }
  return Array.from(chatSet).filter((id) => /^-?\d+$/.test(id));
}

async function backfillBotUsersStore(): Promise<void> {
  const adminChatId = getAdminChatId();
  try {
    await withStoreLock(async () => {
      const [users, records, clearedChats] = await Promise.all([
        readBotUsersStore(),
        readRequestsStore(),
        readClearedKeyboardChats(),
      ]);
      const byChatId = new Map<string, BotUserEntry>();
      for (const u of users) {
        if (u.chatId) byChatId.set(u.chatId, u);
      }

      let changed = false;
      const nowIso = new Date().toISOString();

      for (const rec of records) {
        const ids = [rec.userChatId, rec.userTelegramId ? String(rec.userTelegramId) : ''].filter(
          (id): id is string => Boolean(id && /^-?\d+$/.test(id))
        );
        for (const id of ids) {
          if (adminChatId && id === adminChatId) continue;
          if (!byChatId.has(id)) {
            byChatId.set(id, {
              chatId: id,
              username: rec.userTelegramHandle || rec.telegramUsername,
              firstName: rec.userTelegramFirstName || rec.fullName,
              lastSeenAt: rec.submittedAt || nowIso,
            });
            changed = true;
          }
        }
      }

      for (const id of clearedChats) {
        if (!id || !/^-?\d+$/.test(id)) continue;
        if (adminChatId && id === adminChatId) continue;
        if (!byChatId.has(id)) {
          byChatId.set(id, {chatId: id, lastSeenAt: nowIso});
          changed = true;
        }
      }

      if (changed || users.length === 0) {
        await writeBotUsersStore(Array.from(byChatId.values()));
      }
    });
  } catch {
    // Non-fatal backfill error
  }
}

interface BotAdminEntry {
  chatId: string;
  addedBy: string;
  addedAt: string;
}

async function readLocalBotAdminsFile(): Promise<BotAdminEntry[]> {
  try {
    const raw = await fs.readFile(BOT_ADMINS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BotAdminEntry[]) : [];
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

async function readBotAdminsStore(): Promise<BotAdminEntry[]> {
  if (resolveSupabaseConfig()) {
    const remote = await supabaseReadBotAdmins();
    if (remote !== null) {
      if (remote.length === 0) {
        const local = await readLocalBotAdminsFile().catch(() => []);
        if (local.length > 0) {
          await supabaseWriteBotAdmins(local);
          return local;
        }
      }
      return remote;
    }
  }
  return readLocalBotAdminsFile();
}

async function writeBotAdminsStore(admins: BotAdminEntry[]): Promise<void> {
  if (resolveSupabaseConfig()) {
    await supabaseWriteBotAdmins(admins);
  }
  await ensureDataDir();
  const tmpFile = `${BOT_ADMINS_FILE}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(admins, null, 2), 'utf8');
  await fs.rename(tmpFile, BOT_ADMINS_FILE);
}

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

async function readLocalAdminAuthFile(): Promise<AdminAuthStore | null> {
  try {
    const raw = await fs.readFile(ADMIN_AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AdminAuthStore>;
    if (typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
      return parsed as AdminAuthStore;
    }
    return null;
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

async function readAdminAuthStore(): Promise<AdminAuthStore | null> {
  if (resolveSupabaseConfig()) {
    const remote = await supabaseReadAppConfig<Partial<AdminAuthStore>>('admin_auth');
    if (remote && typeof remote.salt === 'string' && typeof remote.hash === 'string') {
      return remote as AdminAuthStore;
    }
    const local = await readLocalAdminAuthFile().catch(() => null);
    if (local) {
      await supabaseWriteAppConfig('admin_auth', local);
      return local;
    }
  }
  return readLocalAdminAuthFile();
}

async function writeAdminAuthStore(store: AdminAuthStore): Promise<void> {
  if (resolveSupabaseConfig()) {
    await supabaseWriteAppConfig('admin_auth', store);
  }
  await ensureDataDir();
  const tmpFile = `${ADMIN_AUTH_FILE}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(store, null, 2), 'utf8');
  await fs.rename(tmpFile, ADMIN_AUTH_FILE);
}

let vapidInitPromise: Promise<VapidKeysStore> | null = null;
let pushWriteChain: Promise<unknown> = Promise.resolve();

function withPushStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = pushWriteChain.then(fn, fn);
  pushWriteChain = next.catch(() => {});
  return next;
}

async function ensureVapidKeys(): Promise<VapidKeysStore> {
  if (!vapidInitPromise) {
    vapidInitPromise = (async () => {
      if (resolveSupabaseConfig()) {
        const remoteKeys = await supabaseReadAppConfig<Partial<VapidKeysStore>>('vapid_keys');
        if (
          remoteKeys &&
          typeof remoteKeys.publicKey === 'string' &&
          typeof remoteKeys.privateKey === 'string'
        ) {
          const keys = {publicKey: remoteKeys.publicKey, privateKey: remoteKeys.privateKey};
          webpush.setVapidDetails('mailto:support@teamtornado.org', keys.publicKey, keys.privateKey);
          return keys;
        }
      }

      try {
        const raw = await fs.readFile(VAPID_KEYS_FILE, 'utf8');
        const parsed = JSON.parse(raw) as Partial<VapidKeysStore>;
        if (typeof parsed.publicKey === 'string' && typeof parsed.privateKey === 'string') {
          const keys = {publicKey: parsed.publicKey, privateKey: parsed.privateKey};
          if (resolveSupabaseConfig()) {
            await supabaseWriteAppConfig('vapid_keys', keys);
          }
          webpush.setVapidDetails('mailto:support@teamtornado.org', keys.publicKey, keys.privateKey);
          return keys;
        }
      } catch {
        // Generate fresh keys below
      }

      const generated = webpush.generateVAPIDKeys();
      const keys: VapidKeysStore = {
        publicKey: generated.publicKey,
        privateKey: generated.privateKey,
      };
      if (resolveSupabaseConfig()) {
        await supabaseWriteAppConfig('vapid_keys', keys);
      }
      await ensureDataDir();
      const tmpFile = `${VAPID_KEYS_FILE}.tmp`;
      await fs.writeFile(tmpFile, JSON.stringify(keys, null, 2), 'utf8');
      await fs.rename(tmpFile, VAPID_KEYS_FILE);
      webpush.setVapidDetails('mailto:support@teamtornado.org', keys.publicKey, keys.privateKey);
      return keys;
    })();
  }
  return vapidInitPromise;
}

async function readLocalPushSubscriptionsFile(): Promise<StoredPushSubscription[]> {
  try {
    const raw = await fs.readFile(PUSH_SUBSCRIPTIONS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredPushSubscription[]) : [];
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
      return [];
    }
    throw err;
  }
}

async function readPushSubscriptions(): Promise<StoredPushSubscription[]> {
  if (resolveSupabaseConfig()) {
    const remote = await supabaseReadPushSubscriptions();
    if (remote !== null) {
      return remote as StoredPushSubscription[];
    }
  }
  return readLocalPushSubscriptionsFile();
}

async function writePushSubscriptions(entries: StoredPushSubscription[]): Promise<void> {
  if (resolveSupabaseConfig()) {
    await supabaseWritePushSubscriptions(entries);
  }
  await ensureDataDir();
  const tmpFile = `${PUSH_SUBSCRIPTIONS_FILE}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(entries, null, 2), 'utf8');
  await fs.rename(tmpFile, PUSH_SUBSCRIPTIONS_FILE);
}

async function sendWebPushForRequest(
  record: SupportRequestRecord,
  variant: 'payment_done' | 'order_complete' = 'payment_done'
): Promise<void> {
  try {
    await ensureVapidKeys();
    const subscriptions = await readPushSubscriptions();
    const targets = subscriptions.filter((sub) => sub.requestId === record.requestId);
    if (targets.length === 0) return;

    const body =
      variant === 'order_complete'
        ? `Successfully Complete ✅ — Your order #${record.requestId} is now complete!`
        : 'Your request appeal has been successfully received. Our Team Tornado will review & Action';

    const staleEndpoints = new Set<string>();
    await Promise.all(
      targets.map(async (entry) => {
        const cleanSiteUrl =
          entry.siteUrl && entry.siteUrl.startsWith('http')
            ? entry.siteUrl.replace(/\/+$/, '')
            : '';
        const iconUrl = cleanSiteUrl ? `${cleanSiteUrl}/pwa-192x192.png` : '/pwa-192x192.png';
        try {
          await webpush.sendNotification(
            entry.subscription,
            JSON.stringify({
              title: 'Team Tornado',
              body,
              icon: iconUrl,
              url: entry.siteUrl || '/',
              requestId:
                variant === 'order_complete' ? `${record.requestId}-complete` : record.requestId,
            })
          );
        } catch (err: unknown) {
          const statusCode = (err as {statusCode?: number})?.statusCode;
          if (statusCode === 404 || statusCode === 410) {
            staleEndpoints.add(entry.subscription.endpoint);
          }
        }
      })
    );

    if (staleEndpoints.size > 0) {
      await withPushStoreLock(async () => {
        const latest = await readPushSubscriptions();
        const filtered = latest.filter((item) => !staleEndpoints.has(item.subscription.endpoint));
        await writePushSubscriptions(filtered);
      });
    }
  } catch {
    // Non-fatal Web Push error
  }
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function checkRateLimit(
  buckets: Map<string, RateBucket>,
  key: string,
  maxRequests: number,
  windowMs: number
): {allowed: boolean; retryAfterSec: number} {
  const now = Date.now();
  const cutoff = now - windowMs;
  const bucket = buckets.get(key) || {timestamps: []};
  bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0];
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, bucket);
    return {allowed: false, retryAfterSec};
  }

  bucket.timestamps.push(now);
  buckets.set(key, bucket);
  return {allowed: true, retryAfterSec: 0};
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
        return {
          valid: false,
          normalized: '',
          error: 'Please enter a valid Instagram username or profile link (e.g. https://instagram.com/username).',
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
          error: 'Please enter a valid Instagram profile link (https://instagram.com/username) or @username.',
        };
      }
      return {valid: true, normalized: url.toString()};
    } catch {
      return {
        valid: false,
        normalized: '',
        error: 'Please enter a valid Instagram profile link (https://instagram.com/username) or @username.',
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
      return {valid: false, normalized: '', error: 'Please include the specific channel or group path after t.me/.'};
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

const SUPPORT_BOT_USERNAME = 'HelpLine24x7bot';
const REQUEST_ID_REGEX = /^(REMOVAL|RECOVERY)-[0-9A-F]{10,16}$/;
const LEGACY_REQUEST_ID_REGEX = /^TT-(RMV|RCV)-[0-9A-F]{8,14}$/;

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
  const randomCode = crypto.randomBytes(4).toString('hex').toUpperCase();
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
      record.targetType === 'Account Username' ? '📋 <b>Account Details:</b>' : '💬 <b>Banned Message:</b>';
    lines.push(`${detailHeading} ${escapeTelegramHtml(record.bannedMessage)}`);
  } else if (!record.banReason) {
    lines.push(`📝 <b>Reason:</b> ${escapeTelegramHtml(record.reason)}`);
  }
  if (record.hasScreenshot) {
    lines.push(`📸 <b>Screenshot:</b> Attached below`);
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

function cleanEnvValue(value: string | undefined): string {
  return (value || '').trim().replace(/^['"]+|['"]+$/g, '');
}

function getAdminBotToken(): string {
  return cleanEnvValue(process.env.TELEGRAM_BOT_TOKEN);
}

function getSupportBotToken(): string {
  return cleanEnvValue(process.env.SUPPORT_BOT_TOKEN) || getAdminBotToken();
}

function getAdminChatId(): string {
  return cleanEnvValue(process.env.TELEGRAM_ADMIN_CHAT_ID);
}

async function callTelegramApi<T = unknown>(
  botToken: string,
  method: string,
  payload: Record<string, unknown>,
  timeoutMs = 10000,
  externalSignal?: AbortSignal
): Promise<{ok: boolean; result?: T; description?: string; errorCode?: number}> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const signal = externalSignal
    ? AbortSignal.any([controller.signal, externalSignal])
    : controller.signal;
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(payload),
      signal,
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
  } catch (err: unknown) {
    const description =
      err instanceof Error && err.name === 'AbortError'
        ? 'Telegram API request timed out.'
        : 'Unable to reach Telegram API from the server.';
    return {ok: false, description};
  } finally {
    clearTimeout(timeout);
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
    return {
      ok: false,
      error: 'Telegram Bot token or Chat ID is missing.',
    };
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
    return {
      ok: false,
      error: res.description || 'Telegram sendMessage failed.',
    };
  }
  return {ok: true};
}

async function sendTelegramAdminText(text: string): Promise<{ok: boolean; error?: string}> {
  const adminToken = getAdminBotToken();
  const adminChatId = getAdminChatId();
  if (!adminToken || !adminChatId) {
    return {
      ok: false,
      error:
        'Telegram Bot integration is not configured yet. Set TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID in Settings -> Secrets.',
    };
  }
  const primaryRes = await sendTelegramMessage(adminToken, adminChatId, text);
  const extraAdminIds = await getExtraBotAdminChatIds();
  if (extraAdminIds.length > 0) {
    void Promise.allSettled(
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
    // Fast path when both bots share the same token
    if (options.targetBotToken === options.sourceBotToken) {
      const directRes = await callTelegramApi(options.targetBotToken, method, {
        chat_id: options.targetChatId,
        [fieldName]: options.fileId,
        caption: safeCaption,
        parse_mode: 'HTML',
      });
      if (directRes.ok) return {ok: true};
    }

    // Cross-bot transfer: download from source bot via getFile, upload via multipart/form-data to target bot
    const fileMeta = await callTelegramApi<{file_path?: string}>(
      options.sourceBotToken,
      'getFile',
      {file_id: options.fileId},
      12000
    );
    const filePath = fileMeta.ok ? fileMeta.result?.file_path : undefined;
    if (!filePath) {
      return {
        ok: false,
        error: fileMeta.description || 'Failed to resolve Telegram file path.',
      };
    }

    const downloadRes = await fetch(
      `https://api.telegram.org/file/bot${options.sourceBotToken}/${filePath}`,
      {signal: AbortSignal.timeout(20000)}
    );
    if (!downloadRes.ok) {
      return {ok: false, error: `Failed to download media (HTTP ${downloadRes.status}).`};
    }

    const bytes = await downloadRes.arrayBuffer();
    const ext = path.extname(filePath) || (options.mediaKind === 'photo' ? '.jpg' : '.bin');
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
    return {
      ok: false,
      error: 'Telegram Admin Bot is not configured.',
    };
  }

  const primaryRes = await forwardTelegramMedia({
    ...options,
    targetBotToken: adminToken,
    targetChatId: adminChatId,
  });

  const extraAdminIds = await getExtraBotAdminChatIds();
  if (extraAdminIds.length > 0) {
    void Promise.allSettled(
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
    return {
      ok: false,
      error: 'Support Telegram Bot token is not configured on the server.',
    };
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

async function sendLocalPhotoToTelegramChat(
  botToken: string,
  chatId: string,
  relativePublicPath: string,
  caption: string,
  replyMarkup?: Record<string, unknown>
): Promise<{ok: boolean; error?: string}> {
  try {
    const absPath = path.join(process.cwd(), relativePublicPath.replace(/^\/+/, ''));
    const bytes = await fs.readFile(absPath);
    const ext = path.extname(absPath).toLowerCase();
    const mimeType = ext === '.png' ? 'image/png' : 'image/jpeg';
    const fileName = path.basename(absPath) || 'payment_qr.jpg';

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', caption.slice(0, 1020));
    form.append('parse_mode', 'HTML');
    if (replyMarkup) {
      form.append('reply_markup', JSON.stringify(replyMarkup));
    }
    form.append('photo', new Blob([bytes], {type: mimeType}), fileName);

    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(25000),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      description?: string;
    } | null;

    if (!res.ok || !data?.ok) {
      return {ok: false, error: data?.description || `Telegram sendPhoto failed (HTTP ${res.status}).`};
    }
    return {ok: true};
  } catch {
    return {ok: false, error: 'Failed to read or upload local photo.'};
  }
}

async function sendTelegramAdminPhotoBuffer(options: {
  bytes: Buffer;
  mimeType: string;
  fileName: string;
  caption: string;
}): Promise<{ok: boolean; error?: string}> {
  const botToken = getAdminBotToken();
  const adminChatId = getAdminChatId();
  if (!botToken || !adminChatId) {
    return {ok: false, error: 'Telegram Admin Bot is not configured.'};
  }

  const sendPhotoToChat = async (targetId: string): Promise<{ok: boolean; error?: string}> => {
    try {
      const form = new FormData();
      form.append('chat_id', targetId);
      form.append('caption', options.caption.slice(0, 1020));
      form.append('parse_mode', 'HTML');
      form.append(
        'photo',
        new Blob([new Uint8Array(options.bytes)], {type: options.mimeType}),
        options.fileName
      );

      const res = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(25000),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        description?: string;
      } | null;

      if (!res.ok || !data?.ok) {
        return {ok: false, error: data?.description || `HTTP ${res.status}`};
      }
      return {ok: true};
    } catch {
      return {ok: false, error: 'Failed to upload screenshot to Telegram Admin Bot.'};
    }
  };

  const primaryRes = await sendPhotoToChat(adminChatId);
  const extraAdminIds = await getExtraBotAdminChatIds();
  if (extraAdminIds.length > 0) {
    void Promise.allSettled(extraAdminIds.map((extraId) => sendPhotoToChat(extraId)));
  }
  return primaryRes;
}

async function sendTelegramAdminNotification(
  record: SupportRequestRecord
): Promise<{ok: boolean; error?: string}> {
  const botToken = getAdminBotToken();
  const adminChatId = getAdminChatId();

  if (!botToken || !adminChatId) {
    return {
      ok: false,
      error:
        'Telegram Bot integration is not configured yet. Set TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID in Settings -> Secrets.',
    };
  }

  const endpoint = `https://api.telegram.org/bot${botToken}/sendMessage`;
  const text = buildTelegramMessage(record);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        chat_id: adminChatId,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
      signal: controller.signal,
    });

    const data = (await response.json().catch(() => null)) as
      | {ok?: boolean; description?: string}
      | null;

    if (!response.ok || !data?.ok) {
      const description = data?.description || `HTTP ${response.status}`;
      const lowerDesc = description.toLowerCase();

      if (lowerDesc.includes('chat not found')) {
        const botUsername = await fetchTelegramBotUsername(botToken);
        const botHint = botUsername ? ` (${botUsername})` : '';
        return {
          ok: false,
          error: `Telegram chat not found. Open your Telegram bot${botHint}, press Start (/start), and confirm TELEGRAM_ADMIN_CHAT_ID matches your numeric Telegram user ID.`,
        };
      }

      if (lowerDesc.includes('unauthorized')) {
        return {
          ok: false,
          error:
            'Telegram Bot token was rejected (Unauthorized). Please check TELEGRAM_BOT_TOKEN in Settings -> Secrets.',
        };
      }

      if (lowerDesc.includes('bot was blocked')) {
        const botUsername = await fetchTelegramBotUsername(botToken);
        const botHint = botUsername ? ` (${botUsername})` : '';
        return {
          ok: false,
          error: `Your Telegram bot${botHint} is blocked by the admin account. Unblock it and send /start in Telegram.`,
        };
      }

      return {
        ok: false,
        error: `Telegram delivery failed (${description}). Your request was not finalized.`,
      };
    }

    const extraAdminIds = await getExtraBotAdminChatIds();
    if (extraAdminIds.length > 0) {
      void Promise.allSettled(
        extraAdminIds.map((extraId) => sendTelegramMessage(botToken, extraId, text))
      );
    }

    return {ok: true};
  } catch (err: unknown) {
    const message =
      err instanceof Error && err.name === 'AbortError'
        ? 'Telegram API request timed out.'
        : 'Unable to reach Telegram API from the server.';
    return {ok: false, error: `${message} Please try again shortly.`};
  } finally {
    clearTimeout(timeout);
  }
}

function appendConversationEntry(
  record: SupportRequestRecord,
  sender: ConversationMessage['sender'],
  text: string,
  action?: string
): ConversationMessage[] {
  const existing = Array.isArray(record.conversation) ? [...record.conversation] : [];
  existing.push({
    id: crypto.randomBytes(6).toString('hex'),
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

const CANCELLED_ORDER_RETENTION_MS = 24 * 60 * 60 * 1000;

function isCancelledOrderStatus(status: RequestStatus): boolean {
  return status === 'Cancelled' || status === 'Declined';
}

function isClosedOrderStatus(status: RequestStatus): boolean {
  return status === 'Resolved' || isCancelledOrderStatus(status);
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
    return {
      ok: false,
      statusCode: 500,
      error: 'Support Telegram Bot token is not configured on the server.',
    };
  }

  const lockedCheck = await withStoreLock(async () => {
    const records = await readRequestsStore();
    const record = records.find((r) => r.requestId === normalizedId);
    if (!record) {
      return {found: false as const};
    }
    if (!record.userChatId) {
      return {found: true as const, missingChat: true as const, record};
    }
    if (record.status === 'Cancelled' || record.status === 'Declined') {
      return {found: true as const, closed: true as const, record};
    }
    return {found: true as const, record};
  });

  if (!lockedCheck.found) {
    return {ok: false, statusCode: 404, error: 'Request ID not found.'};
  }
  if ('missingChat' in lockedCheck && lockedCheck.missingChat) {
    return {
      ok: false,
      statusCode: 409,
      error: 'User has not started @HelpLine24x7bot yet for this Request ID.',
    };
  }
  if ('closed' in lockedCheck && lockedCheck.closed) {
    return {
      ok: false,
      statusCode: 409,
      error: `Cannot send price quotation because this request is ${lockedCheck.record.status}.`,
    };
  }

  const targetRecord = lockedCheck.record;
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
    targetRecord.userChatId!,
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
      error: sendRes.error || 'Failed to deliver price quotation to the user on Telegram.',
    };
  }

  const updated = await withStoreLock(async () => {
    const records = await readRequestsStore();
    const idx = records.findIndex((r) => r.requestId === normalizedId);
    if (idx === -1) return null;

    const current = records[idx];
    const logSummary = adminMessage ? `Price: ${price} — ${adminMessage}` : `Price: ${price}`;
    const nextRecord: SupportRequestRecord = {
      ...current,
      priceQuote: price,
      priceMessage: adminMessage || undefined,
      priceSentAt: new Date().toISOString(),
      priceDecision: undefined,
      priceDecidedAt: undefined,
      status: 'Price Sent',
      conversation: appendConversationEntry(current, 'admin', logSummary, 'price_sent'),
    };
    records[idx] = nextRecord;
    await writeRequestsStore(records);
    return nextRecord;
  });

  if (!updated) {
    return {ok: false, statusCode: 404, error: 'Request record disappeared during update.'};
  }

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
    return {
      ok: false,
      statusCode: 500,
      error: 'Support Telegram Bot token is not configured on the server.',
    };
  }

  const records = await readRequestsStore();
  const record = records.find((r) => r.requestId === normalizedId);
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
      error: sendRes.error || 'Failed to deliver message to the user on Telegram.',
    };
  }

  const updated = await withStoreLock(async () => {
    const latest = await readRequestsStore();
    const idx = latest.findIndex((r) => r.requestId === normalizedId);
    if (idx === -1) return null;
    latest[idx] = {
      ...latest[idx],
      conversation: appendConversationEntry(latest[idx], 'admin', messageText, 'admin_reply'),
    };
    await writeRequestsStore(latest);
    return latest[idx];
  });

  if (!updated) {
    return {ok: false, statusCode: 404, error: 'Request not found.'};
  }

  return {ok: true, statusCode: 200, request: updated};
}

interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

function getTelegramUserFullName(user?: TelegramUser): string | undefined {
  if (!user) return undefined;
  const combined = [user.first_name, user.last_name]
    .filter((part): part is string => typeof part === 'string' && part.trim().length > 0)
    .join(' ');
  const cleaned = sanitizeText(combined, 120);
  return cleaned || undefined;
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

const processedTelegramUpdateIds = new Set<string>();
const recentAckedMediaGroups = new Set<string>();
const KEYBOARD_CLEANED_FILE = path.join(DATA_DIR, 'cleared-keyboards.json');
const clearedReplyKeyboardChats = new Set<string>();

async function readClearedKeyboardChats(): Promise<string[]> {
  if (resolveSupabaseConfig()) {
    const remote = await supabaseReadClearedKeyboards();
    if (remote !== null) {
      return remote;
    }
  }
  try {
    const raw = await fs.readFile(KEYBOARD_CLEANED_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function markKeyboardClearedChat(chatId: string): Promise<void> {
  clearedReplyKeyboardChats.add(chatId);
  if (resolveSupabaseConfig()) {
    await supabaseMarkClearedKeyboard(chatId);
  }
  try {
    await ensureDataDir();
    const raw = await fs.readFile(KEYBOARD_CLEANED_FILE, 'utf8').catch(() => '[]');
    const parsed = JSON.parse(raw);
    const existing = Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string')
      : [];
    if (!existing.includes(chatId)) {
      const next = [...existing, chatId];
      await fs.writeFile(KEYBOARD_CLEANED_FILE, JSON.stringify(next, null, 2), 'utf8');
    }
  } catch {
    // Non-fatal persistence error
  }
}

async function sendTemporaryTelegramMessage(
  botToken: string,
  chatId: string,
  text: string,
  deleteAfterMs = 2000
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
    const timer = setTimeout(() => {
      void callTelegramApi(botToken, 'deleteMessage', {
        chat_id: chatId,
        message_id: msgId,
      });
    }, deleteAfterMs);
    timer.unref?.();
  }
}

async function clearLegacyReplyKeyboardForChat(botToken: string, chatId: string): Promise<void> {
  if (!botToken || !chatId) return;
  const res = await callTelegramApi<{message_id?: number}>(botToken, 'sendMessage', {
    chat_id: chatId,
    text: '🔄',
    disable_notification: true,
    reply_markup: {remove_keyboard: true},
  });
  await markKeyboardClearedChat(chatId);
  const msgId = res.ok ? res.result?.message_id : undefined;
  if (typeof msgId === 'number') {
    const timer = setTimeout(() => {
      void callTelegramApi(botToken, 'deleteMessage', {
        chat_id: chatId,
        message_id: msgId,
      });
    }, 900);
    timer.unref?.();
  }
}

async function sweepLegacyReplyKeyboards(): Promise<void> {
  const supportToken = getSupportBotToken();
  if (!supportToken) return;
  try {
    const [records, alreadyCleared] = await Promise.all([
      readRequestsStore(),
      readClearedKeyboardChats(),
    ]);
    for (const id of alreadyCleared) {
      clearedReplyKeyboardChats.add(id);
    }
    const uniqueChats = Array.from(
      new Set(records.map((r) => r.userChatId).filter((id): id is string => Boolean(id)))
    );
    for (const chatId of uniqueChats) {
      if (!clearedReplyKeyboardChats.has(chatId)) {
        await clearLegacyReplyKeyboardForChat(supportToken, chatId);
      }
    }
  } catch {
    // Ignore sweep errors
  }
}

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

  return withStoreLock(async () => {
    const records = await readRequestsStore();
    let didLink = false;

    if (!isAuthorizedAdmin && (senderUsername || from?.id)) {
      for (let i = 0; i < records.length; i += 1) {
        const rec = records[i];
        const recUsername = rec.telegramUsername.replace(/^@/, '').trim().toLowerCase();
        const matchesUsername = Boolean(senderUsername && recUsername === senderUsername);
        const matchesTelegramId = Boolean(from?.id && rec.userTelegramId === from.id);
        if (!rec.userChatId && !isCancelledOrderStatus(rec.status) && (matchesUsername || matchesTelegramId)) {
          records[i] = {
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
            conversation: appendConversationEntry(
              rec,
              'user',
              actionLabel,
              'order_auto_link'
            ),
          };
          didLink = true;
        }
      }
    }

    if (didLink) {
      await writeRequestsStore(records);
    }

    const mine = records.filter((r) => r.userChatId === chatId);
    const open = mine.filter((r) => !isCancelledOrderStatus(r.status));
    return {userAllOrders: mine, openOrders: open};
  });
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

  const outcome = await withStoreLock(async () => {
    const records = await readRequestsStore();
    const idx = records.findIndex((r) => r.requestId === payload);
    if (idx === -1) return null;

    const current = records[idx];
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
    records[idx] = updated;
    await writeRequestsStore(records);
    return updated;
  });

  if (!outcome) {
    await sendTelegramMessage(
      supportToken,
      chatId,
      `⚠️ Request ID <code>#${escapeTelegramHtml(payload)}</code> was not found in our system. Please submit a request on the Team Tornado website first.`
    );
    return;
  }

  const baseSummary = buildUserWelcomeSummary(outcome);

  if (isCancelledOrderStatus(outcome.status)) {
    await sendTelegramMessage(
      supportToken,
      chatId,
      `❌ Request <code>#${escapeTelegramHtml(outcome.requestId)}</code> is cancelled and is not active.\n\nYou may submit a new request on our website anytime.`
    );
    return;
  }

  await sendOrderSummaryToChat(supportToken, chatId, outcome, false);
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

  // Confirmed by user / Waiting for Admin Price / awaiting Admin /Done -> stays Pending.. until /Done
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

async function handleTelegramMyOrderCommand(
  botToken: string,
  msg: TelegramMessage,
  rawArgs: string,
  isAuthorizedAdmin: boolean
): Promise<void> {
  const chatId = String(msg.chat.id);
  const trimmed = rawArgs.trim();

  // If no Request ID was provided after /myoder, show all non-cancelled orders (current + old)
  // Orders remain accessible anytime via /myoder or /start until Cancelled/Declined.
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

    const latestOrder = openOrders[0];
    await sendOrderSummaryToChat(
      botToken,
      chatId,
      latestOrder,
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

  const lookup = await withStoreLock(async () => {
    const records = await readRequestsStore();
    const idx = records.findIndex((r) => r.requestId === extracted);
    if (idx === -1) return {kind: 'not_found' as const};

    const current = records[idx];
    if (current.userChatId && String(current.userChatId) !== chatId && !isAuthorizedAdmin) {
      return {kind: 'owned_by_other' as const};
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
    records[idx] = updated;
    await writeRequestsStore(records);
    return {kind: 'found' as const, record: updated};
  });

  if (lookup.kind === 'not_found') {
    await sendTelegramMessage(
      botToken,
      chatId,
      `⚠️ Request Order <code>#${escapeTelegramHtml(extracted)}</code> was not found in our system.`
    );
    return;
  }

  if (lookup.kind === 'owned_by_other') {
    await sendTelegramMessage(
      botToken,
      chatId,
      `⚠️ Request Order <code>#${escapeTelegramHtml(extracted)}</code> is already linked to another Telegram account.`
    );
    return;
  }

  if (!isAuthorizedAdmin && isCancelledOrderStatus(lookup.record.status)) {
    const {openOrders} = await loadAndLinkUserOrders(chatId, msg.from, false, 'cancelled_lookup');
    const activeHint =
      openOrders.length > 0
        ? `\n\n📦 You have an active order (<code>#${escapeTelegramHtml(openOrders[0].requestId)}</code>). Send that Request ID or tap <code>/myoder</code> to view it.`
        : '\n\nSubmit a new request on our website anytime if you want to start a fresh order.';
    await sendTelegramMessage(
      botToken,
      chatId,
      `❌ Request <code>#${escapeTelegramHtml(lookup.record.requestId)}</code> is cancelled and is not active.${activeHint}`
    );
    return;
  }

  await sendOrderSummaryToChat(botToken, chatId, lookup.record, isAuthorizedAdmin);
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
  const records = await readRequestsStore();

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
  const senderUsername = msg.from?.username
    ? sanitizeText(msg.from.username, 64).replace(/^@/, '').toLowerCase()
    : '';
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

  const outcome = await withStoreLock(async () => {
    const records = await readRequestsStore();

    if (!isAuthorizedAdmin && senderUsername) {
      for (let i = 0; i < records.length; i += 1) {
        const rec = records[i];
        const recUsername = rec.telegramUsername.replace(/^@/, '').trim().toLowerCase();
        if (!rec.userChatId && !isCancelledOrderStatus(rec.status) && recUsername === senderUsername) {
          records[i] = {
            ...rec,
            userChatId: chatId,
            userTelegramId: msg.from?.id,
            userTelegramFirstName: msg.from?.first_name
              ? sanitizeText(msg.from.first_name, 80)
              : rec.userTelegramFirstName,
            userTelegramFullName: tgFullName || rec.userTelegramFullName,
            userTelegramHandle: `@${sanitizeText(msg.from!.username!, 64)}`,
          };
        }
      }
    }

    let idx = -1;
    if (targetRequestId) {
      idx = records.findIndex((r) => r.requestId === targetRequestId);
      if (idx === -1) return {kind: 'not_found' as const};
      const current = records[idx];
      if (current.userChatId && current.userChatId !== chatId && !isAuthorizedAdmin) {
        return {kind: 'owned_by_other' as const};
      }
      if (isCancelledOrderStatus(current.status)) {
        return {kind: 'already_cancelled' as const, record: current};
      }
    } else {
      idx = records.findIndex(
        (r) => r.userChatId === chatId && !isCancelledOrderStatus(r.status)
      );
      if (idx === -1) {
        return {kind: 'no_open_order' as const};
      }
    }

    const current = records[idx];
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
    records[idx] = updated;
    await writeRequestsStore(records);

    const remainingOpen = records.filter(
      (r) => r.userChatId === chatId && !isCancelledOrderStatus(r.status)
    );
    return {kind: 'cancelled' as const, record: updated, remainingOpen};
  });

  if (outcome.kind === 'not_found') {
    await sendTelegramMessage(
      botToken,
      chatId,
      `⚠️ Request Order <code>#${escapeTelegramHtml(targetRequestId || '')}</code> was not found in our system.`
    );
    return;
  }

  if (outcome.kind === 'owned_by_other') {
    await sendTelegramMessage(
      botToken,
      chatId,
      `⚠️ Request Order <code>#${escapeTelegramHtml(targetRequestId || '')}</code> belongs to another Telegram account.`
    );
    return;
  }

  if (outcome.kind === 'already_cancelled') {
    await sendTelegramMessage(
      botToken,
      chatId,
      `ℹ️ Request Order <code>#${escapeTelegramHtml(outcome.record.requestId)}</code> is already <b>${escapeTelegramHtml(outcome.record.status)}</b>.`
    );
    return;
  }

  if (outcome.kind === 'no_open_order') {
    await sendTelegramMessage(
      botToken,
      chatId,
      'ℹ️ You currently have no active order to cancel.\n\nIf your order has a specific Request ID, send:\n<code>/OrderCancel #REMOVAL-0612DC936EB8</code>'
    );
    return;
  }

  const rec = outcome.record;
  const typeLabel = formatTypeLabel(rec.requestType);
  const remainingNote =
    outcome.remainingOpen.length > 0
      ? `\n\n📦 You still have <b>${outcome.remainingOpen.length}</b> other order(s). Send <code>/myoder</code> to view or <code>/OrderCancel #REQUEST_ID</code> to cancel another.`
      : '';

  await sendTelegramMessage(
    botToken,
    chatId,
    `❌ Your <b>${typeLabel} request</b> (<code>#${escapeTelegramHtml(rec.requestId)}</code>) has been cancelled successfully.${remainingNote}`
  );

  const displayName = rec.userTelegramFullName || rec.userTelegramFirstName || rec.fullName;
  const displayUsername =
    rec.userTelegramHandle || (rec.userTelegramId ? 'Not set' : rec.telegramUsername);

  await sendTelegramAdminText(
    `🚫 <b>USER CANCELLED REQUEST (/OrderCancel)</b>\n\n🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(rec.requestId)}</code>\n📂 <b>Type:</b> ${typeLabel}\n👤 <b>Name:</b> ${escapeTelegramHtml(displayName)} (${escapeTelegramHtml(displayUsername)})`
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

  if (action === 'confirm_yes' || action === 'confirm_no') {
    const result = await withStoreLock(async () => {
      const records = await readRequestsStore();
      const idx = records.findIndex((r) => r.requestId === requestId);
      if (idx === -1) return {kind: 'not_found' as const};

      const current = records[idx];
      if (current.userChatId && current.userChatId !== chatId) {
        return {kind: 'unauthorized' as const};
      }

      if (
        current.userConfirmedStart !== undefined ||
        current.status !== 'Pending'
      ) {
        return {kind: 'duplicate' as const, record: current};
      }

      const nextStatus: RequestStatus =
        action === 'confirm_yes' ? 'Waiting for Admin Price' : 'Cancelled';
      const userActionText = action === 'confirm_yes' ? 'Clicked YES' : 'Clicked NO';

      const tgFullName = getTelegramUserFullName(query.from);
      const updated: SupportRequestRecord = {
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

      records[idx] = updated;
      await writeRequestsStore(records);
      return {kind: 'updated' as const, record: updated};
    });

    if (result.kind === 'not_found') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Request ID not found.',
      });
      return;
    }

    if (result.kind === 'unauthorized') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'This request belongs to another Telegram chat.',
        show_alert: true,
      });
      return;
    }

    if (query.message?.message_id) {
      await callTelegramApi(supportToken, 'editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: query.message.message_id,
        reply_markup: {inline_keyboard: []},
      });
    }

    if (result.kind === 'duplicate') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: `Already recorded (${result.record.status}).`,
      });
      return;
    }

    const rec = result.record;
    const typeLabel = formatTypeLabel(rec.requestType);

    if (action === 'confirm_yes') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Request confirmed!',
      });

      const userReply = `✅ Thank you! Your <b>${typeLabel} request</b> (<code>#${escapeTelegramHtml(rec.requestId)}</code>) has been confirmed.\n\n⏳ <b>Status:</b> Waiting for Admin Price\nOur support team has been notified and will send your custom price quotation here shortly.`;
      await sendTelegramMessage(supportToken, chatId, userReply);

      await withStoreLock(async () => {
        const records = await readRequestsStore();
        const idx = records.findIndex((r) => r.requestId === rec.requestId);
        if (idx !== -1) {
          records[idx] = {
            ...records[idx],
            conversation: appendConversationEntry(
              records[idx],
              'system',
              'Confirmed request. Status set to Waiting for Admin Price.',
              'waiting_for_admin_price'
            ),
          };
          await writeRequestsStore(records);
        }
      });

      const tgFullName = rec.userTelegramFullName || rec.userTelegramFirstName || rec.fullName;
      const tgUsername = rec.userTelegramHandle || (rec.userTelegramId ? 'Not set' : rec.telegramUsername);

      const adminAlert = [
        `✅ <b>USER CONFIRMED — WAITING FOR ADMIN PRICE</b>`,
        '',
        `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(rec.requestId)}</code>`,
        `📂 <b>Request Type:</b> ${typeLabel} Request`,
        `👤 <b>Full Name:</b> ${escapeTelegramHtml(tgFullName)}`,
        `🆔 <b>Username:</b> ${escapeTelegramHtml(tgUsername)}`,
        `💬 <b>Chat ID:</b> <code>${escapeTelegramHtml(chatId)}</code>`,
        `🎯 <b>Target Type:</b> ${escapeTelegramHtml(rec.targetType)}`,
        `🔗 <b>Target:</b> ${escapeTelegramHtml(rec.targetValue)}`,
        `📝 <b>Reason:</b> ${escapeTelegramHtml(rec.reason)}`,
        `⏳ <b>Status:</b> Waiting for Admin Price`,
        '',
        `💡 Reply with price using:`,
        `<code>/Reply${escapeTelegramHtml(rec.requestId)}\nPrice : 50$</code>`,
        '',
        `💬 Or send any custom message:`,
        `<code>/Reply Your custom message</code>`,
      ].join('\n');

      await sendTelegramAdminText(adminAlert);
    } else {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Request cancelled.',
      });

      const cancelMsg = `Your <b>${typeLabel} request</b> (<code>#${escapeTelegramHtml(rec.requestId)}</code>) has been cancelled politely as requested.\n\nIf you need help again anytime, you can submit a fresh request on the Team Tornado website.`;
      await sendTelegramMessage(supportToken, chatId, cancelMsg);

      await withStoreLock(async () => {
        const records = await readRequestsStore();
        const idx = records.findIndex((r) => r.requestId === rec.requestId);
        if (idx !== -1) {
          records[idx] = {
            ...records[idx],
            conversation: appendConversationEntry(
              records[idx],
              'system',
              'Request cancelled by user.',
              'cancelled_by_user'
            ),
          };
          await writeRequestsStore(records);
        }
      });

      await sendTelegramAdminText(
        `🚫 <b>USER CANCELLED REQUEST</b>\n\n🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(rec.requestId)}</code>\n📂 <b>Type:</b> ${typeLabel}\n👤 <b>Name:</b> ${escapeTelegramHtml(rec.fullName)} (${escapeTelegramHtml(rec.telegramUsername)})`
      );
    }
    return;
  }

  if (action === 'price_proceed' || action === 'price_cancel') {
    const result = await withStoreLock(async () => {
      const records = await readRequestsStore();
      const idx = records.findIndex((r) => r.requestId === requestId);
      if (idx === -1) return {kind: 'not_found' as const};

      const current = records[idx];
      if (current.userChatId && current.userChatId !== chatId) {
        return {kind: 'unauthorized' as const};
      }

      if (
        current.priceDecision !== undefined ||
        current.status === 'Confirmed' ||
        current.status === 'Cancelled'
      ) {
        return {kind: 'duplicate' as const, record: current};
      }

      const decision = action === 'price_proceed' ? 'proceed' : 'cancel';
      const nextStatus: RequestStatus =
        decision === 'proceed' ? 'Confirmed' : 'Cancelled';
      const userActionText =
        decision === 'proceed' ? 'Clicked YES, PROCEED' : 'Clicked NO, CANCEL';

      const nowIso = new Date().toISOString();
      const updated: SupportRequestRecord = {
        ...current,
        priceDecision: decision,
        priceDecidedAt: nowIso,
        status: nextStatus,
        cancelledAt: nextStatus === 'Cancelled' ? nowIso : undefined,
        conversation: appendConversationEntry(current, 'user', userActionText, action),
      };

      records[idx] = updated;
      await writeRequestsStore(records);
      return {kind: 'updated' as const, record: updated};
    });

    if (result.kind === 'not_found') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Request ID not found.',
      });
      return;
    }

    if (result.kind === 'unauthorized') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'This request belongs to another Telegram chat.',
        show_alert: true,
      });
      return;
    }

    if (query.message?.message_id) {
      await callTelegramApi(supportToken, 'editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: query.message.message_id,
        reply_markup: {inline_keyboard: []},
      });
    }

    if (result.kind === 'duplicate') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: `Response already recorded (${result.record.status}).`,
      });
      return;
    }

    const rec = result.record;
    const typeLabel = formatTypeLabel(rec.requestType);

    if (action === 'price_proceed') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Confirmed! Proceeding with request.',
      });

      await sendTelegramMessage(
        supportToken,
        chatId,
        `✅ <b>Price Confirmed!</b>\n\nThank you for confirming <b>${escapeTelegramHtml(rec.priceQuote || '')}</b> for Request ID <code>#${escapeTelegramHtml(rec.requestId)}</code>.\n⏳ <b>Order Status:</b> Pending..\n\nOnce Admin verifies and marks your order with <code>/Done</code>, it will move to <b>Processing</b>.`
      );

      await withStoreLock(async () => {
        const records = await readRequestsStore();
        const idx = records.findIndex((r) => r.requestId === rec.requestId);
        if (idx !== -1) {
          records[idx] = {
            ...records[idx],
            conversation: appendConversationEntry(
              records[idx],
              'system',
              `User accepted service price (${rec.priceQuote || ''}). Status set to Confirmed.`,
              'price_accepted'
            ),
          };
          await writeRequestsStore(records);
        }
      });

      await sendTelegramAdminText(
        [
          `🎉 <b>USER ACCEPTED PRICE — YES, PROCEED</b>`,
          '',
          `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(rec.requestId)}</code>`,
          `📂 <b>Request Type:</b> ${typeLabel} Request`,
          `💰 <b>Agreed Price:</b> ${escapeTelegramHtml(rec.priceQuote || 'N/A')}`,
          `👤 <b>Full Name:</b> ${escapeTelegramHtml(rec.fullName)}`,
          `💬 <b>Username:</b> ${escapeTelegramHtml(rec.telegramUsername)}`,
          `🔗 <b>Target:</b> ${escapeTelegramHtml(rec.targetValue)}`,
        ].join('\n')
      );
    } else {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Request cancelled.',
      });

      await sendTelegramMessage(
        supportToken,
        chatId,
        `Your <b>${typeLabel} request</b> (<code>#${escapeTelegramHtml(rec.requestId)}</code>) has been cancelled as requested.\n\nThank you for contacting Team Tornado Support.`
      );

      await withStoreLock(async () => {
        const records = await readRequestsStore();
        const idx = records.findIndex((r) => r.requestId === rec.requestId);
        if (idx !== -1) {
          records[idx] = {
            ...records[idx],
            conversation: appendConversationEntry(
              records[idx],
              'system',
              'User declined service price. Request cancelled.',
              'price_declined'
            ),
          };
          await writeRequestsStore(records);
        }
      });

      await sendTelegramAdminText(
        [
          `❌ <b>USER DECLINED PRICE — NO, CANCEL</b>`,
          '',
          `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(rec.requestId)}</code>`,
          `📂 <b>Request Type:</b> ${typeLabel} Request`,
          `💰 <b>Quoted Price:</b> ${escapeTelegramHtml(rec.priceQuote || 'N/A')}`,
          `👤 <b>Full Name:</b> ${escapeTelegramHtml(rec.fullName)}`,
          `💬 <b>Username:</b> ${escapeTelegramHtml(rec.telegramUsername)}`,
        ].join('\n')
      );
    }
    return;
  }

  if (action === 'user_cancel') {
    const result = await withStoreLock(async () => {
      const records = await readRequestsStore();
      const idx = records.findIndex((r) => r.requestId === requestId);
      if (idx === -1) return {kind: 'not_found' as const};

      const current = records[idx];
      if (current.userChatId && current.userChatId !== chatId) {
        return {kind: 'unauthorized' as const};
      }

      if (isCancelledOrderStatus(current.status)) {
        return {kind: 'duplicate' as const, record: current};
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
      records[idx] = updated;
      await writeRequestsStore(records);
      return {kind: 'updated' as const, record: updated};
    });

    if (result.kind === 'not_found') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Request ID not found.',
      });
      return;
    }

    if (result.kind === 'unauthorized') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'This request belongs to another Telegram chat.',
        show_alert: true,
      });
      return;
    }

    if (query.message?.message_id) {
      await callTelegramApi(supportToken, 'editMessageReplyMarkup', {
        chat_id: chatId,
        message_id: query.message.message_id,
        reply_markup: {inline_keyboard: []},
      });
    }

    if (result.kind === 'duplicate') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: `Request already closed (${result.record.status}).`,
      });
      return;
    }

    const rec = result.record;
    const typeLabel = formatTypeLabel(rec.requestType);

    await callTelegramApi(supportToken, 'answerCallbackQuery', {
      callback_query_id: query.id,
      text: 'Request cancelled.',
    });

    await sendTelegramMessage(
      supportToken,
      chatId,
      `❌ Your <b>${typeLabel} request</b> (<code>#${escapeTelegramHtml(rec.requestId)}</code>) has been cancelled as requested.\n\nIf you need help again anytime, you can submit a new request on the Team Tornado website.`
    );

    const tgFullName = rec.userTelegramFullName || rec.userTelegramFirstName || rec.fullName;
    const tgUsername = rec.userTelegramHandle || (rec.userTelegramId ? 'Not set' : rec.telegramUsername);

    await sendTelegramAdminText(
      `🚫 <b>USER CANCELLED REQUEST</b>\n\n🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(rec.requestId)}</code>\n📂 <b>Type:</b> ${typeLabel}\n👤 <b>Name:</b> ${escapeTelegramHtml(tgFullName)} (${escapeTelegramHtml(tgUsername)})`
    );
    return;
  }

  if (action === 'payqr_bep20' || action === 'payqr_trc20' || action === 'payqr_binance') {
    const records = await readRequestsStore();
    const record = records.find((r) => r.requestId === requestId);
    if (!record) {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'Request ID not found.',
      });
      return;
    }
    if (record.userChatId && record.userChatId !== chatId) {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'This request belongs to another Telegram chat.',
        show_alert: true,
      });
      return;
    }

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

      const bep20Caption = [
        '🟡 <b>USDT (BEP20)</b>',
        '',
        '•Address:',
        '<code>0x7f7fc7105b11a4c509feec03e7822e58a5e4d20d</code>',
        '',
        '⚠️ Send Only BEP20 (BSC) Network.',
        '',
        'Please send a screenshot after Payment.',
      ].join('\n');

      const photoRes = await sendLocalPhotoToTelegramChat(
        supportToken,
        chatId,
        'public/assets/aistudio/IMG_20261130_105618_370_68acef22.jpg',
        bep20Caption,
        paymentIssueReplyMarkup
      );

      if (!photoRes.ok) {
        await sendTelegramMessage(supportToken, chatId, bep20Caption, {
          reply_markup: paymentIssueReplyMarkup,
        });
      }

      await withStoreLock(async () => {
        const latest = await readRequestsStore();
        const idx = latest.findIndex((r) => r.requestId === record.requestId);
        if (idx !== -1) {
          latest[idx] = {
            ...latest[idx],
            conversation: appendConversationEntry(
              latest[idx],
              'user',
              'Selected BEP 20 payment option.',
              'payqr_bep20'
            ),
          };
          await writeRequestsStore(latest);
        }
      });
      return;
    }

    if (action === 'payqr_trc20') {
      await callTelegramApi(supportToken, 'answerCallbackQuery', {
        callback_query_id: query.id,
        text: 'USDT (TRC20) details sent!',
      });

      const trc20Caption = [
        '🔵 <b>USDT (TRC20)</b>',
        '',
        '• Address:',
        '<code>TWSLtfrcKjzPXvADkhCbK8VbJvDgfsu1hJ</code>',
        '',
        '⚠️ Send Only TRC20 (TRON) Network',
        '',
        'Please send a screenshot after Payment.',
      ].join('\n');

      const photoRes = await sendLocalPhotoToTelegramChat(
        supportToken,
        chatId,
        'public/assets/aistudio/IMG_20261130_110928_658_05d2abe9.jpg',
        trc20Caption,
        paymentIssueReplyMarkup
      );

      if (!photoRes.ok) {
        await sendTelegramMessage(supportToken, chatId, trc20Caption, {
          reply_markup: paymentIssueReplyMarkup,
        });
      }

      await withStoreLock(async () => {
        const latest = await readRequestsStore();
        const idx = latest.findIndex((r) => r.requestId === record.requestId);
        if (idx !== -1) {
          latest[idx] = {
            ...latest[idx],
            conversation: appendConversationEntry(
              latest[idx],
              'user',
              'Selected TRC 20 payment option.',
              'payqr_trc20'
            ),
          };
          await writeRequestsStore(latest);
        }
      });
      return;
    }

    await callTelegramApi(supportToken, 'answerCallbackQuery', {
      callback_query_id: query.id,
      text: 'Binance Pay ID details sent!',
    });

    const binanceCaption = [
      '🟨 <b>Binance Pay ID</b>',
      '',
      'BINANCE 🆔',
      '<code>1071306631</code>',
      '',
      'Please send a screenshot after Payment.',
    ].join('\n');

    const photoRes = await sendLocalPhotoToTelegramChat(
      supportToken,
      chatId,
      'public/assets/aistudio/IMG_20261130_111305_281_38b75e99.jpg',
      binanceCaption,
      paymentIssueReplyMarkup
    );

    if (!photoRes.ok) {
      await sendTelegramMessage(supportToken, chatId, binanceCaption, {
        reply_markup: paymentIssueReplyMarkup,
      });
    }

    await withStoreLock(async () => {
      const latest = await readRequestsStore();
      const idx = latest.findIndex((r) => r.requestId === record.requestId);
      if (idx !== -1) {
        latest[idx] = {
          ...latest[idx],
          conversation: appendConversationEntry(
            latest[idx],
            'user',
            'Selected BINANCE ID payment option.',
            'payqr_binance'
          ),
        };
        await writeRequestsStore(latest);
      }
    });
    return;
  }

  await callTelegramApi(supportToken, 'answerCallbackQuery', {
    callback_query_id: query.id,
    text: 'Unsupported action.',
  });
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
    await sendTelegramMessage(
      replyBotToken,
      adminReplyChatId,
      '⚠️ Support bot token is not configured.'
    );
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

    if (res.ok) {
      sentCount += 1;
    } else {
      failedCount += 1;
    }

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
  const records = await readRequestsStore();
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
  const records = await readRequestsStore();
  const linked = records.filter((r) => Boolean(r.userChatId));
  if (linked.length === 0) return null;

  if (stage === 'in_review') {
    const processingOrder = linked.find(
      (r) => isOrderProcessing(r)
    );
    if (processingOrder) return processingOrder.requestId;
  } else {
    const inReviewOrder = linked.find((r) => isOrderInTelegramReview(r));
    if (inReviewOrder) return inReviewOrder.requestId;

    const processingOrder = linked.find((r) => isOrderProcessing(r));
    if (processingOrder) return processingOrder.requestId;
  }

  return resolveDefaultAdminReplyRequestId();
}

async function processTelegramUpdate(
  update: TelegramUpdate,
  sourceBot: 'support' | 'admin' = 'support'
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
    if (
      sourceBot === 'support' &&
      update.my_chat_member.chat?.type === 'private'
    ) {
      const memberStatus = update.my_chat_member.new_chat_member?.status;
      if (
        memberStatus === 'member' ||
        memberStatus === 'administrator' ||
        memberStatus === 'restricted'
      ) {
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
  const {isBotAdmin: isAuthorizedAdmin, isOwnerAdmin} = await resolveBotAdminStatus(
    chatId,
    fromId
  );

  // If this came from the dedicated Admin Notification Bot and sender is not the authorized admin, ignore
  if (sourceBot === 'admin' && !isAuthorizedAdmin) {
    return;
  }

  if (sourceBot === 'support' && !isAuthorizedAdmin) {
    await recordBotUserInteraction(chatId, msg.from);
  }

  // Silently clear any old pinned ReplyKeyboard button if user tapped it or interacts with support bot
  if (sourceBot === 'support' && !isAuthorizedAdmin) {
    if (msg.contact || msg.text?.trim() === '📱 Verify Country (Share Contact)') {
      await clearLegacyReplyKeyboardForChat(replyBotToken, chatId);
      return;
    }
    if (!clearedReplyKeyboardChats.has(chatId)) {
      await clearLegacyReplyKeyboardForChat(replyBotToken, chatId);
    }
  }

  // Forward user photos (and image documents) sent on support bot to Admin
  const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
  const isImageDocument = Boolean(
    msg.document?.file_id && msg.document.mime_type?.toLowerCase().startsWith('image/')
  );
  if (sourceBot === 'support' && !isAuthorizedAdmin && (hasPhoto || isImageDocument)) {
    const cleanCaption = sanitizeText(msg.caption || '', 400);
    const tgFullName = getTelegramUserFullName(msg.from);
    const tgHandle = msg.from?.username
      ? `@${sanitizeText(msg.from.username, 64)}`
      : undefined;
    const senderUsername = msg.from?.username
      ? sanitizeText(msg.from.username, 64).replace(/^@/, '').toLowerCase()
      : '';
    const logEntryText = cleanCaption ? `[Photo] ${cleanCaption}` : '[Photo]';

    const linkedRecord = await withStoreLock(async () => {
      const records = await readRequestsStore();
      let targetIdx = records.findIndex(
        (r) =>
          r.userChatId === chatId &&
          r.status !== 'Cancelled' &&
          r.status !== 'Declined' &&
          r.status !== 'Resolved'
      );
      if (targetIdx === -1) {
        targetIdx = records.findIndex((r) => r.userChatId === chatId);
      }
      if (targetIdx === -1 && senderUsername) {
        targetIdx = records.findIndex(
          (r) =>
            !r.userChatId &&
            !isCancelledOrderStatus(r.status) &&
            r.telegramUsername.replace(/^@/, '').trim().toLowerCase() === senderUsername
        );
      }
      if (targetIdx === -1) return null;

      const current = records[targetIdx];
      records[targetIdx] = {
        ...current,
        userChatId: current.userChatId || chatId,
        userTelegramId: msg.from?.id ?? current.userTelegramId,
        userTelegramFirstName: msg.from?.first_name
          ? sanitizeText(msg.from.first_name, 80)
          : current.userTelegramFirstName,
        userTelegramFullName: tgFullName || current.userTelegramFullName,
        userTelegramHandle: tgHandle || current.userTelegramHandle,
        conversation: appendConversationEntry(current, 'user', logEntryText, 'user_photo'),
      };
      await writeRequestsStore(records);
      return records[targetIdx];
    });

    if (!linkedRecord) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        'Please send <code>/myoder</code> or start the bot from your website receipt link so we can link your photo to a Request ID.'
      );
      return;
    }

    const displayFullName =
      linkedRecord.userTelegramFullName ||
      linkedRecord.userTelegramFirstName ||
      linkedRecord.fullName;
    const displayUsername =
      linkedRecord.userTelegramHandle ||
      (linkedRecord.userTelegramId ? 'Not set' : linkedRecord.telegramUsername);

    const captionLines = [
      `📸 <b>USER PHOTO</b>`,
      `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(linkedRecord.requestId)}</code>`,
      `👤 <b>Full Name:</b> ${escapeTelegramHtml(displayFullName)}`,
      `🆔 <b>Username:</b> ${escapeTelegramHtml(displayUsername)}`,
      `💬 <b>Chat ID:</b> <code>${escapeTelegramHtml(chatId)}</code>`,
    ];
    if (cleanCaption) {
      captionLines.push('', `💬 <b>Caption:</b>`, escapeTelegramHtml(cleanCaption));
    }
    captionLines.push(
      '',
      `Reply: <code>/Reply${escapeTelegramHtml(linkedRecord.requestId)} Your message</code>`,
      `Or price: <code>/Reply${escapeTelegramHtml(linkedRecord.requestId)}\nPrice : 50$</code>`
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
        ? sendTemporaryTelegramMessage(replyBotToken, chatId, 'Your message received ✅', 2000)
        : Promise.resolve(),
      forwardPromise,
    ]);
    return;
  }

  // Forward Admin photos (and image documents) directly to the user on @HelpLine24x7bot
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

    let targetRequestId =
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

    const records = await readRequestsStore();
    const targetRecord = records.find((r) => r.requestId === targetRequestId);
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
    await withStoreLock(async () => {
      const latest = await readRequestsStore();
      const idx = latest.findIndex((r) => r.requestId === targetRecord.requestId);
      if (idx !== -1) {
        latest[idx] = {
          ...latest[idx],
          conversation: appendConversationEntry(latest[idx], 'admin', logText, 'admin_photo'),
        };
        await writeRequestsStore(latest);
      }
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

  // Step 1: /start <RequestID>
  if (/^\/start(?:\b|@)/i.test(text)) {
    if (sourceBot === 'admin') {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '👋 <b>Team Tornado Admin Bot</b> is active.\n\nUse <code>/ReplyREMOVAL-XXXXXXXXXXXX</code> with <code>Price : 50$</code>, <code>/Reply Your message</code>, <code>/alluser</code>, or <code>/broadcast -all\nMessage Hello Dear</code>.'
      );
      return;
    }
    const payload = text.replace(/^\/start(?:@\w+)?/i, '').trim();
    await handleTelegramStartCommand(replyBotToken, msg, payload);
    return;
  }

  // View ALL user Request Appeals with Date & Time via /myalloder
  if (/^\/myallo(?:d|rd)er(?:@\w+)?(?=$|\s)/i.test(text)) {
    await handleTelegramMyAllOrdersCommand(replyBotToken, msg, isAuthorizedAdmin);
    return;
  }

  // View user's Request Order via /myoder (or /myoder #<REQUEST_ID>)
  const myOrderMatch = text.match(
    /^\/myo(?:d|rd)er(?:@\w+)?(?=$|\s|#|(?:REMOVAL|RECOVERY|TT)-)([\s\S]*)$/i
  );
  if (myOrderMatch) {
    const rawArgs = (myOrderMatch[1] || '').trim();
    await handleTelegramMyOrderCommand(replyBotToken, msg, rawArgs, isAuthorizedAdmin);
    return;
  }

  // Cancel user's order via /OrderCancel (or /OrderCancel #<REQUEST_ID>)
  const orderCancelMatch = text.match(
    /^\/OrderCancel(?:@\w+)?(?=$|\s|#|(?:REMOVAL|RECOVERY|TT)-)([\s\S]*)$/i
  );
  if (orderCancelMatch) {
    const rawArgs = (orderCancelMatch[1] || '').trim();
    await handleTelegramOrderCancelCommand(replyBotToken, msg, rawArgs, isAuthorizedAdmin);
    return;
  }

  // Admin Payment QR menu command: /payqr (optional #REQUEST_ID or reply-to-message)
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

    const records = await readRequestsStore();
    const targetRecord = records.find((r) => r.requestId === targetRequestId);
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

    await withStoreLock(async () => {
      const latest = await readRequestsStore();
      const idx = latest.findIndex((r) => r.requestId === targetRecord.requestId);
      if (idx !== -1) {
        latest[idx] = {
          ...latest[idx],
          conversation: appendConversationEntry(
            latest[idx],
            'admin',
            'Sent USDT payment method options (/payqr).',
            'admin_payqr'
          ),
        };
        await writeRequestsStore(latest);
      }
    });

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `✅ Payment options sent to user for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.`
    );
    return;
  }

  // Admin Payment Confirmation command: /Done (optional #REQUEST_ID or reply-to-message)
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

    const records = await readRequestsStore();
    const targetRecord = records.find((r) => r.requestId === targetRequestId);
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
      doneLines.push(
        `📎 <b>Additional Details:</b> ${escapeTelegramHtml(targetRecord.additionalDetails)}`
      );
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

    const userSendRes = await sendTelegramMessage(
      supportToken,
      targetRecord.userChatId,
      doneLines.join('\n')
    );

    if (!userSendRes.ok) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Failed to send payment confirmation to user: ${escapeTelegramHtml(userSendRes.error || 'Unknown error')}`
      );
      return;
    }

    let confirmedRecord: SupportRequestRecord = targetRecord;
    await withStoreLock(async () => {
      const latest = await readRequestsStore();
      const idx = latest.findIndex((r) => r.requestId === targetRecord.requestId);
      if (idx !== -1) {
        const current = latest[idx];
        const nextStatus: RequestStatus =
          current.status === 'Pending' ||
          current.status === 'Waiting for Admin Price' ||
          current.status === 'Price Sent'
            ? 'Confirmed'
            : current.status;
        latest[idx] = {
          ...current,
          status: nextStatus,
          paymentConfirmedAt: current.paymentConfirmedAt || new Date().toISOString(),
          conversation: appendConversationEntry(
            current,
            'admin',
            'Payment confirmed via /Done command.',
            'admin_payment_done'
          ),
        };
        confirmedRecord = latest[idx];
        await writeRequestsStore(latest);
      }
    });

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `✅ Payment confirmation delivered to user for <code>#${escapeTelegramHtml(targetRecord.requestId)}</code>.\n⏳ Order is now <b>Processing</b>.`
    );
    void sendWebPushForRequest(confirmedRecord);
    return;
  }

  // Admin Stage 1 Command: /Review (moves Processing order to telegraminreviews)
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

    const records = await readRequestsStore();
    const targetRecord = records.find((r) => r.requestId === targetRequestId);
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

    const userSendRes = await sendTelegramMessage(
      supportToken,
      targetRecord.userChatId,
      reviewLines
    );

    if (!userSendRes.ok) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Failed to notify user for review: ${escapeTelegramHtml(userSendRes.error || 'Unknown error')}`
      );
      return;
    }

    let updatedReviewRecord: SupportRequestRecord = targetRecord;
    await withStoreLock(async () => {
      const latest = await readRequestsStore();
      const idx = latest.findIndex((r) => r.requestId === targetRecord.requestId);
      if (idx !== -1) {
        const current = latest[idx];
        latest[idx] = {
          ...current,
          status: 'In Review',
          conversation: appendConversationEntry(
            current,
            'admin',
            'Order moved to Moderation Team Review 🟢 (/Review).',
            'admin_telegram_in_review'
          ),
        };
        updatedReviewRecord = latest[idx];
        await writeRequestsStore(latest);
      }
    });

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `<b>Moderation Team Review 🟢</b> sent to user for <code>#${escapeTelegramHtml(updatedReviewRecord.requestId)}</code>.`
    );
    return;
  }

  // Admin Stage 2 Command: /Complete (completes order & sends deaSuccessfullylComplete)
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

    const records = await readRequestsStore();
    const targetRecord = records.find((r) => r.requestId === targetRequestId);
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

    const userSendRes = await sendTelegramMessage(
      supportToken,
      targetRecord.userChatId,
      completeLines
    );

    if (!userSendRes.ok) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ Failed to notify user for order completion: ${escapeTelegramHtml(userSendRes.error || 'Unknown error')}`
      );
      return;
    }

    let completedRecord: SupportRequestRecord = targetRecord;
    await withStoreLock(async () => {
      const latest = await readRequestsStore();
      const idx = latest.findIndex((r) => r.requestId === targetRecord.requestId);
      if (idx !== -1) {
        const current = latest[idx];
        latest[idx] = {
          ...current,
          status: 'Resolved',
          conversation: appendConversationEntry(
            current,
            'admin',
            'Order completed via /Complete command (Successfully Complete ✅).',
            'admin_deal_complete'
          ),
        };
        completedRecord = latest[idx];
        await writeRequestsStore(latest);
      }
    });

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `<b>Successfully Complete ✅</b> sent to user for <code>#${escapeTelegramHtml(completedRecord.requestId)}</code>.\n🎉 Order Complete!`
    );
    void sendWebPushForRequest(completedRecord, 'order_complete');
    return;
  }

  // Admin-only Broadcast Command: /broadcast -all
  // Supports:
  // 1) /broadcast -all\nMessage Hello Dear
  // 2) /broadcast -all Hello Dear
  // 3) Reply to a message with /broadcast -all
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

    const replyBody = sanitizeText(
      msg.reply_to_message?.text || msg.reply_to_message?.caption || '',
      3500
    );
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

  // Admin-only Command: /alluser (shows total bot users count)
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
    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `👥 <b>All Bot Users (${userChatIds.length})</b>`
    );
    return;
  }

  // Owner-Admin-only Command: /admin <USER_ID> (grants Bot Admin only, NOT website admin)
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

    const addOutcome = await withStoreLock(async () => {
      const existing = await readBotAdminsStore();
      if (existing.some((a) => a.chatId === rawId)) {
        return {alreadyExists: true};
      }
      existing.push({
        chatId: rawId,
        addedBy: chatId,
        addedAt: new Date().toISOString(),
      });
      await writeBotAdminsStore(existing);
      return {alreadyExists: false};
    });

    if (addOutcome.alreadyExists) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `ℹ️ <code>${escapeTelegramHtml(rawId)}</code> is already a Bot Admin.`
      );
      return;
    }

    const adminToken = getAdminBotToken();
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

  // Owner-Admin-only Command: /readmin <USER_ID> (removes Bot Admin)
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
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        '⚠️ Primary Owner Admin cannot be removed.'
      );
      return;
    }

    const removed = await withStoreLock(async () => {
      const existing = await readBotAdminsStore();
      const filtered = existing.filter((a) => a.chatId !== rawId);
      if (filtered.length === existing.length) {
        return false;
      }
      await writeBotAdminsStore(filtered);
      return true;
    });

    if (!removed) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        `⚠️ User ID <code>${escapeTelegramHtml(rawId)}</code> is not currently a Bot Admin.`
      );
      return;
    }

    const adminToken = getAdminBotToken();
    if (adminToken) {
      void sendTelegramMessage(
        adminToken,
        rawId,
        'ℹ️ Your Bot Admin access has been removed by the Owner Admin.'
      );
    }

    await sendTelegramMessage(
      replyBotToken,
      chatId,
      `✅ <b>Bot Admin Removed:</b> <code>${escapeTelegramHtml(rawId)}</code>`
    );
    return;
  }

  // Step 3 via Admin Telegram Command: /price <REQUEST_ID> <PRICE> | <MESSAGE>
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

  // Admin Reply Command:
  // Supports:
  // 1) /ReplyREMOVAL-2753C0FA1D90\nPrice : 50$
  // 2) /Reply REMOVAL-2753C0FA1D90 Price : 50$
  // 3) /Reply REMOVAL-2753C0FA1D90 Custom message
  // 4) /Reply Custom message (resolves ID from replied-to message or latest active linked request)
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

  // Regular user message on support bot:
  // If user sends a Request ID directly, look up and display their active order (or Request Confirm / Processing status).
  // Otherwise forward message to Admin linked with active Request ID.
  if (sourceBot === 'support' && !isAuthorizedAdmin) {
    const cleanMsg = sanitizeText(text, 1500);
    if (!cleanMsg) return;

    const directNormalized = cleanMsg.replace(/^#/, '').trim().toUpperCase();
    const extractedFromMsg = extractRequestIdFromText(cleanMsg);
    const wordCount = cleanMsg.split(/\s+/).filter(Boolean).length;
    if (
      isValidRequestId(directNormalized) ||
      (extractedFromMsg && wordCount <= 5)
    ) {
      const lookupId = isValidRequestId(directNormalized)
        ? directNormalized
        : extractedFromMsg!;
      await handleTelegramMyOrderCommand(replyBotToken, msg, lookupId, false);
      return;
    }

    const tgFullName = getTelegramUserFullName(msg.from);
    const tgHandle = msg.from?.username
      ? `@${sanitizeText(msg.from.username, 64)}`
      : undefined;

    const linkedRecord = await withStoreLock(async () => {
      const records = await readRequestsStore();
      const idx = records.findIndex(
        (r) => r.userChatId === chatId && r.status !== 'Cancelled' && r.status !== 'Declined' && r.status !== 'Resolved'
      );
      const fallbackIdx = idx !== -1 ? idx : records.findIndex((r) => r.userChatId === chatId);
      if (fallbackIdx === -1) return null;

      const current = records[fallbackIdx];
      records[fallbackIdx] = {
        ...current,
        userTelegramId: msg.from?.id ?? current.userTelegramId,
        userTelegramFirstName: msg.from?.first_name
          ? sanitizeText(msg.from.first_name, 80)
          : current.userTelegramFirstName,
        userTelegramFullName: tgFullName || current.userTelegramFullName,
        userTelegramHandle: tgHandle || current.userTelegramHandle,
        conversation: appendConversationEntry(current, 'user', cleanMsg, 'user_message'),
      };
      await writeRequestsStore(records);
      return records[fallbackIdx];
    });

    if (!linkedRecord) {
      await sendTelegramMessage(
        replyBotToken,
        chatId,
        'Please start the bot from your website receipt link (<b>CHAT WITH SUPPORT</b>) so we can link your message to a Request ID.'
      );
      return;
    }

    const displayFullName =
      linkedRecord.userTelegramFullName ||
      linkedRecord.userTelegramFirstName ||
      linkedRecord.fullName;
    const displayUsername =
      linkedRecord.userTelegramHandle ||
      (linkedRecord.userTelegramId ? 'Not set' : linkedRecord.telegramUsername);

    await Promise.all([
      sendTemporaryTelegramMessage(replyBotToken, chatId, 'Your message received ✅', 2000),
      sendTelegramAdminText(
        [
          `💬 <b>USER MESSAGE</b>`,
          `🆔 <b>Request ID:</b> <code>${escapeTelegramHtml(linkedRecord.requestId)}</code>`,
          `👤 <b>Full Name:</b> ${escapeTelegramHtml(displayFullName)}`,
          `🆔 <b>Username:</b> ${escapeTelegramHtml(displayUsername)}`,
          `💬 <b>Chat ID:</b> <code>${escapeTelegramHtml(chatId)}</code>`,
          '',
          `💬 <b>User Message:</b>`,
          escapeTelegramHtml(cleanMsg),
          '',
          `Reply with custom message: <code>/Reply${escapeTelegramHtml(linkedRecord.requestId)} Your message</code>`,
          `Or send price: <code>/Reply${escapeTelegramHtml(linkedRecord.requestId)}\nPrice : 50$</code>`,
        ].join('\n')
      ),
    ]);
  }
}

type BotRole = 'support' | 'admin';
type BotTransportMode = 'starting' | 'polling' | 'webhook' | 'shared' | 'unconfigured';

interface BotRuntimeState {
  role: BotRole;
  mode: BotTransportMode;
  online: boolean;
  username: string | null;
  lastHeartbeatAt: number | null;
  lastUpdateAt: number | null;
  lastError: string | null;
  reconnectCount: number;
  generation: number;
  activeAbortController: AbortController | null;
}

interface TelegramWebhookInfo {
  url?: string;
  pending_update_count?: number;
  last_error_message?: string;
}

const botRuntime: Record<BotRole, BotRuntimeState> = {
  support: {
    role: 'support',
    mode: 'starting',
    online: false,
    username: null,
    lastHeartbeatAt: null,
    lastUpdateAt: null,
    lastError: null,
    reconnectCount: 0,
    generation: 0,
    activeAbortController: null,
  },
  admin: {
    role: 'admin',
    mode: 'starting',
    online: false,
    username: null,
    lastHeartbeatAt: null,
    lastUpdateAt: null,
    lastError: null,
    reconnectCount: 0,
    generation: 0,
    activeAbortController: null,
  },
};

const botPollOffsets: Record<BotRole, number> = {
  support: 0,
  admin: 0,
};

let reconcileInFlight: Promise<void> | null = null;
let watchdogInterval: ReturnType<typeof setInterval> | null = null;
let keepAliveInterval: ReturnType<typeof setInterval> | null = null;

function getTokenForRole(role: BotRole): string {
  return role === 'support' ? getSupportBotToken() : getAdminBotToken();
}

function deriveWebhookSecret(botToken: string): string {
  const explicit = cleanEnvValue(process.env.TELEGRAM_WEBHOOK_SECRET);
  if (explicit) return explicit;
  return crypto
    .createHash('sha256')
    .update(`${botToken}:team-tornado-webhook`)
    .digest('hex')
    .slice(0, 32);
}

function getPublicAppBaseUrl(): string | null {
  const raw = cleanEnvValue(process.env.APP_URL);
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') return null;
    return raw.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

async function isUrlHealthPubliclyReachable(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/api/health`, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    if (res.status !== 200) return false;
    const data = (await res.json().catch(() => null)) as {ok?: boolean} | null;
    return Boolean(data?.ok);
  } catch {
    return false;
  }
}

async function shouldAutoClearConflictWebhook(token: string): Promise<boolean> {
  if (process.env.TELEGRAM_FORCE_POLLING === 'true') {
    return true;
  }

  const infoRes = await callTelegramApi<TelegramWebhookInfo>(token, 'getWebhookInfo', {}, 6000);
  if (!infoRes.ok || !infoRes.result?.url) {
    return true;
  }

  const activeWebhookUrl = infoRes.result.url;
  const currentBase = getPublicAppBaseUrl();
  if (currentBase && activeWebhookUrl.startsWith(currentBase)) {
    return true;
  }

  if (infoRes.result.last_error_message) {
    return true;
  }

  try {
    const parsed = new URL(activeWebhookUrl);
    const reachable = await isUrlHealthPubliclyReachable(parsed.origin);
    return !reachable;
  } catch {
    return true;
  }
}

function stopBotPoller(role: BotRole): void {
  const state = botRuntime[role];
  state.generation += 1;
  if (state.activeAbortController) {
    try {
      state.activeAbortController.abort();
    } catch {
      // ignore abort errors
    }
    state.activeAbortController = null;
  }
}

function startBotPollerLoop(role: BotRole, generation: number): void {
  const state = botRuntime[role];

  const poll = async () => {
    let consecutiveFailures = 0;
    let isFirstPoll = true;

    while (state.generation === generation) {
      const token = getTokenForRole(role);
      if (!token) {
        state.mode = 'unconfigured';
        state.online = false;
        await new Promise((r) => setTimeout(r, 10000));
        continue;
      }

      if (role === 'admin' && token === getSupportBotToken()) {
        state.mode = 'shared';
        state.online = botRuntime.support.online;
        state.username = botRuntime.support.username;
        state.lastHeartbeatAt = botRuntime.support.lastHeartbeatAt;
        await new Promise((r) => setTimeout(r, 10000));
        continue;
      }

      if (state.mode !== 'polling') {
        state.mode = 'polling';
      }

      const pollTimeoutSec = isFirstPoll ? 0 : 20;
      isFirstPoll = false;

      const abortController = new AbortController();
      state.activeAbortController = abortController;

      const res = await callTelegramApi<TelegramUpdate[]>(
        token,
        'getUpdates',
        {
          offset: botPollOffsets[role],
          timeout: pollTimeoutSec,
          allowed_updates:
            role === 'support'
              ? ['message', 'callback_query', 'my_chat_member']
              : ['message'],
        },
        pollTimeoutSec === 0 ? 8000 : 28000,
        abortController.signal
      );

      if (state.activeAbortController === abortController) {
        state.activeAbortController = null;
      }

      if (state.generation !== generation) {
        break;
      }

      if (!res.ok) {
        consecutiveFailures += 1;
        state.lastError = res.description || 'Polling error';

        if (res.errorCode === 409) {
          const cleared = await shouldAutoClearConflictWebhook(token);
          if (cleared) {
            const delRes = await callTelegramApi(
              token,
              'deleteWebhook',
              {drop_pending_updates: false},
              6000
            );
            if (delRes.ok) {
              state.lastError = null;
              state.reconnectCount += 1;
              continue;
            }
          }
          state.online = false;
          await new Promise((r) => setTimeout(r, 20000));
          continue;
        }

        if (res.errorCode === 401) {
          state.online = false;
        }

        const backoffMs = Math.min(15000, 1000 * Math.pow(2, Math.min(consecutiveFailures - 1, 4)));
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }

      consecutiveFailures = 0;
      state.online = true;
      state.lastError = null;
      state.lastHeartbeatAt = Date.now();

      const updates = Array.isArray(res.result) ? res.result : [];
      for (const update of updates) {
        botPollOffsets[role] = Math.max(botPollOffsets[role], update.update_id + 1);
        state.lastUpdateAt = Date.now();
        try {
          await processTelegramUpdate(update, role);
        } catch (err) {
          console.error(`Error processing Telegram ${role} update:`, err);
        }
      }
    }
  };

  void poll();
}

function ensurePollerRunning(role: BotRole, forceRestart = false): void {
  const state = botRuntime[role];
  const now = Date.now();
  const stalled =
    state.mode === 'polling' &&
    state.lastHeartbeatAt !== null &&
    now - state.lastHeartbeatAt > 85_000;
  const neverStarted = state.generation === 0 || state.mode !== 'polling';

  if (forceRestart || neverStarted || stalled) {
    if (stalled || forceRestart) {
      state.reconnectCount += 1;
    }
    stopBotPoller(role);
    state.mode = 'polling';
    state.lastHeartbeatAt = now;
    startBotPollerLoop(role, state.generation);
  }
}

async function ensureBotWebhook(
  role: BotRole,
  token: string,
  baseUrl: string,
  forceRefresh = false
): Promise<void> {
  const state = botRuntime[role];
  stopBotPoller(role);
  state.mode = 'webhook';

  const targetUrl = `${baseUrl}/api/telegram/webhook/${role}`;
  const allowedUpdates =
    role === 'support' ? ['message', 'callback_query', 'my_chat_member'] : ['message'];
  const infoRes = await callTelegramApi<TelegramWebhookInfo>(token, 'getWebhookInfo', {}, 6000);
  const needsSet =
    forceRefresh ||
    !infoRes.ok ||
    infoRes.result?.url !== targetUrl ||
    Boolean(infoRes.result?.last_error_message);

  if (needsSet) {
    const setRes = await callTelegramApi(
      token,
      'setWebhook',
      {
        url: targetUrl,
        allowed_updates: allowedUpdates,
        secret_token: deriveWebhookSecret(token),
        drop_pending_updates: false,
        max_connections: 40,
      },
      8000
    );

    if (!setRes.ok) {
      state.online = false;
      state.lastError = setRes.description || 'Failed to register Telegram webhook.';
      return;
    }
    state.reconnectCount += 1;
  }

  state.online = true;
  state.lastError = null;
  state.lastHeartbeatAt = Date.now();
}

async function reconcileTelegramBots(forceRefresh = false): Promise<void> {
  if (reconcileInFlight && !forceRefresh) {
    return reconcileInFlight;
  }

  const run = async () => {
    const supportToken = getSupportBotToken();
    const adminToken = getAdminBotToken();
    const distinctAdmin = Boolean(adminToken && adminToken !== supportToken);

    const [supportUsername, adminUsername] = await Promise.all([
      supportToken ? fetchTelegramBotUsername(supportToken) : Promise.resolve(null),
      distinctAdmin ? fetchTelegramBotUsername(adminToken) : Promise.resolve(null),
    ]);

    if (supportToken) {
      botRuntime.support.username = supportUsername || botRuntime.support.username;
    } else {
      botRuntime.support.mode = 'unconfigured';
      botRuntime.support.online = false;
      botRuntime.support.username = null;
      botRuntime.support.lastError = 'Bot token is not configured.';
    }

    if (distinctAdmin) {
      botRuntime.admin.username = adminUsername || botRuntime.admin.username;
    } else if (supportToken) {
      botRuntime.admin.mode = 'shared';
      botRuntime.admin.username = botRuntime.support.username;
      botRuntime.admin.online = botRuntime.support.online;
      botRuntime.admin.lastHeartbeatAt = botRuntime.support.lastHeartbeatAt;
      botRuntime.admin.lastError = botRuntime.support.lastError;
    } else {
      botRuntime.admin.mode = 'unconfigured';
      botRuntime.admin.online = false;
      botRuntime.admin.username = null;
      botRuntime.admin.lastError = 'TELEGRAM_BOT_TOKEN is not configured.';
    }

    if (process.env.DISABLE_TELEGRAM_POLLER === 'true') {
      return;
    }

    const baseUrl = getPublicAppBaseUrl();
    const forcePolling = process.env.TELEGRAM_FORCE_POLLING === 'true';
    const explicitlyWebhook = process.env.TELEGRAM_USE_WEBHOOK === 'true';
    let useWebhook = false;

    if (!forcePolling && baseUrl) {
      if (explicitlyWebhook) {
        useWebhook = true;
      } else if (process.env.NODE_ENV === 'production') {
        useWebhook = await isUrlHealthPubliclyReachable(baseUrl);
      }
    }

    if (useWebhook && baseUrl) {
      if (supportToken) {
        await ensureBotWebhook('support', supportToken, baseUrl, forceRefresh);
      }
      if (distinctAdmin) {
        await ensureBotWebhook('admin', adminToken, baseUrl, forceRefresh);
      } else if (supportToken) {
        botRuntime.admin.mode = 'shared';
        botRuntime.admin.online = botRuntime.support.online;
        botRuntime.admin.lastHeartbeatAt = botRuntime.support.lastHeartbeatAt;
      }
      return;
    }

    if (supportToken) {
      ensurePollerRunning('support', forceRefresh);
    }
    if (distinctAdmin) {
      ensurePollerRunning('admin', forceRefresh);
    } else if (supportToken) {
      stopBotPoller('admin');
      botRuntime.admin.mode = 'shared';
      botRuntime.admin.online = botRuntime.support.online;
      botRuntime.admin.lastHeartbeatAt = botRuntime.support.lastHeartbeatAt;
    }
  };

  reconcileInFlight = run().finally(() => {
    reconcileInFlight = null;
  });

  return reconcileInFlight;
}

function startTelegramSupportPoller(): void {
  void reconcileTelegramBots(false).then(() => {
    void sweepLegacyReplyKeyboards();
  });

  if (!watchdogInterval) {
    watchdogInterval = setInterval(() => {
      void reconcileTelegramBots(false);
    }, 45_000);
    watchdogInterval.unref?.();
  }

  if (!keepAliveInterval) {
    keepAliveInterval = setInterval(() => {
      const baseUrl = getPublicAppBaseUrl();
      const target =
        process.env.NODE_ENV === 'production' && baseUrl
          ? `${baseUrl}/api/health`
          : `http://127.0.0.1:${PORT}/api/health`;
      fetch(target, {signal: AbortSignal.timeout(5000)}).catch(() => {});
    }, 240_000);
    keepAliveInterval.unref?.();
  }
}

function hashPassword(password: string, salt?: string): {salt: string; hash: string} {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return {salt: actualSalt, hash: derived};
}

function verifyScryptPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function verifyEnvPasscode(candidate: string, envPasscode: string): boolean {
  const candidateBuf = crypto.createHash('sha256').update(candidate).digest();
  const envBuf = crypto.createHash('sha256').update(envPasscode).digest();
  return crypto.timingSafeEqual(candidateBuf, envBuf);
}

function createAdminToken(): string {
  const payload = {
    role: 'admin',
    iat: Date.now(),
    exp: Date.now() + 8 * 60 * 60 * 1000, // 8 hours
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', TOKEN_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyAdminToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', TOKEN_SIGNING_KEY)
    .update(encoded)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      role?: string;
      exp?: number;
    };
    return parsed.role === 'admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ok: false, message: 'Admin authentication required.'});
    return;
  }
  const token = authHeader.slice(7).trim();
  if (!verifyAdminToken(token)) {
    res.status(401).json({ok: false, message: 'Session expired or invalid. Please sign in again.'});
    return;
  }
  next();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  function isAllowedCorsOrigin(rawOrigin: string): boolean {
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

  let cachedSupabaseHealth: {expiresAt: number; value: SupabaseDiagnostics} | null = null;
  async function getCachedSupabaseHealth(): Promise<SupabaseDiagnostics> {
    if (cachedSupabaseHealth && cachedSupabaseHealth.expiresAt > Date.now()) {
      return cachedSupabaseHealth.value;
    }
    const value = await checkSupabaseHealth();
    cachedSupabaseHealth = {value, expiresAt: Date.now() + 15_000};
    return value;
  }

  app.use('/api', (req, res, next) => {
    const requestOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (requestOrigin && isAllowedCorsOrigin(requestOrigin)) {
      res.setHeader('Access-Control-Allow-Origin', requestOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({limit: '4mb'}));

  // Health endpoint (non-sensitive)
  app.get('/api/health', async (_req, res) => {
    const dbHealth = await getCachedSupabaseHealth();
    res.json({
      ok: true,
      uptimeSec: Math.floor(process.uptime()),
      database: {
        provider: dbHealth.configured ? 'supabase' : 'local-json',
        connected: dbHealth.configured ? dbHealth.connected : true,
        tablesReady: dbHealth.configured ? dbHealth.tablesReady : true,
      },
      bots: {
        support: {
          online: botRuntime.support.online,
          mode: botRuntime.support.mode,
          username: botRuntime.support.username,
        },
        admin: {
          online: botRuntime.admin.online,
          mode: botRuntime.admin.mode,
          username: botRuntime.admin.username,
        },
      },
    });
  });

  // Web Push public VAPID key & cross-device subscription registration
  app.get('/api/push/vapid-public-key', async (_req, res) => {
    try {
      const keys = await ensureVapidKeys();
      res.json({ok: true, publicKey: keys.publicKey});
    } catch {
      res.status(500).json({ok: false, message: 'Failed to initialize Web Push keys.'});
    }
  });

  app.post('/api/push/subscribe', async (req, res) => {
    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ok: false, message: 'Invalid subscription payload.'});
      return;
    }

    const requestId = sanitizeText(body.requestId, 40).toUpperCase().replace(/^#/, '');
    if (!isValidRequestId(requestId)) {
      res.status(400).json({ok: false, message: 'Invalid Request ID.'});
      return;
    }

    const rawSub = body.subscription as Record<string, unknown> | undefined;
    const rawKeys = rawSub?.keys as Record<string, unknown> | undefined;
    const endpoint = typeof rawSub?.endpoint === 'string' ? rawSub.endpoint.trim() : '';
    const p256dh = typeof rawKeys?.p256dh === 'string' ? rawKeys.p256dh.trim() : '';
    const auth = typeof rawKeys?.auth === 'string' ? rawKeys.auth.trim() : '';

    const isSafeEndpoint = (() => {
      try {
        const parsed = new URL(endpoint);
        if (parsed.protocol !== 'https:') return false;
        const host = parsed.hostname.toLowerCase();
        if (
          !host ||
          host === 'localhost' ||
          host.endsWith('.local') ||
          host.endsWith('.internal') ||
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
    })();

    if (!isSafeEndpoint || !p256dh || !auth) {
      res.status(400).json({ok: false, message: 'Invalid Web Push subscription object.'});
      return;
    }

    const rawSiteUrl =
      (typeof body.siteUrl === 'string' && body.siteUrl.trim()) ||
      (typeof req.headers.origin === 'string' && req.headers.origin.trim()) ||
      '/';

    let safeSiteUrl = '/';
    try {
      const parsedUrl = new URL(rawSiteUrl);
      if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') {
        safeSiteUrl = parsedUrl.origin;
      }
    } catch {
      safeSiteUrl = '/';
    }

    const subscriptionObj: WebPushSubscription = {
      endpoint,
      expirationTime:
        typeof rawSub?.expirationTime === 'number' || rawSub?.expirationTime === null
          ? rawSub.expirationTime
          : undefined,
      keys: {p256dh, auth},
    };

    await withPushStoreLock(async () => {
      const existing = await readPushSubscriptions();
      const filtered = existing.filter(
        (item) => !(item.requestId === requestId && item.subscription.endpoint === endpoint)
      );
      filtered.unshift({
        id: crypto.randomBytes(6).toString('hex'),
        requestId,
        siteUrl: safeSiteUrl,
        subscription: subscriptionObj,
        createdAt: new Date().toISOString(),
      });
      await writePushSubscriptions(filtered.slice(0, 500));
    });

    res.json({ok: true});
  });

  // Check whether tracked Request IDs have been confirmed via /Done (returns IDs only, zero PII)
  app.get('/api/requests/confirmed-status', async (req, res) => {
    const rawIds = typeof req.query.ids === 'string' ? req.query.ids : '';
    const requestedIds = rawIds
      .split(',')
      .map((s) => sanitizeText(s, 40).toUpperCase().replace(/^#/, ''))
      .filter((id) => isValidRequestId(id))
      .slice(0, 20);

    if (requestedIds.length === 0) {
      res.json({ok: true, confirmedIds: []});
      return;
    }

    const wantedSet = new Set(requestedIds);
    const records = await readRequestsStore();
    const confirmedIds = records
      .filter((rec) => {
        if (!wantedSet.has(rec.requestId)) return false;
        if (rec.paymentConfirmedAt) return true;
        return Boolean(
          rec.conversation?.some((entry) => entry.action === 'admin_payment_done')
        );
      })
      .map((rec) => rec.requestId);

    res.json({ok: true, confirmedIds});
  });

  // Public Support Request Submission Endpoint
  app.post('/api/requests', async (req, res) => {
    const clientIp = getClientIp(req);
    const rate = checkRateLimit(requestRateBuckets, clientIp, 5, 10 * 60 * 1000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        ok: false,
        message: `Too many requests from your connection. Please wait ${rate.retryAfterSec} seconds before submitting again.`,
      });
      return;
    }

    const body = req.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ok: false, message: 'Invalid JSON request body.'});
      return;
    }

    // Honeypot spam protection
    if (typeof body.companyWebsite === 'string' && body.companyWebsite.trim().length > 0) {
      res.status(400).json({ok: false, message: 'Spam protection triggered.'});
      return;
    }

    const requestTypeRaw = body.requestType;
    if (requestTypeRaw !== 'removal' && requestTypeRaw !== 'recovery') {
      res.status(400).json({ok: false, message: 'Invalid request type.'});
      return;
    }
    const requestType: RequestCategory = requestTypeRaw;

    const fullName = sanitizeText(body.fullName, 100);
    if (fullName.length < 2) {
      res.status(400).json({ok: false, message: 'Please enter your full name (at least 2 characters).'});
      return;
    }

    const rawUsername = sanitizeText(body.telegramUsername, 64);
    const usernameCheck = normalizeTelegramUsername(rawUsername);
    if (!usernameCheck.valid) {
      res.status(400).json({
        ok: false,
        message: 'Please enter a valid Telegram username (e.g. @username, 3–32 alphanumeric/underscore characters).',
      });
      return;
    }

    const targetTypeRaw = body.targetType;
    if (
      typeof targetTypeRaw !== 'string' ||
      !TARGET_TYPE_OPTIONS.includes(targetTypeRaw as TargetType)
    ) {
      res.status(400).json({ok: false, message: 'Please select a valid Target Type.'});
      return;
    }
    const targetType = targetTypeRaw as TargetType;
    if (requestType === 'recovery' && targetType === 'Bot Username') {
      res.status(400).json({
        ok: false,
        message: 'Bot Username is not available for Recovery requests.',
      });
      return;
    }

    const rawTargetValue = sanitizeText(body.targetValue, 200);
    const targetCheck = validateTargetValue(targetType, rawTargetValue);
    if (!targetCheck.valid) {
      res.status(400).json({ok: false, message: targetCheck.error || 'Invalid target value.'});
      return;
    }

    const banReason = sanitizeText(body.banReason, 120);
    const bannedMessage = sanitizeText(body.bannedMessage, 1200);
    let reason = sanitizeText(body.reason, 1400);

    if (requestType === 'recovery' && (banReason || bannedMessage)) {
      const requiresBanReason = targetType !== 'Account Username';
      if (requiresBanReason && !banReason) {
        res.status(400).json({ok: false, message: 'Please select a Ban Reason.'});
        return;
      }
      if (bannedMessage.length < 5) {
        res.status(400).json({
          ok: false,
          message:
            targetType === 'Account Username'
              ? 'Please enter Send Account Details (at least 5 characters).'
              : 'Please copy & paste the banned message (at least 5 characters).',
        });
        return;
      }
      reason = (
        requiresBanReason && banReason ? `${banReason} — ${bannedMessage}` : bannedMessage
      ).slice(0, 1400);
    } else if (reason.length < 10) {
      res.status(400).json({
        ok: false,
        message: 'Please provide a clear reason for your request (at least 10 characters).',
      });
      return;
    }

    let screenshotBuffer: Buffer | null = null;
    let screenshotMime = 'image/jpeg';
    let screenshotFileName = 'ban-screenshot.jpg';
    if (typeof body.screenshotDataUrl === 'string' && body.screenshotDataUrl.trim()) {
      const match = body.screenshotDataUrl
        .trim()
        .match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
      if (!match) {
        res.status(400).json({
          ok: false,
          message: 'Invalid screenshot format. Please upload a PNG, JPG, or WEBP image.',
        });
        return;
      }
      const decoded = Buffer.from(match[2], 'base64');
      if (decoded.byteLength === 0 || decoded.byteLength > 3 * 1024 * 1024) {
        res.status(400).json({
          ok: false,
          message: 'Screenshot image must be under 3 MB.',
        });
        return;
      }
      screenshotBuffer = decoded;
      screenshotMime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
      const rawFileName = sanitizeText(body.screenshotFileName, 80).replace(/[^a-zA-Z0-9._-]/g, '_');
      screenshotFileName = rawFileName || `screenshot.${screenshotMime.split('/')[1] || 'jpg'}`;
    }

    const additionalDetails = sanitizeText(body.additionalDetails, 2000);

    // Block accidental password / OTP / login code submissions
    if (
      containsSensitiveCredentials(reason) ||
      containsSensitiveCredentials(banReason) ||
      containsSensitiveCredentials(bannedMessage) ||
      containsSensitiveCredentials(additionalDetails) ||
      containsSensitiveCredentials(rawTargetValue)
    ) {
      res.status(400).json({
        ok: false,
        message:
          'Security alert: Do not include Telegram passwords, OTPs, or 2FA login codes in your request.',
      });
      return;
    }

    // Cleanup expired duplicate-protection caches
    const now = Date.now();
    for (const [k, v] of recentIdempotencyKeys.entries()) {
      if (v.expiresAt <= now) recentIdempotencyKeys.delete(k);
    }
    for (const [k, exp] of recentFingerprints.entries()) {
      if (exp <= now) recentFingerprints.delete(k);
    }

    const idempotencyKey = sanitizeText(body.idempotencyKey, 80);
    if (idempotencyKey && recentIdempotencyKeys.has(idempotencyKey)) {
      res.status(409).json({
        ok: false,
        message: 'This request has already been submitted. Duplicate submission prevented.',
      });
      return;
    }

    const fingerprint = crypto
      .createHash('sha256')
      .update(
        `${requestType}|${usernameCheck.normalized.toLowerCase()}|${targetCheck.normalized.toLowerCase()}|${reason.toLowerCase()}`
      )
      .digest('hex');

    if (recentFingerprints.has(fingerprint)) {
      res.status(409).json({
        ok: false,
        message:
          'A matching request was just submitted recently. Please wait a few minutes before submitting again.',
      });
      return;
    }

    const requestId = generateRequestId(requestType);
    if (!isValidRequestId(requestId, requestType)) {
      res.status(500).json({ok: false, message: 'Failed to generate a valid Request ID.'});
      return;
    }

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
      hasScreenshot: Boolean(screenshotBuffer),
      additionalDetails: additionalDetails || undefined,
      status: 'Pending',
      submittedAt,
      telegramDelivered: false,
      supportChatUrl,
    };

    // Deliver immediately to Telegram Admin Chat BEFORE confirming success
    const telegramResult = await sendTelegramAdminNotification(record);
    if (!telegramResult.ok) {
      res.status(422).json({
        ok: false,
        message: telegramResult.error || 'Failed to deliver request to Telegram Admin Chat.',
      });
      return;
    }

    if (screenshotBuffer) {
      const caption = [
        `📸 <b>Ban Screenshot</b> · <code>#${escapeTelegramHtml(record.requestId)}</code>`,
        record.banReason ? `🚫 <b>Ban Reason:</b> ${escapeTelegramHtml(record.banReason)}` : '',
        `🔗 <b>Target:</b> ${escapeTelegramHtml(record.targetValue)}`,
      ]
        .filter(Boolean)
        .join('\n');
      void sendTelegramAdminPhotoBuffer({
        bytes: screenshotBuffer,
        mimeType: screenshotMime,
        fileName: screenshotFileName,
        caption,
      });
    }

    record.telegramDelivered = true;

    // Mark idempotency & fingerprint caches on verified delivery
    if (idempotencyKey) {
      recentIdempotencyKeys.set(idempotencyKey, {
        requestId,
        expiresAt: now + 30 * 60 * 1000,
      });
    }
    recentFingerprints.set(fingerprint, now + 5 * 60 * 1000);

    await withStoreLock(async () => {
      const existing = await readRequestsStore();
      existing.unshift(record);
      await writeRequestsStore(existing);
    });

    res.status(201).json({
      ok: true,
      requestId: record.requestId,
      requestType: record.requestType,
      supportChatUrl: record.supportChatUrl,
      submittedAt: record.submittedAt,
      message: `${requestType === 'removal' ? 'Removal' : 'Recovery'} request verified and delivered to Team Tornado.`,
    });
  });

  // Validate Request ID & Request Type for Telegram support deep link (returns no PII)
  app.get('/api/requests/support-link', async (req, res) => {
    const requestTypeRaw = typeof req.query.requestType === 'string' ? req.query.requestType : '';
    const requestId = sanitizeText(req.query.requestId, 40).toUpperCase();

    if (requestTypeRaw !== 'removal' && requestTypeRaw !== 'recovery') {
      res.status(400).json({ok: false, message: 'Invalid request type.'});
      return;
    }
    const requestType: RequestCategory = requestTypeRaw;

    if (!isValidRequestId(requestId, requestType)) {
      res.status(400).json({ok: false, message: 'Invalid Request ID format for this request type.'});
      return;
    }

    const records = await readRequestsStore();
    const matched = records.find(
      (item) => item.requestId === requestId && item.requestType === requestType
    );
    if (!matched) {
      res.status(404).json({ok: false, message: 'Request record not found.'});
      return;
    }

    res.json({
      ok: true,
      requestId: matched.requestId,
      requestType: matched.requestType,
      supportChatUrl: matched.supportChatUrl || buildSupportDeepLink(matched.requestType, matched.requestId),
    });
  });

  // Private Admin Auth & Dashboard Endpoints
  app.get('/api/admin/status', async (_req, res) => {
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      res.json({configured: true, requiresBootstrap: false});
      return;
    }
    const stored = await readAdminAuthStore();
    res.json({configured: Boolean(stored), requiresBootstrap: !stored});
  });

  app.post('/api/admin/bootstrap', async (req, res) => {
    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      res.status(403).json({
        ok: false,
        message: 'Admin passcode is managed via server environment variables.',
      });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 8 || passcode.length > 128) {
      res.status(400).json({
        ok: false,
        message: 'Choose an admin passcode between 8 and 128 characters.',
      });
      return;
    }

    const result = await withStoreLock(async () => {
      const existing = await readAdminAuthStore();
      if (existing) {
        return {alreadyClaimed: true};
      }
      const {salt, hash} = hashPassword(passcode);
      await writeAdminAuthStore({
        salt,
        hash,
        claimedAt: new Date().toISOString(),
      });
      return {alreadyClaimed: false};
    });

    if (result.alreadyClaimed) {
      res.status(409).json({
        ok: false,
        message: 'Admin access has already been claimed. Please sign in instead.',
      });
      return;
    }

    const token = createAdminToken();
    res.status(201).json({ok: true, token});
  });

  app.post('/api/admin/login', async (req, res) => {
    const clientIp = getClientIp(req);
    const rate = checkRateLimit(adminLoginRateBuckets, clientIp, 8, 15 * 60 * 1000);
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        ok: false,
        message: `Too many login attempts. Try again in ${rate.retryAfterSec} seconds.`,
      });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode) {
      res.status(400).json({ok: false, message: 'Passcode is required.'});
      return;
    }

    const envPasscode = process.env.ADMIN_PASSCODE?.trim();
    if (envPasscode) {
      if (!verifyEnvPasscode(passcode, envPasscode)) {
        res.status(401).json({ok: false, message: 'Invalid admin passcode.'});
        return;
      }
      res.json({ok: true, token: createAdminToken()});
      return;
    }

    const stored = await readAdminAuthStore();
    if (!stored) {
      res.status(409).json({
        ok: false,
        message: 'Admin access is not initialized yet. Complete first-run setup first.',
      });
      return;
    }

    if (!verifyScryptPassword(passcode, stored.salt, stored.hash)) {
      res.status(401).json({ok: false, message: 'Invalid admin passcode.'});
      return;
    }

    res.json({ok: true, token: createAdminToken()});
  });

  // Telegram Webhook Endpoints for 24x7 delivery on both bots
  const handleTelegramWebhook = async (req: Request, res: Response, sourceBot: BotRole) => {
    const token = getTokenForRole(sourceBot);
    const explicitSecret = cleanEnvValue(process.env.TELEGRAM_WEBHOOK_SECRET);
    const expectedSecret =
      explicitSecret || (botRuntime[sourceBot].mode === 'webhook' && token ? deriveWebhookSecret(token) : '');

    if (expectedSecret) {
      const provided = String(req.headers['x-telegram-bot-api-secret-token'] || '');
      if (provided !== expectedSecret) {
        res.status(401).json({ok: false, message: 'Invalid webhook secret.'});
        return;
      }
    }

    botRuntime[sourceBot].online = true;
    botRuntime[sourceBot].lastHeartbeatAt = Date.now();
    botRuntime[sourceBot].lastUpdateAt = Date.now();

    try {
      await processTelegramUpdate(req.body as TelegramUpdate, sourceBot);
    } catch (err) {
      console.error(`Telegram ${sourceBot} webhook processing error:`, err);
    }
    res.json({ok: true});
  };

  app.post('/api/telegram/webhook', (req, res) => {
    void handleTelegramWebhook(req, res, 'support');
  });

  app.post('/api/telegram/webhook/support', (req, res) => {
    void handleTelegramWebhook(req, res, 'support');
  });

  app.post('/api/telegram/webhook/admin', (req, res) => {
    void handleTelegramWebhook(req, res, 'admin');
  });

  app.post('/api/admin/telegram-reconnect', requireAdminAuth, async (_req, res) => {
    await reconcileTelegramBots(true);
    res.json({
      ok: true,
      bots: {
        support: {
          online: botRuntime.support.online,
          mode: botRuntime.support.mode,
          username: botRuntime.support.username,
          reconnectCount: botRuntime.support.reconnectCount,
        },
        admin: {
          online: botRuntime.admin.online,
          mode: botRuntime.admin.mode,
          username: botRuntime.admin.username,
          reconnectCount: botRuntime.admin.reconnectCount,
        },
      },
    });
  });

  app.get('/api/admin/telegram-status', requireAdminAuth, async (_req, res) => {
    const botToken = getAdminBotToken();
    const supportToken = getSupportBotToken();
    const adminChatId = getAdminChatId();

    if (!botToken || !adminChatId) {
      res.json({
        ok: false,
        configured: false,
        message: 'TELEGRAM_BOT_TOKEN or TELEGRAM_ADMIN_CHAT_ID is missing in Secrets.',
      });
      return;
    }

    const [botUsername, supportBotUsername] = await Promise.all([
      fetchTelegramBotUsername(botToken),
      supportToken ? fetchTelegramBotUsername(supportToken) : Promise.resolve(null),
    ]);

    if (!botUsername) {
      res.json({
        ok: false,
        configured: true,
        botConnected: false,
        chatReachable: false,
        message: 'TELEGRAM_BOT_TOKEN is invalid or Telegram API is unreachable.',
      });
      return;
    }

    try {
      const chatRes = await fetch(`https://api.telegram.org/bot${botToken}/getChat`, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({chat_id: adminChatId}),
        signal: AbortSignal.timeout(5000),
      });
      const chatData = (await chatRes.json().catch(() => null)) as {
        ok?: boolean;
        description?: string;
      } | null;

      if (!chatRes.ok || !chatData?.ok) {
        res.json({
          ok: false,
          configured: true,
          botConnected: true,
          botUsername,
          chatReachable: false,
          message: `Bot ${botUsername} is active, but chat was not found (${chatData?.description || 'error'}). Open ${botUsername} in Telegram and press Start (/start).`,
        });
        return;
      }

      const supportModeLabel =
        botRuntime.support.mode === 'webhook' ? '24x7 Webhook' : '24x7 Live Polling';
      const adminModeLabel =
        botRuntime.admin.mode === 'shared'
          ? 'Shared 24x7'
          : botRuntime.admin.mode === 'webhook'
            ? '24x7 Webhook'
            : '24x7 Live Polling';

      const supportNote =
        supportBotUsername && supportBotUsername.toLowerCase() !== `@${SUPPORT_BOT_USERNAME.toLowerCase()}`
          ? ` Support bot token is ${supportBotUsername} (${supportModeLabel}); set SUPPORT_BOT_TOKEN for @${SUPPORT_BOT_USERNAME} if using a separate bot.`
          : ` Support Bot ${supportBotUsername || `@${SUPPORT_BOT_USERNAME}`} online (${supportModeLabel}).`;

      const dbHealth = await checkSupabaseHealth();
      const dbNote = dbHealth.configured
        ? dbHealth.tablesReady
          ? ' Supabase DB connected.'
          : ` Supabase note: ${dbHealth.message}`
        : '';

      res.json({
        ok: true,
        configured: true,
        botConnected: true,
        botUsername,
        chatReachable: true,
        database: {
          provider: dbHealth.configured ? 'supabase' : 'local-json',
          connected: dbHealth.configured ? dbHealth.connected : true,
          tablesReady: dbHealth.configured ? dbHealth.tablesReady : true,
        },
        bots: {
          admin: {
            online: botRuntime.admin.online || true,
            mode: botRuntime.admin.mode,
            username: botUsername,
          },
          support: {
            online: botRuntime.support.online,
            mode: botRuntime.support.mode,
            username: supportBotUsername || `@${SUPPORT_BOT_USERNAME}`,
          },
        },
        message: `Admin Bot ${botUsername} online (${adminModeLabel}) and admin chat reachable.${supportNote}${dbNote}`,
      });
    } catch {
      res.json({
        ok: false,
        configured: true,
        botConnected: true,
        botUsername,
        chatReachable: false,
        message: 'Unable to verify admin chat with Telegram right now.',
      });
    }
  });

  app.get('/api/admin/requests', requireAdminAuth, async (req, res) => {
    const records = await readRequestsStore();
    const typeFilter = typeof req.query.type === 'string' ? req.query.type : 'all';
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';
    const query = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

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
      if (query) {
        const haystack =
          `${item.requestId} ${item.fullName} ${item.telegramUsername} ${item.targetValue}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      return true;
    });

    res.json({ok: true, requests: filtered});
  });

  app.patch('/api/admin/requests/:requestId/status', requireAdminAuth, async (req, res) => {
    const requestId = sanitizeText(req.params.requestId, 40).toUpperCase();
    const nextStatus = req.body?.status;

    if (!isValidRequestId(requestId)) {
      res.status(400).json({ok: false, message: 'Invalid Request ID format.'});
      return;
    }

    if (
      typeof nextStatus !== 'string' ||
      !REQUEST_STATUS_OPTIONS.includes(nextStatus as RequestStatus)
    ) {
      res.status(400).json({ok: false, message: 'Invalid status value.'});
      return;
    }

    const updated = await withStoreLock(async () => {
      const records = await readRequestsStore();
      const idx = records.findIndex((r) => r.requestId === requestId);
      if (idx === -1) return null;
      const typedStatus = nextStatus as RequestStatus;
      records[idx] = {
        ...records[idx],
        status: typedStatus,
        cancelledAt: isCancelledOrderStatus(typedStatus)
          ? records[idx].cancelledAt || new Date().toISOString()
          : undefined,
      };
      await writeRequestsStore(records);
      return records[idx];
    });

    if (!updated) {
      res.status(404).json({ok: false, message: 'Request not found.'});
      return;
    }

    res.json({ok: true, request: updated});
  });

  // Step 3: Admin sends custom service price + message to user's Telegram chat
  app.post('/api/admin/requests/:requestId/send-price', requireAdminAuth, async (req, res) => {
    const price = typeof req.body?.price === 'string' ? req.body.price : '';
    const message = typeof req.body?.message === 'string' ? req.body.message : '';
    const result = await sendAdminPriceToUser(req.params.requestId, price, message);

    if (!result.ok) {
      res.status(result.statusCode).json({ok: false, message: result.error});
      return;
    }

    res.json({ok: true, request: result.request});
  });

  // Two-way admin custom follow-up reply to user's Telegram chat
  app.post('/api/admin/requests/:requestId/reply', requireAdminAuth, async (req, res) => {
    const message = typeof req.body?.message === 'string' ? req.body.message : '';
    const result = await sendAdminCustomReplyToUser(req.params.requestId, message);

    if (!result.ok) {
      res.status(result.statusCode).json({ok: false, message: result.error});
      return;
    }

    res.json({ok: true, request: result.request});
  });

  const httpServer = http.createServer(app);

  // Frontend middleware
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    if (process.env.ENABLE_HMR !== 'true' && !process.env.DISABLE_HMR) {
      process.env.DISABLE_HMR = 'true';
    }
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : {server: httpServer},
        ws: hmrDisabled ? false : undefined,
      },
      appType: 'spa',
    });
    if (hmrDisabled) {
      app.get('/@vite/client', async (_req, res, next) => {
        try {
          const transformed = await vite.transformRequest('/@vite/client');
          if (!transformed?.code) {
            next();
            return;
          }
          const patchedCode = transformed.code
            .replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR disabled: WebSocket connection skipped */'
            )
            .replace(
              'else throw new SendBeforeConnectError("send was called before connect");',
              'else return;'
            );
          res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
          res.send(patchedCode);
        } catch {
          next();
        }
      });
    }
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Team Tornado server listening on http://0.0.0.0:${PORT}`);
    void backfillBotUsersStore();
    startTelegramSupportPoller();
  });

  const gracefulShutdown = () => {
    stopBotPoller('support');
    stopBotPoller('admin');
    if (watchdogInterval) clearInterval(watchdogInterval);
    if (keepAliveInterval) clearInterval(keepAliveInterval);
    httpServer.close(() => process.exit(0));
  };

  process.on('SIGTERM', gracefulShutdown);
  process.on('SIGINT', gracefulShutdown);
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection (server kept alive):', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception (server kept alive):', err);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
