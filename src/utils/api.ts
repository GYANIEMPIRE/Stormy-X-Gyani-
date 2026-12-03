const RAW_API_BASE = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return RAW_API_BASE ? `${RAW_API_BASE}${normalizedPath}` : normalizedPath;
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

  // Static hosting (e.g. Cloudflare Workers/Pages without API route) returns 405, 404, or HTML index.html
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
        'Backend API is not connected on this domain. Deploy with wrangler.jsonc (Worker) and set TELEGRAM_BOT_TOKEN + TELEGRAM_ADMIN_CHAT_ID (or BACKEND_URL / VITE_API_BASE_URL).',
    };
  }

  return {data: null, diagnosticMessage: null};
}
