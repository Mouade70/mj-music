import { useCallback, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { LottieView, Spinner } from './anim';
import { trapIndex } from '../ui-helpers';

/* ------------------------------------------------------------------ */
/* Unified loading / empty / error / retry state                       */
/* One component for every surface so a failed load never looks like  */
/* an empty library, a loading list never flashes "nothing here",     */
/* and every error offers the same retry affordance.                  */
/* ------------------------------------------------------------------ */
export type StateKind = 'loading' | 'empty' | 'error';

export function StateView({ kind, title, hint, actionLabel, onAction, compact, children }: {
  kind: StateKind;
  title: string;
  hint?: string;
  actionLabel?: string;
  onAction?: () => void;
  compact?: boolean;
  children?: ReactNode;
}) {
  if (kind === 'loading') return (
    <div className={`state-view state-loading${compact ? ' compact' : ''}`}
      role="status" aria-busy="true" data-state="loading">
      <span className="state-spinner"><Spinner size={compact ? 22 : 30} label={title} /></span>
      <strong>{title}</strong>
      {!compact && <div className="rows state-skeletons" aria-hidden="true">
        {[1, 2, 3].map((i) => <div key={i} className="row skeleton" />)}
      </div>}
      {children}
    </div>
  );
  return (
    <div className={`state-view empty-state state-${kind}${compact ? ' compact' : ''}`}
      role={kind === 'error' ? 'alert' : 'status'} data-state={kind}>
      <LottieView kind="empty" size={compact ? 96 : 150} label={title} />
      <h2>{title}</h2>
      {hint && <p>{hint}</p>}
      {children}
      {actionLabel && onAction && (
        <button type="button" className="btn btn-primary state-action" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Dialog focus trap + focus return + Escape                           */
/* - On mount: remember the opener, move focus inside (an element     */
/*   with [data-autofocus] or autoFocus wins, else the container).    */
/* - Tab / Shift+Tab cycle inside the topmost dialog only.            */
/* - Escape calls onEscape (when provided) for the topmost dialog.    */
/* - On unmount: focus returns to the opener if it is still mounted.  */
/* ------------------------------------------------------------------ */
const trapStack: symbol[] = [];
const FOCUSABLE = [
  'a[href]', 'button:not([disabled])', 'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])', 'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])', '[contenteditable="true"]',
].join(',');

const focusablesIn = (root: HTMLElement): HTMLElement[] =>
  [...root.querySelectorAll<HTMLElement>(FOCUSABLE)]
    .filter((el) => !el.hasAttribute('disabled') && el.getClientRects().length > 0);

export function useFocusTrap<T extends HTMLElement>(
  onEscape?: () => void,
): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const token = Symbol('dialog');
    trapStack.push(token);
    const opener = document.activeElement instanceof HTMLElement
      ? document.activeElement : null;
    // Focus inside unless React autoFocus already landed in the dialog.
    if (!root.contains(document.activeElement)) {
      const preferred = root.querySelector<HTMLElement>('[data-autofocus]');
      (preferred && preferred.getClientRects().length ? preferred : root).focus();
    }
    const onKey = (e: KeyboardEvent) => {
      if (trapStack[trapStack.length - 1] !== token) return; // topmost only
      if (e.key === 'Escape' && escapeRef.current) {
        e.preventDefault(); e.stopPropagation();
        escapeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = focusablesIn(root);
      if (!items.length) { e.preventDefault(); root.focus(); return; }
      const current = items.indexOf(document.activeElement as HTMLElement);
      // Let the browser handle Tab inside the dialog; only wrap at the
      // edges (or pull focus back in when it escaped to the page).
      const atEdge = current === -1
        || (e.shiftKey && current === 0)
        || (!e.shiftKey && current === items.length - 1);
      if (!atEdge) return;
      e.preventDefault();
      items[trapIndex(items.length, current, e.shiftKey)].focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      const i = trapStack.indexOf(token);
      if (i >= 0) trapStack.splice(i, 1);
      // Return focus to the opener (mini player, row button, …). If it
      // unmounted with the dialog, leave focus where the browser put it.
      if (opener && opener.isConnected && opener !== document.body)
        opener.focus({ preventScroll: true });
    };
    // Mount-only: dialogs mount when they open and unmount when closed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return ref;
}

/* ------------------------------------------------------------------ */
/* Android/browser back for a local sheet/dialog                       */
/* Opening pushes one history entry carrying the current nav id, so   */
/* back closes the sheet instead of leaving the screen. Closing via   */
/* the UI goes through history.back() so no dead entry is left for    */
/* the next back press to waste itself on.                            */
/* ------------------------------------------------------------------ */
let overlaySeq = 0;

export function useBackOverlay(open: boolean, onClose: () => void): () => void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const tokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const token = `mj-overlay-${++overlaySeq}`;
    tokenRef.current = token;
    const navId = (history.state as { mjNav?: number } | null)?.mjNav;
    history.pushState({ mjNav: navId, mjOverlay: token }, '', location.href);
    const onPop = () => {
      const state = history.state as { mjOverlay?: string } | null;
      if (state?.mjOverlay !== token) closeRef.current();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (tokenRef.current === token) tokenRef.current = null;
    };
  }, [open ]);

  return useCallback(() => {
    const token = tokenRef.current;
    const state = history.state as { mjOverlay?: string } | null;
    if (token && state?.mjOverlay === token) history.back(); // popstate closes
    else closeRef.current();
  }, []);
}
