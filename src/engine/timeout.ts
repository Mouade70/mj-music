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

/** Hard deadline for any promise (response-body reads, Web Locks,
 *  whole multi-query loads). fetchWithTimeout only bounds the wait
 *  for response HEADERS — a body that trickles forever, or a lock
 *  another tab never releases, otherwise hangs the caller (this is
 *  how Admin sat on "Loading…" forever). The underlying work is not
 *  cancelled; the caller just stops waiting for it. */
export function withTimeout<T>(p: Promise<T>, ms: number, label = 'timeout'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(label)), Math.max(1, ms));
  });
  // If the deadline wins, a later rejection of p must not surface as
  // an unhandled rejection.
  p.catch(() => { /* deadline already reported */ });
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer));
}

export const isTimeoutError = (e: unknown) =>
  e instanceof Error && /timeout|timed out|abort/i.test(e.message);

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
