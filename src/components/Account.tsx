import { useCallback, useEffect, useState } from 'react';
import type { Lang } from '../i18n';
import { COUNTRIES } from '../engine/profile';
import {
  loadSupabaseConfig, saveSupabaseConfig, currentSession, signUp, signIn,
  signInWithGoogle, signOut, fetchMyProfile, updateMyProfile, uploadAvatar,
  pushLibrary, pullLibrary, fetchAppConfig, adminListUsers, adminSetRole,
  adminSaveConfig, type AccountProfile, type AdminUser,
} from '../engine/supabase';

const L = {
  en: {
    account: 'Account & Sync', setup: 'Connect Supabase (free)', setupBody: 'Create a free project at supabase.com, run supabase/schema.sql in the SQL Editor, then paste the Project URL and anon (public) key. Never paste the service_role key.',
    url: 'Project URL', anon: 'anon public key', saveCfg: 'Save & Connect', removeCfg: 'Disconnect Supabase',
    email: 'Email', password: 'Password', signIn: 'Sign In', signUp: 'Create Account', google: 'Continue with Google',
    confirm: 'Check your email to confirm, then sign in.', signedOut: 'Local only — sign in to sync your library and taste.',
    syncNow: 'Sync Now', pull: 'Download My Library', synced: 'Synced', pulled: 'Library downloaded',
    signOut: 'Sign Out', avatar: 'Profile photo', admin: 'Admin', users: 'Users',
    announcement: 'Announcement (shown to everyone)', save: 'Save', role: 'Role',
    playlists: 'playlists', favorites: 'favorites', history: 'history', taste: 'taste',
    localOnly: 'Only your account, taste and library sync. Downloads stay on this device.',
    lastfm: 'Last.fm API key (optional, smarter similar artists)',
  },
  ar: {
    account: 'الحساب والمزامنة', setup: 'ربط Supabase (مجاني)', setupBody: 'أنشئ مشروعاً مجانياً في supabase.com، شغّل supabase/schema.sql في SQL Editor، ثم الصق Project URL ومفتاح anon العام. لا تلصق مفتاح service_role أبداً.',
    url: 'رابط المشروع', anon: 'مفتاح anon العام', saveCfg: 'حفظ وربط', removeCfg: 'فصل Supabase',
    email: 'البريد الإلكتروني', password: 'كلمة السر', signIn: 'تسجيل الدخول', signUp: 'إنشاء حساب', google: 'المتابعة بـGoogle',
    confirm: 'تحقق من بريدك للتأكيد، ثم سجّل الدخول.', signedOut: 'محلي فقط — سجّل دخولك لمزامنة مكتبتك وذوقك.',
    syncNow: 'مزامنة الآن', pull: 'تنزيل مكتبتي', synced: 'تمت المزامنة', pulled: 'نزلت المكتبة',
    signOut: 'تسجيل الخروج', avatar: 'صورة الملف', admin: 'Admin', users: 'المستخدمون',
    announcement: 'إعلان (يظهر للجميع)', save: 'حفظ', role: 'الدور',
    playlists: 'قوائم', favorites: 'مفضلة', history: 'سجل', taste: 'ذوق',
    localOnly: 'تتزامن فقط حسابك وذوقك ومكتبتك. التنزيلات تبقى على هذا الجهاز.',
    lastfm: 'مفتاح Last.fm API (اختياري، فنانون مشابهون أذكى)',
  },
} as const;

export function AccountPanel({ lang, name, country, onProfile }: {
  lang: Lang; name: string; country: string;
  onProfile: (name: string, country: string) => void;
}) {
  const t = L[lang];
  const [cfg, setCfg] = useState(loadSupabaseConfig());
  const [url, setUrl] = useState(cfg?.url || '');
  const [anon, setAnon] = useState(cfg?.anonKey || '');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [me, setMe] = useState<AccountProfile | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [announcement, setAnnouncement] = useState('');
  const [lastfm, setLastfm] = useState(() => localStorage.getItem('mj-lastfm-key') || '');
  const session = currentSession();

  const refresh = useCallback(async () => {
    setCfg(loadSupabaseConfig());
    if (!currentSession()) { setMe(null); return; }
    try {
      const p = await fetchMyProfile();
      setMe(p);
      if (p) onProfile(p.name || name, p.country || country);
      if (p?.role === 'admin') {
        setUsers(await adminListUsers().catch(() => []));
        const c = await fetchAppConfig();
        setAnnouncement(c?.announcement || '');
      }
    } catch { setMe(null); }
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

  return <>
    <h2 className="settings-heading">{t.account}</h2>
    <div className="settings-group account-box">
      {!cfg && <>
        <p className="account-note"><strong>{t.setup}</strong><br />{t.setupBody}</p>
        <input className="account-input" value={url} onChange={(e) => setUrl(e.target.value)}
          placeholder="https://xxxx.supabase.co" aria-label={t.url} inputMode="url" />
        <input className="account-input" value={anon} onChange={(e) => setAnon(e.target.value)}
          placeholder={t.anon} aria-label={t.anon} />
        <button type="button" className="btn btn-primary" disabled={!url.trim() || !anon.trim()}
          onClick={() => { saveSupabaseConfig({ url: url.trim(), anonKey: anon.trim() }); void refresh(); }}>
          {t.saveCfg}</button>
      </>}
      {cfg && !session && <>
        <p className="account-note">{t.signedOut}</p>
        <input className="account-input" value={email} onChange={(e) => setEmail(e.target.value)}
          placeholder={t.email} aria-label={t.email} type="email" autoComplete="email" />
        <input className="account-input" value={password} onChange={(e) => setPassword(e.target.value)}
          placeholder={t.password} aria-label={t.password} type="password" autoComplete="current-password" />
        <div className="account-actions">
          <button type="button" className="btn btn-primary" disabled={busy || !email || !password}
            onClick={() => void run(async () => { await signIn(email, password); await pullLibrary().catch(() => false); return t.synced; })}>
            {t.signIn}</button>
          <button type="button" className="btn" disabled={busy || !email || password.length < 6}
            onClick={() => void run(async () =>
              (await signUp(email, password, name, country)) === 'confirm-email' ? t.confirm : t.synced)}>
            {t.signUp}</button>
        </div>
        <button type="button" className="btn account-google" disabled={busy}
          onClick={() => { try { signInWithGoogle(); } catch (e) { setMsg(String(e)); } }}>
          {t.google}</button>
        <button type="button" className="account-link" onClick={() => { saveSupabaseConfig(null); void refresh(); }}>
          {t.removeCfg}</button>
      </>}
      {cfg && session && me && <>
        <div className="account-head">
          {me.avatarUrl
            ? <img className="account-avatar" src={me.avatarUrl} alt="" />
            : <span className="account-avatar account-initials">{(me.name || me.email || 'MJ').slice(0, 2).toUpperCase()}</span>}
          <span className="account-id">
            <strong>{me.name || me.email}</strong>
            <span className="dim">{me.email} · {me.role}</span>
          </span>
        </div>
        <label className="btn file-btn">{t.avatar}
          <input type="file" accept="image/*" hidden
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void run(async () => { await uploadAvatar(f); return t.synced; }); }} />
        </label>
        <div className="account-actions">
          <button type="button" className="btn btn-primary" disabled={busy}
            onClick={() => void run(async () => {
              await updateMyProfile({ name, country });
              const r = await pushLibrary();
              return `${t.synced} · ${r.playlists} ${t.playlists} · ${r.favorites} ${t.favorites}`;
            })}>{t.syncNow}</button>
          <button type="button" className="btn" disabled={busy}
            onClick={() => void run(async () => { await pullLibrary(); return t.pulled; })}>{t.pull}</button>
          <button type="button" className="btn" disabled={busy}
            onClick={() => void run(async () => { await signOut(); return ''; })}>{t.signOut}</button>
        </div>
        <p className="account-note">{t.localOnly}</p>
      </>}
      {msg && <p className="import-result" role="status">{msg}</p>}
      <label className="account-note">{t.lastfm}
        <input className="account-input" value={lastfm} aria-label={t.lastfm}
          onChange={(e) => { setLastfm(e.target.value); localStorage.setItem('mj-lastfm-key', e.target.value.trim()); }} />
      </label>
    </div>

    {me?.role === 'admin' && <>
      <h2 className="settings-heading">{t.admin} · {t.users} ({users.length})</h2>
      <div className="settings-group account-box">
        {users.map((u) => (
          <div key={u.id} className="admin-user">
            {u.avatarUrl
              ? <img className="account-avatar small" src={u.avatarUrl} alt="" />
              : <span className="account-avatar small account-initials">{(u.name || u.email).slice(0, 2).toUpperCase()}</span>}
            <span className="account-id">
              <strong>{u.name || u.email}</strong>
              <span className="dim">{u.email} · {u.country} · {u.playlistCount} {t.playlists} · {u.favoriteCount} {t.favorites} · {u.historyCount} {t.history} · {t.taste} {u.tasteStrength}</span>
            </span>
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
    {/* country list kept for parity with profile settings */}
    <span hidden>{COUNTRIES.length}</span>
  </>;
}
