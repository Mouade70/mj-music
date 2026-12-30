import { useEffect, useRef, useState } from 'react';
import { LogoMark } from './Logo';
import { useFocusTrap } from './ui';
import { LANGUAGES, localizeError, type Lang, type Strings } from '../i18n';
import { COUNTRIES, countryName, detectCountryByIp, flagUrl, guessCountry, type Profile } from '../engine/profile';
import {
  clearLastAuthError, currentSession, fetchMyProfile, isValidEmail, lastAuthError, normalizeOtp,
  pullLibrary, recordMyDevice, requestPasswordReset, runLibrarySync, resendSignupCode, resetPasswordWithCode,
  signIn, signInWithGoogle, signUp, updateMyProfile, verifyEmailOtp,
} from '../engine/supabase';

type Mode = 'signin' | 'signup' | 'confirm' | 'forgot' | 'reset';

function GoogleG() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/>
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/>
    </svg>
  );
}

/** First screen: Sign In / Create Account — there is no guest mode;
 *  the app behind this gate mounts only with a real session. Email
 *  code only confirms signup. */
export function AuthGate({ t, lang, setLang, onDone }: {
  t: Strings; lang: Lang; setLang: (l: Lang) => void; onDone: (p: Profile) => void;
}) {
  const [mode, setMode] = useState<Mode>('signin');
  const [name, setName] = useState('');
  const [country, setCountry] = useState(() => { const g = guessCountry(); return g === 'global' ? '' : g; });
  const countryTouched = useRef(false);
  // Auto country by IP; a manual pick always wins and stays editable.
  useEffect(() => {
    void detectCountryByIp().then((code) => {
      if (!countryTouched.current && code !== 'global') setCountry(code);
    }).catch(() => {});
  }, []);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  // A Google return that failed before this gate mounted (deep link on
  // cold start, web redirect) left its error behind: show it once.
  const [msg, setMsg] = useState(() => {
    const err = lastAuthError();
    return err ? localizeError(err, t) : '';
  });
  useEffect(() => { clearLastAuthError(); }, []);
  const [googlePending, setGooglePending] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [cooldown, setCooldown] = useState(0);
  useEffect(() => {
    if (!cooldown) return;
    const id = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);
  const resend = () => void run(async () => {
    await resendSignupCode(email); setCooldown(30); setMsg(t.codeSent);
  });

  const finished = useRef(false);
  const finish = async () => {
    if (finished.current || !currentSession()) return;
    finished.current = true;
    /* Ensure the profile row exists NOW with the name/country from
       the form (the DB trigger normally creates it from signup
       metadata, but a missed trigger left new accounts invisible in
       Admin), then record device/IP-country/last-use. Recording is
       fire-and-forget so IP detection never stalls sign-in. */
    const me = await fetchMyProfile().catch(() => null);
    if (me && ((!me.name && name.trim()) || (me.country === 'global' && country)))
      await updateMyProfile({
        ...(me.name ? {} : { name: name.trim() }),
        ...(me.country === 'global' && country ? { country } : {}),
      }).catch(() => null);
    void recordMyDevice(true).catch(() => false);
    await pullLibrary().catch(() => false);
    // Library already on this device uploads to the account now.
    await runLibrarySync().catch(() => false);
    onDone({ name: name.trim() || me?.name || '', country: country || (me?.country && me.country !== 'global' ? me.country : guessCountry()), countrySet: true });
  };
  // OAuth return (or an existing session): never show the login form again.
  useEffect(() => {
    const complete = async () => {
      if (finished.current || !currentSession()) return;
      finished.current = true;
      const me = await fetchMyProfile().catch(() => null);
      void recordMyDevice(true).catch(() => false);
      await pullLibrary().catch(() => false);
      await runLibrarySync().catch(() => false);
      const emailName = (currentSession()?.email || '').split('@')[0];
      onDone({ name: me?.name || emailName, country: me?.country && me.country !== 'global' ? me.country : guessCountry() });
    };
    void complete();
    const on = () => {
      void complete();
      const err = lastAuthError();
      if (err) { setMsg(localizeError(err, t)); clearLastAuthError(); setGooglePending(false); }
    };
    window.addEventListener('mj-account', on);
    return () => window.removeEventListener('mj-account', on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /* Native Google leaves for a Custom Tab and returns by deep link.
     If the user backs out of the tab, no callback ever arrives: when
     the app becomes visible again and no session/error shows up within
     a grace period (the code exchange may still be in flight), unlock
     the button instead of leaving it pending forever. */
  useEffect(() => {
    if (!googlePending) return;
    let left = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onHidden = () => { left = true; };
    const onVisible = () => {
      if (!left || document.visibilityState !== 'visible') return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (!currentSession() && !lastAuthError()) setGooglePending(false);
      }, 3000);
    };
    document.addEventListener('visibilitychange', onHidden);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('blur', onHidden);
    window.addEventListener('focus', onVisible);
    return () => {
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onHidden);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('blur', onHidden);
      window.removeEventListener('focus', onVisible);
    };
  }, [googlePending]);
  const google = () => {
    if (busy || googlePending) return;
    setMsg(''); setGooglePending(true);
    void signInWithGoogle().catch((e) => {
      setGooglePending(false);
      setMsg(localizeError(e, t));
    });
    /* On success the button stays pending: web is navigating away,
       native is in the Custom Tab until the deep link (or the
       cancel detection above) resolves it. */
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg('');
    try { await fn(); } catch (e) { setMsg(localizeError(e, t)); }
    setBusy(false);
  };
  const switchMode = (m: Mode) => { setMode(m); setMsg(''); };
  /* Modal gate: Tab stays inside, focus returns to the opener on exit.
     No Escape handler — signing in is the only way out, by design. */
  const trapRef = useFocusTrap<HTMLDivElement>();
  const modeSeen = useRef(mode);
  useEffect(() => {
    if (modeSeen.current === mode) return;
    modeSeen.current = mode;
    // Mode switch replaces the form; if focus fell to <body>, pull it
    // back to the first field (autoFocus fields already took it).
    const root = trapRef.current;
    if (root && !root.contains(document.activeElement))
      (root.querySelector<HTMLElement>('input:not([type="hidden"])') || root).focus();
  }, [mode, trapRef]);

  return (
    <div ref={trapRef} tabIndex={-1} className="onboard auth-gate"
      role="dialog" aria-modal="true" aria-label={t.signIn}>
      <div className="auth-card">
        <div className="auth-top">
          <label className="auth-lang">
            <span className="sr-only">{t.language}</span>
            <select value={lang} aria-label={t.language}
              onChange={(e) => setLang(e.target.value as Lang)}>
              {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
            </select>
          </label>
        </div>

        <header className="auth-head">
          <LogoMark size={64} />
          <h1 className="auth-brand notranslate" translate="no">MJ Music</h1>
          <p className="auth-title">
            {mode === 'confirm' ? t.verificationCode
              : mode === 'signup' ? t.createAccount
              : mode === 'forgot' || mode === 'reset' ? t.resetPassword : t.welcome}
          </p>
          {(mode === 'confirm' || mode === 'reset') &&
            <p className="auth-sub">{t.checkEmail}<br /><strong dir="ltr">{email}</strong></p>}
        </header>

        {(mode === 'signin' || mode === 'signup') && (
          <div className="segmented auth-tabs" role="tablist" aria-label={t.account}>
            <button role="tab" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'active' : ''}
              onClick={() => switchMode('signin')}>{t.signIn}</button>
            <button role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'active' : ''}
              onClick={() => switchMode('signup')}>{t.signUp}</button>
          </div>
        )}

        {mode === 'confirm' ? (
          <form className="auth-form" onSubmit={(e) => { e.preventDefault();
            void run(async () => { await verifyEmailOtp(email, code); await finish(); }); }}>
            <label className="auth-field"><span>{t.verificationCode}</span>
              <input className="auth-input auth-code" value={code} inputMode="numeric" dir="ltr"
                autoComplete="one-time-code" maxLength={8} autoFocus placeholder="123456"
                onChange={(e) => setCode(normalizeOtp(e.target.value))} />
            </label>
            <button className="btn btn-primary auth-primary" type="submit" disabled={busy || code.length < 6}>
              {t.verifyCode}</button>
            <div className="auth-links">
              <button type="button" className="auth-link" disabled={busy || cooldown > 0}
                onClick={resend}>
                {t.resendCode}{cooldown > 0 ? ` (${cooldown})` : ''}</button>
              <button type="button" className="auth-link" onClick={() => switchMode('signup')}>{t.back}</button>
            </div>
          </form>
        ) : mode === 'forgot' ? (
          <form className="auth-form" onSubmit={(e) => { e.preventDefault();
            void run(async () => {
              await requestPasswordReset(email);
              setCode(''); setCooldown(30); switchMode('reset'); setMsg(t.codeSent);
            }); }}>
            <label className="auth-field"><span>{t.email}</span>
              <input className="auth-input" value={email} type="email" autoComplete="email" dir="ltr"
                inputMode="email" autoFocus onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com" />
            </label>
            <button className="btn btn-primary auth-primary" type="submit"
              disabled={busy || !isValidEmail(email)}>{t.sendResetCode}</button>
            <div className="auth-links">
              <button type="button" className="auth-link" onClick={() => switchMode('signin')}>{t.back}</button>
            </div>
          </form>
        ) : mode === 'reset' ? (
          <form className="auth-form" onSubmit={(e) => { e.preventDefault();
            void run(async () => {
              await resetPasswordWithCode(email, code, newPassword);
              setMsg(t.passwordUpdated); await finish();
            }); }}>
            <label className="auth-field"><span>{t.verificationCode}</span>
              <input className="auth-input auth-code" value={code} inputMode="numeric" dir="ltr"
                autoComplete="one-time-code" maxLength={8} autoFocus placeholder="123456"
                onChange={(e) => setCode(normalizeOtp(e.target.value))} />
            </label>
            <label className="auth-field"><span>{t.newPassword}</span>
              <input className="auth-input" value={newPassword} type="password" dir="ltr"
                autoComplete="new-password" onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••" />
            </label>
            <button className="btn btn-primary auth-primary" type="submit"
              disabled={busy || code.length < 6 || newPassword.length < 6}>{t.resetPassword}</button>
            <div className="auth-links">
              <button type="button" className="auth-link" disabled={busy || cooldown > 0}
                onClick={() => void run(async () => {
                  await requestPasswordReset(email); setCooldown(30); setMsg(t.codeSent);
                })}>
                {t.resendCode}{cooldown > 0 ? ` (${cooldown})` : ''}</button>
              <button type="button" className="auth-link" onClick={() => switchMode('signin')}>{t.back}</button>
            </div>
          </form>
        ) : (
          <form className="auth-form" onSubmit={(e) => e.preventDefault()}>
            {mode === 'signup' && <>
              <label className="auth-field"><span>{t.fullName} *</span>
                <input className="auth-input" value={name} maxLength={80} autoComplete="name" required
                  onChange={(e) => setName(e.target.value)} placeholder={t.fullName} />
              </label>
              <label className="auth-field auth-country"><span>{t.country} *</span>
                {flagUrl(country) && <img className="flag-img flag-auth" src={flagUrl(country)!}
                  srcSet={`${flagUrl(country)} 1x, ${flagUrl(country, 80)} 2x`} alt="" aria-hidden="true" />}
                <select className="auth-input" value={country} aria-label={t.country} required
                  onChange={(e) => { countryTouched.current = true; setCountry(e.target.value); }}>
                  <option value="" disabled>{t.country}</option>
                  {COUNTRIES.filter((c) => c.code !== 'global').map((c) => (
                    <option key={c.code} value={c.code}>{countryName(c.code, lang)}</option>
                  ))}
                </select>
              </label>
            </>}
            <label className="auth-field"><span>{t.email}</span>
              <input className="auth-input" value={email} type="email" autoComplete="email" dir="ltr"
                inputMode="email" onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
            </label>
            <label className="auth-field"><span>{t.password}</span>
              <input className="auth-input" value={password} type="password" dir="ltr"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
            </label>

            {mode === 'signin' ? (
              <button className="btn btn-primary auth-primary" type="submit"
                disabled={busy || !isValidEmail(email) || !password}
                onClick={() => void run(async () => { await signIn(email, password); await finish(); })}>
                {t.signIn}</button>
            ) : (
              <button className="btn btn-primary auth-primary" type="submit"
                disabled={busy || !isValidEmail(email) || password.length < 6 || name.trim().length < 2 || !country}
                onClick={() => void run(async () => {
                  try {
                    const r = await signUp(email, password, name, country);
                    if (r === 'confirm-email') {
                      setCode(''); setCooldown(30); switchMode('confirm'); setMsg(t.checkEmail);
                    } else await finish();
                  } catch (e) {
                    // Already-registered / email-send errors must not strand
                    // the user: go to the code screen, show the error there,
                    // Resend gives a fresh code.
                    const m = e instanceof Error ? e.message : 'error';
                    if (/weak|password should|invalid.*email/i.test(m)) throw e;
                    setCode(''); switchMode('confirm'); setMsg(localizeError(m, t));
                  }
                })}>{t.createAccount}</button>
            )}

            {mode === 'signin' && (
              <div className="auth-links">
                <button type="button" className="auth-link"
                  onClick={() => switchMode('forgot')}>{t.forgotPassword}</button>
              </div>
            )}
            <p className="auth-or" aria-hidden="true"><span>{t.or}</span></p>
            <button className="auth-google" type="button" disabled={busy || googlePending}
              aria-busy={googlePending} onClick={google}>
              <GoogleG /><span>{t.continueGoogle}</span>
            </button>
          </form>
        )}

        {msg && <p className="auth-msg" role="status">{msg}</p>}
      </div>
    </div>
  );
}
