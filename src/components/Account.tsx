import { useCallback, useEffect, useRef, useState } from 'react';
import { T, localizeError, type Lang } from '../i18n';
import {
  currentSession, signUp, signIn,
  signInWithGoogle, signOut, fetchMyProfile, updateMyProfile, uploadAvatar,
  pushLibrary, pullLibrary, runLibrarySync, syncStatus, fetchAppConfig, adminListUsers, adminSetRole,
  adminSaveConfig, adminSetBanned, requestAccountDeletion, deleteMyAccount,
  deletionReadyToConfirm, deleteIntent, clearDeleteIntent,
  type AccountProfile, type AdminUser,
} from '../engine/supabase';
import { countryName, flagUrl } from '../engine/profile';
import { useBackOverlay, useFocusTrap } from './ui';


export function AccountPanel({ lang, name, country, onProfile, adminOnly = false }: {
  lang: Lang; name: string; country: string; adminOnly?: boolean;
  onProfile: (name: string, country: string, avatarUrl?: string) => void;
}) {
  const base = T[lang];
  const t = { ...base, guestSub: base.guestSub, confirm: base.confirmEmailSignIn, pull: base.pullLibraryLabel, avatar: base.changePhoto, admin: base.adminLabel, localOnly: base.localOnly };
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [me, setMe] = useState<AccountProfile | null>(null);
  const [msg, setMsg] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const [adminErr, setAdminErr] = useState('');
  const [adminLoading, setAdminLoading] = useState(true);
  const [sync, setSync] = useState(syncStatus());
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteUnderstand, setDeleteUnderstand] = useState(false);
  const [, setDeleteTick] = useState(0);
  useEffect(() => {
    const on = (e: Event) => setSync((e as CustomEvent).detail);
    window.addEventListener('mj-sync', on);
    return () => window.removeEventListener('mj-sync', on);
  }, []);
  const session = currentSession();

  /* Refresh race guard: overlapping refreshes (mount + mj-account +
     poll + post-action) used to resolve out of order, so a slow
     older admin list overwrote a newer one — new accounts flickered
     in and out. Only the latest refresh may write state, and a
     failed list fetch keeps the users already on screen. */
  const refreshSeq = useRef(0);
  const refresh = useCallback(async () => {
    const seq = ++refreshSeq.current;
    if (!currentSession()) { setMe(null); setUsers([]); setAdminLoading(false); return; }
    try {
      const p = await fetchMyProfile();
      if (seq !== refreshSeq.current) return;
      setMe(p);
      if (p) onProfile(p.name || name, p.country && p.country !== 'global' ? p.country : country, p.avatarUrl || undefined);
      if (p?.role === 'admin') {
        try {
          const list = await adminListUsers();
          if (seq !== refreshSeq.current) return;
          setUsers(list); setAdminErr('');
        } catch (e) { if (seq === refreshSeq.current) setAdminErr(localizeError(e, base)); }
        const c = await fetchAppConfig().catch(() => null);
        if (seq === refreshSeq.current) setAnnouncement(c?.announcement || '');
      } else setUsers([]);
    } catch (e) { if (seq === refreshSeq.current) setAdminErr(localizeError(e, base)); }
    if (seq === refreshSeq.current) setAdminLoading(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    void refresh();
    const on = () => void refresh();
    window.addEventListener('mj-account', on);
    return () => window.removeEventListener('mj-account', on);
  }, [refresh]);
  /* Admin list stays live while the panel is open: new signups and
     fresh device/last-use records appear without leaving Settings.
     The list query is light now (counts RPC), 30s + focus is cheap. */
  const isAdmin = me?.role === 'admin';
  useEffect(() => {
    if (!isAdmin) return;
    const poll = () => {
      if (document.visibilityState !== 'visible') return;
      const seq = ++refreshSeq.current;
      void adminListUsers()
        .then((list) => { if (seq === refreshSeq.current) { setUsers(list); setAdminErr(''); } })
        .catch(() => { /* keep the list on screen */ });
    };
    const id = setInterval(poll, 30_000);
    window.addEventListener('focus', poll);
    return () => { clearInterval(id); window.removeEventListener('focus', poll); };
  }, [isAdmin]);

  const run = async (fn: () => Promise<string>) => {
    if (busy) return;
    setBusy(true); setMsg(null);
    try { const text = await fn(); if (text) setMsg({ text, kind: 'ok' }); }
    catch (e) { setMsg({ text: localizeError(e, base), kind: 'error' }); }
    setBusy(false);
    void refresh();
  };

  const initials = (me?.name || name || me?.email || session?.email || 'MJ').slice(0, 2).toUpperCase();
  return <>
    {!adminOnly && <><div className="settings-group account-card">
      <div className="account-head">
        {me?.avatarUrl
          ? <img className="account-avatar" src={me.avatarUrl} alt="" />
          : <span className="account-avatar account-initials" aria-hidden="true">{initials}</span>}
        <span className="account-id">
          <strong>{me?.name || name || (session ? session.email : t.guest)}</strong>
          <span className="dim">{session ? (me?.email || session.email) : t.guestSub}</span>
          <span className="country-chip">
            {flagUrl(country)
              ? <img className="flag-img flag-chip" src={flagUrl(country)!} srcSet={`${flagUrl(country)} 1x, ${flagUrl(country, 80)} 2x`} alt="" aria-hidden="true" loading="lazy" />
              : null}
            {countryName(country, lang)}
          </span>
        </span>
        {me?.role === 'admin' && <span className="account-role">{t.admin}</span>}
      </div>

      {!session && <div className="account-form">
        <input className="account-input" value={email} onChange={(e) => setEmail(e.target.value)}
          placeholder={t.email} aria-label={t.email} type="email" autoComplete="email" dir="ltr" />
        <input className="account-input" value={password} onChange={(e) => setPassword(e.target.value)}
          placeholder={t.password} aria-label={t.password} type="password" autoComplete="current-password" dir="ltr" />
        <button type="button" className="btn btn-primary account-primary" disabled={busy || !email || !password}
          onClick={() => void run(async () => { await signIn(email, password); await pullLibrary().catch(() => false); await runLibrarySync().catch(() => false); return t.synced; })}>
          {t.signIn}</button>
        <button type="button" className="btn account-secondary" disabled={busy}
          onClick={() => { void signInWithGoogle().catch((e) => setMsg({ text: localizeError(e, base), kind: 'error' })); }}>
          {t.continueGoogle}</button>
        <button type="button" className="account-text-btn" disabled={busy || !email || password.length < 6}
          onClick={() => void run(async () =>
            (await signUp(email, password, name, country)) === 'confirm-email' ? t.confirm : t.synced)}>
          {t.signUp}</button>
      </div>}

      {session && <div className="account-rows">
        {me && <label className="settings-row settings-link account-row">
          <span>{t.avatar}</span>
          <input type="file" accept="image/*" hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(async () => { await uploadAvatar(f); return t.synced; }); }} />
        </label>}
        <button type="button" className="settings-row settings-link account-row" disabled={busy}
          onClick={() => void run(async () => {
            if (me) await updateMyProfile({ name, country });
            const r = await pushLibrary();
            return `${t.synced} · ${r.playlists} ${t.playlists} · ${r.favorites} ${t.favorites}`;
          })}><span>{base.uploadToAccount}</span></button>
        <button type="button" className="settings-row settings-link account-row" disabled={busy}
          onClick={() => void run(async () => { await pullLibrary(); return t.pulled; })}>
          <span>{t.pull}</span></button>
        <button type="button" className="settings-row settings-link account-row account-signout" disabled={busy}
          onClick={() => void run(async () => { await signOut(); return ''; })}>
          <span>{t.signOut}</span></button>
        <button type="button" className="settings-row settings-link account-row account-delete-row" disabled={busy}
          aria-expanded={deleteOpen}
          onClick={() => setDeleteOpen((v) => !v)}>
          <span>{base.deleteAccount}</span></button>
        {deleteOpen && <div className="account-delete" role="group" aria-label={base.deleteAccount}>
          <p>{base.deleteAccountBody.replace('{email}', me?.email || session.email)}</p>
          {deletionReadyToConfirm()
            ? <>
              <label className="account-delete-check">
                <input type="checkbox" checked={deleteUnderstand}
                  onChange={(e) => setDeleteUnderstand(e.target.checked)} />
                <span>{base.deleteAccountUnderstand}</span>
              </label>
              <button type="button" className="btn account-delete-btn" disabled={busy || !deleteUnderstand}
                onClick={() => void run(async () => {
                  await deleteMyAccount();
                  setDeleteTick((v) => v + 1);
                  return base.deleteAccountDone;
                })}>{base.deleteAccountConfirm}</button>
            </>
            : <>
              {deleteIntent() && <p role="status">
                {base.deleteAccountSent.replace('{email}', deleteIntent()!.email)}</p>}
              <button type="button" className="btn account-delete-btn" disabled={busy}
                onClick={() => void run(async () => {
                  const intent = await requestAccountDeletion();
                  setDeleteTick((v) => v + 1);
                  return base.deleteAccountSent.replace('{email}', intent.email);
                })}>{base.deleteAccountSend}</button>
            </>}
        </div>}
      </div>}
      {session && <p className="settings-footnote" role="status">{
        sync.state === 'syncing' ? base.libraryUploading
        : sync.state === 'ok' ? `${base.librarySaved} ✓`
        : sync.state === 'error' ? base.libraryUploadFailed
        : ''}</p>}
      {msg && <p className="account-msg" role={msg.kind === 'error' ? 'alert' : 'status'}>{msg.text}</p>}
    </div>
    {session && <p className="settings-footnote">{t.localOnly}</p>}</>}
    {adminOnly && adminLoading && <p className="settings-footnote" role="status">{base.loading}</p>}
    {adminOnly && !adminLoading && me?.role !== 'admin' && <p className="account-msg" role="alert">{adminErr || base.genericError}</p>}

    {me?.role === 'admin' && <>
      <h2 className="settings-heading">{t.admin} · {t.users} ({users.length})</h2>
      {adminErr && <p className="account-msg" role="alert">{adminErr}</p>}
      <div className="settings-group account-box">
        {users.map((u) => (
          <div key={u.id} className="admin-user-wrap">
          <div className="admin-user">
            <div className="admin-user-head">
              {u.avatarUrl
                ? <img className="account-avatar small" src={u.avatarUrl} alt="" />
                : <span className="account-avatar small account-initials">{(u.name || u.email).slice(0, 2).toUpperCase()}</span>}
              <span className="account-id admin-identity">
                <strong>{u.name || u.email}</strong>
                <span className="dim admin-email" dir="ltr">{u.email}</span>
              </span>
              {u.banned && <span className="account-role">{t.banned}</span>}
            </div>
            <div className="admin-user-meta">
              <span className="dim admin-meta">
                {flagUrl(u.country) && <img className="flag-img flag-chip" src={flagUrl(u.country)!} alt="" aria-hidden="true" loading="lazy" />}
                {base.chosenCountry}: {countryName(u.country, lang)}
                {' · '}
                {u.ipCountry && flagUrl(u.ipCountry) && <img className="flag-img flag-chip" src={flagUrl(u.ipCountry)!} alt="" aria-hidden="true" loading="lazy" />}
                {base.ipCountry}: {u.ipCountry ? countryName(u.ipCountry, lang) : '—'}
              </span>
              <span className="dim">
                {base.lastUse}: {u.lastUseAt ? new Date(u.lastUseAt).toLocaleString(lang) : '—'}
                {u.lastPlatform ? ` · ${base.platformLabel}: ${u.lastPlatform}` : ''}
              </span>
              <span className="dim">{u.playlistCount} {t.playlists} · {u.favoriteCount} {t.favorites} · {u.historyCount} {t.history} · {t.taste} {u.tasteStrength}</span>
            </div>
            <div className="admin-user-controls">
              <button type="button" className="btn btn-small" disabled={busy}
                onClick={() => void run(async () => {
                  const row = await adminSetBanned(u.id, !u.banned);
                  // Patch the row in place; run()'s refresh reconciles.
                  // (Refetching the whole list here AND in refresh was
                  // the double-fetch flicker after every admin action.)
                  setUsers((prev) => prev.map((x) => x.id === u.id
                    ? { ...x, banned: !!row.banned, banReason: row.ban_reason || '' } : x));
                  return t.synced;
                })}>{u.banned ? t.unban : t.ban}</button>
              <select className="settings-select" value={u.role} aria-label={t.role}
                onChange={(e) => void run(async () => {
                  const role = e.target.value as 'user' | 'admin';
                  await adminSetRole(u.id, role);
                  setUsers((prev) => prev.map((x) => x.id === u.id ? { ...x, role } : x));
                  return t.synced;
                })}>
                <option value="user">{base.userLabel}</option>
                <option value="admin">{base.adminLabel}</option>
              </select>
            </div>
          </div>
          {u.devices.length > 0 && <ul className="admin-devices" aria-label={base.devices}>
            {u.devices.map((d, i) => (
              <li key={i}>
                <strong>{d.model || base[`device${d.deviceType[0].toUpperCase()}${d.deviceType.slice(1)}` as keyof typeof base]}</strong>
                <span>{base[`device${d.deviceType[0].toUpperCase()}${d.deviceType.slice(1)}` as keyof typeof base]}
                  {d.os ? ` · ${d.os}` : ''}{d.browser ? ` · ${d.browser}` : ''}
                  {d.platform ? ` · ${base.platformLabel}: ${d.platform}` : ''}
                  {d.ipCountry ? ` · ${base.ipCountry}: ${countryName(d.ipCountry, lang)}` : ''}
                  {d.lastSeenAt ? ` · ${base.lastUse} ${new Date(d.lastSeenAt).toLocaleString(lang)}` : ''}</span>
              </li>))}
          </ul>}
          </div>
        ))}
        <label className="account-note">{t.announcement}
          <input className="account-input" value={announcement} maxLength={280}
            onChange={(e) => setAnnouncement(e.target.value)} aria-label={t.announcement} />
        </label>
        <button type="button" className="btn btn-primary" disabled={busy}
          onClick={() => void run(async () => {
            const c = await fetchAppConfig();
            await adminSaveConfig({ announcement, flags: c?.flags || {} });
            return t.synced;
          })}>{t.save}</button>
      </div>
    </>}
  </>;
}

/** Final deletion confirm, shown app-wide after the emailed
 *  confirmation link is clicked (fresh session proof). Renders
 *  nothing otherwise. Cancelling clears the local intent; the
 *  server request simply expires unused. */
export function DeleteAccountGate({ lang }: { lang: Lang }) {
  const [, setTick] = useState(0);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    const on = () => setTick((v) => v + 1);
    window.addEventListener('mj-account', on);
    const id = setInterval(on, 30_000);
    return () => { window.removeEventListener('mj-account', on); clearInterval(id); };
  }, []);
  const intent = deletionReadyToConfirm();
  if (!intent && !msg) return null;
  return <DeleteAccountDialog lang={lang} email={intent?.email || ''}
    msg={msg} setMsg={setMsg} onCancel={() => { clearDeleteIntent(); setTick((v) => v + 1); }} />;
}

function DeleteAccountDialog({ lang, email, msg, setMsg, onCancel }: {
  lang: Lang; email: string; msg: string;
  setMsg: (m: string) => void; onCancel: () => void;
}) {
  const base = T[lang];
  const [understand, setUnderstand] = useState(false);
  const [busy, setBusy] = useState(false);
  const close = useBackOverlay(true, onCancel);
  const ref = useFocusTrap<HTMLDivElement>(() => { if (!busy && !msg) close(); });
  return (
    <div className="sheet-backdrop delete-gate-backdrop">
      <div ref={ref} tabIndex={-1} className="sheet delete-gate"
        role="alertdialog" aria-modal="true" aria-label={base.deleteAccount}
        aria-busy={busy} onClick={(e) => e.stopPropagation()}>
        <h2>{base.deleteAccount}</h2>
        {msg
          ? <p role="status">{msg}</p>
          : <>
            <p>{base.deleteAccountBody.replace('{email}', email)}</p>
            <label className="account-delete-check">
              <input type="checkbox" checked={understand}
                onChange={(e) => setUnderstand(e.target.checked)} />
              <span>{base.deleteAccountUnderstand}</span>
            </label>
            <button type="button" className="btn account-delete-btn" disabled={busy || !understand}
              onClick={() => {
                setBusy(true);
                void deleteMyAccount()
                  .then(() => { setMsg(base.deleteAccountDone); setTimeout(() => location.reload(), 1600); })
                  .catch((e) => { setMsg(localizeError(e, base)); setBusy(false); });
              }}>{busy ? base.loading : base.deleteAccountConfirm}</button>
            <button type="button" className="btn btn-ghost" disabled={busy} data-autofocus
              onClick={close}>
              {base.cancel}</button>
          </>}
      </div>
    </div>
  );
}
