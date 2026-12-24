import crypto from 'crypto';

// The API's one door into ai-service. Every call carries the shared internal key plus the
// ACTING user and organization, always taken from req.user (the authenticated session) —
// never from anything the browser sent. ai-service scopes every read/write to those headers.

const AI_SERVICE_URL = (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');

const internalKey = (): string => {
  const key = process.env.INTERNAL_SERVICE_KEY;
  if (!key) throw new Error('FATAL: INTERNAL_SERVICE_KEY environment variable is required');
  return key;
};

export interface Actor {
  id: string;
  organizationId: string;
}

export class AiServiceError extends Error {
  constructor(
    public status: number,
    public detail: unknown,
  ) {
    super(`ai-service responded ${status}`);
  }
}

const headersFor = (actor: Actor): Record<string, string> => ({
  'Content-Type': 'application/json',
  'X-Internal-Service-Key': internalKey(),
  'X-User-Id': actor.id,
  'X-Organization-Id': actor.organizationId,
  'X-Request-ID': crypto.randomUUID(),
});

// `path` must already have any interpolated id validated (zod .uuid()) AND
// encodeURIComponent-ed — Express decodes %2F inside params, so an unvalidated id could
// rewrite the internal URL.
export const aiServiceFetch = (actor: Actor, path: string, init: { method?: string; body?: unknown } = {}) =>
  fetch(`${AI_SERVICE_URL}${path}`, {
    method: init.method ?? 'GET',
    headers: headersFor(actor),
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });

const readError = async (response: Response): Promise<unknown> => {
  try {
    return await response.json();
  } catch {
    return await response.text().catch(() => null);
  }
};

export const aiServiceJson = async <T = unknown>(actor: Actor, path: string, init: { method?: string; body?: unknown } = {}): Promise<T> => {
  const response = await aiServiceFetch(actor, path, init);
  if (!response.ok) throw new AiServiceError(response.status, await readError(response));
  return (await response.json()) as T;
};

/** Sends raw bytes (a meeting document for ai-service to read, D44) and returns the JSON reply. */
export const aiServiceBytes = async <T = unknown>(actor: Actor, path: string, body: Buffer, timeoutMs = 120_000): Promise<T> => {
  const response = await fetch(`${AI_SERVICE_URL}${path}`, {
    method: 'POST',
    headers: { ...headersFor(actor), 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new AiServiceError(response.status, await readError(response));
  return (await response.json()) as T;
};

export { readError as readAiServiceError };
