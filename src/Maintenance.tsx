// Maintenance screen shown while MAINTENANCE_MODE is on
// (src/maintenance.ts). Self-contained: no engine, no account, no
// network — just the message, in the MJ Music identity.
export default function Maintenance() {
  document.title = 'MJ Music — Maintenance';
  // No white instant-shell flash over the dark maintenance screen.
  document.getElementById('mj-shell')?.remove();
  return (
    <main className="mj-maint" role="status" aria-live="polite">
      <style>{css}</style>
      <div className="mj-maint-glow" aria-hidden="true" />
      <div className="mj-maint-card">
        <div className="mj-maint-logo" aria-hidden="true">
          <i /><i /><i /><i /><i />
        </div>
        <p className="mj-maint-brand">MJ MUSIC</p>
        <p className="mj-maint-pill">
          <span className="mj-maint-dot" aria-hidden="true" />
          Maintenance in progress
        </p>
        <h1>We&rsquo;re rebuilding<br />the engine.</h1>
        <p className="mj-maint-body">
          MJ Music is temporarily offline while we make repairs and
          replace the engine under the hood. We&rsquo;re doing this to
          bring you a faster, stronger and smoother listening experience.
        </p>
        <div className="mj-maint-eq" aria-hidden="true">
          <i /><i /><i /><i /><i /><i /><i />
        </div>
        <p className="mj-maint-safe">
          Your account, library and downloads are safe — nothing is lost.
        </p>
        <p className="mj-maint-back">
          We&rsquo;ll be back soon. Better, faster, stronger.
        </p>
      </div>
      <p className="mj-maint-foot">MJ Music — full songs only.</p>
    </main>
  );
}

const css = `
.mj-maint{position:fixed;inset:0;overflow:auto;display:flex;flex-direction:column;
  align-items:center;justify-content:center;gap:28px;padding:32px 20px calc(28px + env(safe-area-inset-bottom));
  background:#050506;color:#fff;text-align:center;
  font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}
.mj-maint-glow{position:fixed;inset:auto -20% -45% -20%;height:70%;
  background:radial-gradient(50% 60% at 50% 100%,rgba(250,45,72,.34),rgba(255,122,24,.12) 55%,transparent 75%);
  pointer-events:none}
.mj-maint-card{position:relative;max-width:560px;width:100%;display:flex;flex-direction:column;
  align-items:center;animation:mj-maint-in .7s cubic-bezier(.22,1,.36,1) both}
@keyframes mj-maint-in{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}
.mj-maint-logo{width:84px;height:84px;border-radius:22px;background:#101013;
  border:1px solid rgba(255,255,255,.09);display:flex;align-items:center;justify-content:center;gap:6px;
  box-shadow:0 24px 60px rgba(250,45,72,.22)}
.mj-maint-logo i{display:block;width:8px;border-radius:4px;
  background:linear-gradient(180deg,#ff5c73,#fa2d48 55%,#ff7a18)}
.mj-maint-logo i:nth-child(1){height:38px}.mj-maint-logo i:nth-child(2){height:20px}
.mj-maint-logo i:nth-child(3){height:46px}.mj-maint-logo i:nth-child(4){height:20px}
.mj-maint-logo i:nth-child(5){height:38px}
.mj-maint-brand{margin:22px 0 0;font-size:13px;font-weight:800;letter-spacing:.42em;text-indent:.42em;color:rgba(255,255,255,.72)}
.mj-maint-pill{margin:20px 0 0;display:inline-flex;align-items:center;gap:8px;padding:8px 16px;
  border-radius:999px;background:rgba(250,45,72,.14);border:1px solid rgba(250,45,72,.4);
  color:#ff8fa0;font-size:13px;font-weight:700;letter-spacing:.04em}
.mj-maint-dot{width:8px;height:8px;border-radius:50%;background:#fa2d48;animation:mj-maint-pulse 1.6s ease-in-out infinite}
@keyframes mj-maint-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.8)}}
.mj-maint h1{margin:26px 0 0;font-size:clamp(38px,9vw,58px);line-height:1.06;font-weight:800;letter-spacing:-.03em}
.mj-maint-body{margin:20px 0 0;font-size:17px;line-height:1.65;color:rgba(255,255,255,.72);max-width:480px}
.mj-maint-eq{display:flex;align-items:flex-end;gap:6px;height:34px;margin:34px 0 0}
.mj-maint-eq i{display:block;width:6px;border-radius:3px;background:linear-gradient(180deg,#ff5c73,#fa2d48 60%,#ff7a18);
  animation:mj-maint-eq 1.15s ease-in-out infinite}
.mj-maint-eq i:nth-child(1){height:40%;animation-delay:0s}
.mj-maint-eq i:nth-child(2){height:75%;animation-delay:.14s}
.mj-maint-eq i:nth-child(3){height:100%;animation-delay:.28s}
.mj-maint-eq i:nth-child(4){height:58%;animation-delay:.42s}
.mj-maint-eq i:nth-child(5){height:88%;animation-delay:.56s}
.mj-maint-eq i:nth-child(6){height:48%;animation-delay:.7s}
.mj-maint-eq i:nth-child(7){height:68%;animation-delay:.84s}
@keyframes mj-maint-eq{0%,100%{transform:scaleY(.45)}50%{transform:scaleY(1)}}
.mj-maint-safe{margin:30px 0 0;font-size:15px;font-weight:600;color:rgba(255,255,255,.88)}
.mj-maint-back{margin:10px 0 0;font-size:15px;color:rgba(255,255,255,.55)}
.mj-maint-foot{position:relative;margin:0;font-size:12.5px;letter-spacing:.14em;color:rgba(255,255,255,.38)}
@media (prefers-reduced-motion:reduce){
  .mj-maint-card,.mj-maint-dot,.mj-maint-eq i{animation:none}
}
`;
