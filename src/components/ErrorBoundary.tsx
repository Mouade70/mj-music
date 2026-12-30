import { Component, type ReactNode } from 'react';

/* A render crash (or a stale lazy chunk after a deploy) used to
   unmount the whole tree and leave a plain white screen — the
   "sometimes the screen goes all white" report, 2026-12-30.
   This boundary keeps a dark, branded fallback with a reload
   action instead, and auto-reloads once for chunk-load errors
   (old HTML asking for a bundle that no longer exists). */
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error) {
    const msg = String(error?.message || error);
    const chunkGone = /loading chunk|failed to fetch dynamically|importing a module script failed/i.test(msg);
    if (chunkGone && !sessionStorage.getItem('mj-chunk-reloaded')) {
      sessionStorage.setItem('mj-chunk-reloaded', '1');
      window.location.reload();
    }
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div style={{
        position: 'fixed', inset: 0, background: '#000', color: '#fff',
        display: 'flex', flexDirection: 'column', alignItems: 'center',
        justifyContent: 'center', gap: 14, padding: 24, textAlign: 'center',
        fontFamily: '-apple-system, BlinkMacSystemFont, Inter, system-ui, sans-serif',
      }} role="alert">
        <div style={{ fontSize: 22, fontWeight: 750, letterSpacing: '-.02em' }}>MJ Music</div>
        <p style={{ margin: 0, color: 'rgba(255,255,255,.72)', maxWidth: 340, lineHeight: 1.5 }}>
          Something went wrong. Your account, library and downloads are safe.
        </p>
        <button type="button" onClick={() => window.location.reload()}
          style={{
            border: 0, borderRadius: 999, padding: '12px 26px', cursor: 'pointer',
            background: '#fa2d48', color: '#fff', fontSize: 16, fontWeight: 650,
          }}>
          Reload
        </button>
      </div>
    );
  }
}
