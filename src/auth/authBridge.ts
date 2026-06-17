/**
 * authBridge — a tiny shared accessor so the standalone providers
 * (Diagnostics / CodeActions / InlineCompletion), which make their own fetch
 * calls, can attach the current Bearer token without each holding an AuthManager.
 */
let tokenProvider: (() => Promise<string | undefined>) | undefined;

export function setAuthTokenProvider(fn: () => Promise<string | undefined>): void {
  tokenProvider = fn;
}

/** Returns an Authorization header for the current session, or {} if signed out. */
export async function authHeaders(): Promise<Record<string, string>> {
  const token = tokenProvider ? await tokenProvider() : undefined;
  return token ? { Authorization: `Bearer ${token}` } : {};
}