const ENV_API_BASE = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_EDGE_PUBLIC_ENDPOINT =
  'https://kfydweszjbjtpnbcngjb.supabase.co/functions/v1/api-';
const DEFAULT_API_TIMEOUT_MS = 15000;

let sessionFallbackBaseUrl: string | null = null;

function getApiBaseUrl(): string {
  if (ENV_API_BASE) {
    return ENV_API_BASE;
  }
  if (sessionFallbackBaseUrl) {
    return sessionFallbackBaseUrl;
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    if (host.endsWith('.workers.dev') || host.endsWith('.pages.dev')) {
      return SUPABASE_EDGE_PUBLIC_ENDPOINT;
    }
  }
  return '';
}

export function resolveApiUrl(path: string, baseOverride?: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const baseUrl = baseOverride !== undefined ? baseOverride : getApiBaseUrl();
  return baseUrl ? `${baseUrl}${normalizedPath}` : normalizedPath;
}

function isUnavailableApiResponse(response: Response): boolean {
  if (response.type === 'opaqueredirect') {
    return true;
  }
  if (
    response.status === 404 ||
    response.status === 405 ||
    response.status === 502 ||
    response.status === 503 ||
    response.status === 504
  ) {
    return true;
  }
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  return contentType.includes('text/html');
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit | undefined,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const externalSignal = init?.signal;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, {once: true});
    }
  }

  const timer = globalThis.setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      credentials: init?.credentials ?? 'omit',
      signal: controller.signal,
    });
  } finally {
    globalThis.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export async function apiFetch(
  path: string,
  init?: RequestInit & {timeoutMs?: number}
): Promise<Response> {
  const {timeoutMs = DEFAULT_API_TIMEOUT_MS, ...fetchInit} = init ?? {};

  if (/^https?:\/\//i.test(path)) {
    return fetchWithTimeout(path, fetchInit, timeoutMs);
  }

  const primaryBase = getApiBaseUrl();
  const primaryUrl = resolveApiUrl(path, primaryBase);
  const canFallbackToEdge =
    !ENV_API_BASE && primaryBase !== SUPABASE_EDGE_PUBLIC_ENDPOINT;

  let lastError: unknown = null;

  // Attempt 1: Primary endpoint (plus one quick retry on same endpoint if already on Edge)
  const maxPrimaryAttempts = primaryBase === SUPABASE_EDGE_PUBLIC_ENDPOINT ? 2 : 1;
  for (let attempt = 0; attempt < maxPrimaryAttempts; attempt += 1) {
    try {
      const response = await fetchWithTimeout(primaryUrl, fetchInit, timeoutMs);
      if (canFallbackToEdge && isUnavailableApiResponse(response)) {
        break;
      }
      return response;
    } catch (err) {
      lastError = err;
      if (fetchInit.signal?.aborted) {
        throw err;
      }
      if (attempt + 1 < maxPrimaryAttempts) {
        await new Promise((resolve) => globalThis.setTimeout(resolve, 350));
      }
    }
  }

  // Attempt 2: Automatic fallback to live Supabase Edge Function when same-origin /api is unavailable
  if (canFallbackToEdge) {
    const edgeUrl = resolveApiUrl(path, SUPABASE_EDGE_PUBLIC_ENDPOINT);
    try {
      const fallbackResponse = await fetchWithTimeout(edgeUrl, fetchInit, timeoutMs);
      if (!isUnavailableApiResponse(fallbackResponse)) {
        sessionFallbackBaseUrl = SUPABASE_EDGE_PUBLIC_ENDPOINT;
      }
      return fallbackResponse;
    } catch (fallbackErr) {
      lastError = fallbackErr;
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Network request failed.');
}

export function getFriendlyNetworkError(err: unknown, defaultMessage: string): string {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return 'You appear to be offline. Please check your internet connection and try again.';
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return 'Server connection timed out. Please try again.';
  }
  return defaultMessage;
}

export async function parseApiJson<T extends {ok?: boolean; message?: string}>(
  response: Response
): Promise<{data: T | null; diagnosticMessage: string | null}> {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();

  if (contentType.includes('application/json')) {
    const data = (await response.json().catch(() => null)) as T | null;
    if (data) {
      return {data, diagnosticMessage: null};
    }
  }

  // Fallback: try parsing text as JSON in case proxy omitted content-type header
  const text = await response.text().catch(() => '');
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as T;
      return {data: parsed, diagnosticMessage: null};
    } catch {
      // Not valid JSON
    }
  }

  // Static hosting without API proxy returns 405, 404, or HTML index.html
  if (
    response.status === 405 ||
    response.status === 404 ||
    contentType.includes('text/html') ||
    trimmed.startsWith('<!') ||
    trimmed.startsWith('<html')
  ) {
    return {
      data: null,
      diagnosticMessage:
        'Backend API is not connected on this domain. Configure VITE_API_BASE_URL to your Supabase Edge Function URL (https://<project-id>.supabase.co/functions/v1/api) or run with server.ts.',
    };
  }

  return {data: null, diagnosticMessage: null};
}
