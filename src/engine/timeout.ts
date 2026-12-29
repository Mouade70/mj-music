/** Fetch with a hard deadline. Every external source must use this (or an
 * equivalent AbortController): a hung catalogue/CDN/Auth endpoint must
 * never hang search, sync, import or playback recovery forever.
 * A caller-supplied signal is honoured alongside the deadline. */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  ms = 12_000,
): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), Math.max(1, ms));
  const caller = init.signal;
  const onAbort = () => ctrl.abort(caller?.reason);
  if (caller?.aborted) onAbort();
  else caller?.addEventListener('abort', onAbort, { once: true });
  try {
    return await fetch(input, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', onAbort);
  }
}

/** Deadline signal for APIs that take a signal but are not fetch. */
export function timeoutSignal(ms: number, caller?: AbortSignal): AbortSignal {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('timeout')), Math.max(1, ms));
  const done = () => clearTimeout(timer);
  ctrl.signal.addEventListener('abort', done, { once: true });
  if (caller?.aborted) ctrl.abort(caller.reason);
  else caller?.addEventListener('abort', () => ctrl.abort(caller.reason), { once: true });
  return ctrl.signal;
}
