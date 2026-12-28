import { useState } from 'react';
import { Logo } from './Logo';
import { LANGUAGES, type Lang, type Strings } from '../i18n';
import { COUNTRIES, guessCountry, type Profile } from '../engine/profile';
import {
  isValidEmail, normalizeOtp, pullLibrary, sendEmailOtp, signIn,
  signInWithGoogle, signUp, verifyEmailOtp,
} from '../engine/supabase';

type Mode = 'signin' | 'signup' | 'otp' | 'guest';

/** First screen: sign in / create account (email code or Google), or guest. */
export function AuthGate({ t, lang, setLang, onDone }: {
  t: Strings; lang: Lang; setLang: (l: Lang) => void; onDone: (p: Profile) => void;
}) {
  const [mode, setMode] = useState<Mode>('signin');
  const [name, setName] = useState('');
  const [country, setCountry] = useState(() => guessCountry());
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const finish = async () => {
    await pullLibrary().catch(() => false);
    onDone({ name, country });
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg('');
    try { await fn(); } catch (e) { setMsg(e instanceof Error ? e.message : 'error'); }
    setBusy(false);
  };

  return (
    <div className="onboard auth-gate" role="dialog" aria-modal="true" aria-label={t.signIn}>
      <div className="onboard-card auth-card">
        <div className="auth-logo"><Logo size={72} /></div>
        <h2 className="onboard-title">{t.welcome}</h2>
        <p className="onboard-sub">{t.welcomeSub}</p>

        <label className="onboard-label">{t.language}
          <select className="onboard-input" value={lang} aria-label={t.language}
            onChange={(e) => setLang(e.target.value as Lang)}>
            {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.native}</option>)}
          </select>
        </label>

        <div className="segmented auth-tabs" role="tablist" aria-label={t.account}>
          <button role="tab" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'active' : ''}
            onClick={() => setMode('signin')}>{t.signIn}</button>
          <button role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'active' : ''}
            onClick={() => setMode('signup')}>{t.signUp}</button>
          <button role="tab" aria-selected={mode === 'otp'} className={mode === 'otp' ? 'active' : ''}
            onClick={() => setMode('otp')}>{t.verificationCode}</button>
        </div>

        {(mode === 'signup' || mode === 'guest') && <>
          <label className="onboard-label">{t.yourName}
            <input className="onboard-input" value={name} maxLength={40} autoComplete="name"
              onChange={(e) => setName(e.target.value)} placeholder={t.yourName} />
          </label>
          <label className="onboard-label">{t.country}
            <select className="onboard-input" value={country} aria-label={t.country}
              onChange={(e) => setCountry(e.target.value)}>
              {COUNTRIES.map((c) => (
                <option key={c.code} value={c.code}>{lang === 'ar' ? c.ar : c.en}</option>
              ))}
            </select>
          </label>
        </>}

        {mode !== 'guest' && <>
          <label className="onboard-label">{t.email}
            <input className="onboard-input" value={email} type="email" autoComplete="email"
              inputMode="email" onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          </label>
          {mode !== 'otp' && (
            <label className="onboard-label">{t.password}
              <input className="onboard-input" value={password} type="password"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
            </label>
          )}
          {mode === 'otp' && codeSent && (
            <label className="onboard-label">{t.verificationCode}
              <input className="onboard-input auth-code" value={code} inputMode="numeric"
                autoComplete="one-time-code" maxLength={8}
                onChange={(e) => setCode(normalizeOtp(e.target.value))} placeholder="123456" />
            </label>
          )}

          {mode === 'signin' && (
            <button className="btn btn-primary onboard-go" disabled={busy || !isValidEmail(email) || !password}
              onClick={() => void run(async () => { await signIn(email, password); await finish(); })}>
              {t.signIn}</button>
          )}
          {mode === 'signup' && (
            <button className="btn btn-primary onboard-go" disabled={busy || !isValidEmail(email) || password.length < 6}
              onClick={() => void run(async () => {
                const r = await signUp(email, password, name, country);
                if (r === 'confirm-email') { setMode('otp'); setCodeSent(true); setMsg(t.checkEmail); }
                else await finish();
              })}>{t.createAccount}</button>
          )}
          {mode === 'otp' && !codeSent && (
            <button className="btn btn-primary onboard-go" disabled={busy || !isValidEmail(email)}
              onClick={() => void run(async () => {
                await sendEmailOtp(email, name, country); setCodeSent(true); setMsg(t.checkEmail);
              })}>{t.sendCode}</button>
          )}
          {mode === 'otp' && codeSent && <>
            <button className="btn btn-primary onboard-go" disabled={busy || code.length < 6}
              onClick={() => void run(async () => { await verifyEmailOtp(email, code); await finish(); })}>
              {t.verifyCode}</button>
            <button className="onboard-skip" disabled={busy}
              onClick={() => void run(async () => { await sendEmailOtp(email, name, country); setMsg(t.checkEmail); })}>
              {t.resendCode}</button>
          </>}

          <p className="auth-or" aria-hidden="true"><span>{t.or}</span></p>
          <button className="btn account-google auth-google" disabled={busy}
            onClick={() => { try { signInWithGoogle(); } catch (e) { setMsg(String(e)); } }}>
            {t.continueGoogle}</button>
        </>}

        {mode === 'guest' ? (
          <button className="btn btn-primary onboard-go" onClick={() => onDone({ name, country })}>
            {t.continueGuest}</button>
        ) : (
          <button className="onboard-skip" onClick={() => setMode('guest')}>{t.continueGuest}</button>
        )}
        {msg && <p className="import-result" role="status">{msg}</p>}
      </div>
    </div>
  );
}
