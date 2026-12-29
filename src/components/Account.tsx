import { useCallback, useEffect, useState } from 'react';
import type { Lang } from '../i18n';
import {
  currentSession, signUp, signIn,
  signInWithGoogle, signOut, fetchMyProfile, updateMyProfile, uploadAvatar,
  pushLibrary, pullLibrary, syncStatus, fetchAppConfig, adminListUsers, adminSetRole,
  adminSaveConfig, adminSetBanned, type AccountProfile, type AdminUser,
} from '../engine/supabase';
import { countryName, flagUrl } from '../engine/profile';

const L = {
  en: {
    account: 'Account', guest: 'Guest', guestSub: 'Sign in to sync your library and taste across devices.',
    email: 'Email', password: 'Password', signIn: 'Sign In', signUp: 'Create Account', google: 'Continue with Google',
    confirm: 'Check your email for the verification code, then sign in with it.', 
    syncNow: 'Sync Now', pull: 'Download My Library', synced: 'Synced', pulled: 'Library downloaded',
    signOut: 'Sign Out', avatar: 'Change Photo', admin: 'Admin', users: 'Users',
    announcement: 'Announcement', save: 'Save', role: 'Role',
    playlists: 'playlists', favorites: 'favorites', history: 'history', taste: 'taste',
    ban: 'Ban', unban: 'Unban', banned: 'Banned', localOnly: 'Only your account, taste and library sync. Downloads stay on this device.',
  },
  ar: {
    account: 'الحساب', guest: 'ضيف', guestSub: 'سجّل دخولك لمزامنة مكتبتك وذوقك بين أجهزتك.',
    email: 'البريد الإلكتروني', password: 'كلمة السر', signIn: 'تسجيل الدخول', signUp: 'إنشاء حساب', google: 'المتابعة بـGoogle',
    confirm: 'تحقق من بريدك، وصلك رمز التحقق، ثم سجّل الدخول به.', 
    syncNow: 'مزامنة الآن', pull: 'تنزيل مكتبتي', synced: 'تمت المزامنة', pulled: 'نزلت المكتبة',
    signOut: 'تسجيل الخروج', avatar: 'تغيير الصورة', admin: 'Admin', users: 'المستخدمون',
    announcement: 'إعلان', save: 'حفظ', role: 'الدور',
    playlists: 'قوائم', favorites: 'مفضلة', history: 'سجل', taste: 'ذوق',
    ban: 'حظر', unban: 'رفع الحظر', banned: 'محظور', localOnly: 'تتزامن فقط حسابك وذوقك ومكتبتك. التنزيلات تبقى على هذا الجهاز.',
  },
} as const;

export function AccountPanel({ lang, name, country, onProfile }: {
  lang: Lang; name: string; country: string;
  onProfile: (name: string, country: string, avatarUrl?: string) => void;
}) {
  const t = lang === 'ar' ? L.ar : L.en;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [me, setMe] = useState<AccountProfile | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const [adminErr, setAdminErr] = useState('');
  const [sync, setSync] = useState(syncStatus());
  useEffect(() => {
    const on = (e: Event) => setSync((e as CustomEvent).detail);
    window.addEventListener('mj-sync', on);
    return () => window.removeEventListener('mj-sync', on);
  }, []);
  const session = currentSession();

  const refresh = useCallback(async () => {
    if (!currentSession()) { setMe(null); return; }
    try {
      const p = await fetchMyProfile();
      setMe(p);
      if (p) onProfile(p.name || name, p.country && p.country !== 'global' ? p.country : country, p.avatarUrl || undefined);
      if (p?.role === 'admin') {
        try { setUsers(await adminListUsers()); setAdminErr(''); }
        catch (e) { setAdminErr(e instanceof Error ? e.message : 'error'); }
        const c = await fetchAppConfig().catch(() => null);
        setAnnouncement(c?.announcement || '');
      }
    } catch (e) { setAdminErr(e instanceof Error ? e.message : 'error'); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    void refresh();
    const on = () => void refresh();
    window.addEventListener('mj-account', on);
    return () => window.removeEventListener('mj-account', on);
  }, [refresh]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg('');
    try { setMsg(await fn()); } catch (e) { setMsg(e instanceof Error ? e.message : 'error'); }
    setBusy(false);
    void refresh();
  };

  const initials = (me?.name || name || me?.email || session?.email || 'MJ').slice(0, 2).toUpperCase();
  return <>
    <div className="settings-group account-card">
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
          onClick={() => void run(async () => { await signIn(email, password); await pullLibrary().catch(() => false); return t.synced; })}>
          {t.signIn}</button>
        <button type="button" className="btn account-secondary" disabled={busy}
          onClick={() => { void signInWithGoogle().catch((e) => setMsg(String(e))); }}>
          {t.google}</button>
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
          })}><span>{t.syncNow}</span></button>
        <button type="button" className="settings-row settings-link account-row" disabled={busy}
          onClick={() => void run(async () => { await pullLibrary(); return t.pulled; })}>
          <span>{t.pull}</span></button>
        <button type="button" className="settings-row settings-link account-row account-signout" disabled={busy}
          onClick={() => void run(async () => { await signOut(); return ''; })}>
          <span>{t.signOut}</span></button>
      </div>}
      {session && <p className="settings-footnote" role="status">{
        sync.state === 'syncing' ? (lang === 'ar' ? 'جاري رفع مكتبتك…' : 'Uploading your library…')
        : sync.state === 'ok' ? (lang === 'ar' ? 'مكتبتك محفوظة في حسابك ✓' : 'Library saved to your account ✓')
        : sync.state === 'error' ? (lang === 'ar' ? 'الرفع فشل، اضغط مزامنة الآن' : 'Upload failed, tap Sync Now')
        : ''}</p>}
      {msg && <p className="account-msg" role="status">{msg}</p>}
    </div>
    {session && <p className="settings-footnote">{t.localOnly}</p>}

    {me?.role === 'admin' && <>
      <h2 className="settings-heading">{t.admin} · {t.users} ({users.length})</h2>
      {adminErr && <p className="account-msg" role="alert">{adminErr}</p>}
      <div className="settings-group account-box">
        {users.map((u) => (
          <div key={u.id} className="admin-user">
            {u.avatarUrl
              ? <img className="account-avatar small" src={u.avatarUrl} alt="" />
              : <span className="account-avatar small account-initials">{(u.name || u.email).slice(0, 2).toUpperCase()}</span>}
            <span className="account-id">
              <strong>{u.name || u.email}</strong>
              <span className="dim">{u.email} · {countryName(u.country, lang)} · {u.playlistCount} {t.playlists} · {u.favoriteCount} {t.favorites} · {u.historyCount} {t.history} · {t.taste} {u.tasteStrength}</span>
            </span>
            {u.banned && <span className="account-role">{t.banned}</span>}
            <button type="button" className="btn btn-small" disabled={busy}
              onClick={() => void run(async () => {
                await adminSetBanned(u.id, !u.banned);
                setUsers(await adminListUsers());
                return t.synced;
              })}>{u.banned ? t.unban : t.ban}</button>
            <select className="settings-select" value={u.role} aria-label={t.role}
              onChange={(e) => void run(async () => {
                await adminSetRole(u.id, e.target.value as 'user' | 'admin');
                setUsers(await adminListUsers());
                return t.synced;
              })}>
              <option value="user">user</option>
              <option value="admin">admin</option>
            </select>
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
