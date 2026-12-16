/**
 * The only place that calls the backend. The session is an HttpOnly cookie that
 * scripts cannot read, so there is no token here, and nothing is ever logged.
 */
const API_URL = process.env.NEXT_PUBLIC_API_URL;
// Built into the pages. Without it, this stops the build instead of making a panel that cannot reach anything.
if (!API_URL || !URL.canParse(API_URL)) throw new Error('Set NEXT_PUBLIC_API_URL to the address of the backend, for example https://api.your-domain.');
const BASE = `${API_URL.replace(/\/+$/, '')}/api/admin`;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    /** Messages keyed by input name, from a 422. */
    readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** The request never reached the server, or the answer never came back. */
export class NetworkError extends Error {
  name = 'NetworkError';
}

type Options = { method?: 'GET' | 'POST' | 'PUT'; query?: Record<string, string | number | undefined>; body?: object; signal?: AbortSignal };

export async function request<T = void>(path: string, { method = 'GET', query = {}, body, signal }: Options = {}): Promise<T> {
  const search = new URLSearchParams(Object.entries(query).flatMap(([key, value]) => (value === undefined || value === '' ? [] : [[key, String(value)]])));
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}${search.size ? `?${search}` : ''}`, {
      method,
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      // The cookie belongs to the host of the API, and browsers leave it out of requests to another host without this.
      credentials: 'include',
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new NetworkError();
  }
  if (response.ok) return (response.status === 204 ? undefined : await response.json()) as T;
  const { message = '', code, fieldErrors } = (await response.json().catch(() => ({}))) as { message?: string; code?: string; fieldErrors?: Record<string, string> };
  throw new ApiError(response.status, message, code, fieldErrors);
}

/** What to tell the person. The server writes its refusals for people. A failure of its own says nothing useful. */
export function messageOf(error: unknown): string {
  if (error instanceof NetworkError) return 'SportVenue cannot be reached. Check your connection and try again.';
  if (error instanceof ApiError && error.status < 500 && error.message) return error.message;
  return 'Something went wrong. Try again in a moment.';
}
