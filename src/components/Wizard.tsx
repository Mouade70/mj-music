// Guided TuneMyMusic import wizard (Import screen). Five numbered steps;
// step 5 reuses the Import screen's existing link/file import handlers.
import { useState } from 'react';
import type { Lang, Strings } from '../i18n';
import { Icon } from '../icons';
import { BrandIcon, SERVICES } from '../brands';
import { LottieView, Spinner } from './anim';

export function tmmHomeUrl(lang: Lang) {
  return lang === 'ar' ? 'https://www.tunemymusic.com/ar/' : 'https://www.tunemymusic.com/';
}

export function TuneMyMusicWizard({ t, lang, url, setUrl, busy, result, success,
  onImportUrl, onImportFile, onViewLibrary }: {
  t: Strings; lang: Lang;
  url: string; setUrl: (v: string) => void;
  busy: boolean; result: string | null; success: boolean;
  onImportUrl: () => void; onImportFile: (f: File) => void;
  onViewLibrary: () => void;
}) {
  const [step, setStep] = useState(0);
  const steps = [
    { title: t.wizStep1, body: t.wizStep1Body },
    { title: t.wizStep2, body: t.wizStep2Body },
    { title: t.wizStep3, body: t.wizStep3Body },
    { title: t.wizStep4, body: t.wizStep4Body },
    { title: t.wizStep5, body: t.wizStep5Body },
  ];
  const open = () => window.open(tmmHomeUrl(lang), '_blank', 'noopener,noreferrer');
  if (success) {
    return (
      <section className="wizard wizard-success" aria-label="TuneMyMusic">
        <LottieView kind="success" size={132} label={t.wizSuccess} />
        <h2>{t.wizSuccess}</h2>
        {result && <p className="wizard-result" role="status">{result}</p>}
        <button className="btn btn-primary" onClick={onViewLibrary}>{t.wizViewLibrary}</button>
      </section>
    );
  }
  return (
    <section className="wizard" aria-label="TuneMyMusic">
      <div className="wizard-head">
        <BrandIcon id="tunemymusic" size={40} />
        <div>
          <h2>{t.wizTitle}</h2>
          <p>{t.wizIntro}</p>
        </div>
      </div>
      <ol className="wizard-steps">
        {steps.map((s, i) => {
          const state = i < step ? 'done' : i === step ? 'current' : 'todo';
          return (
            <li key={s.title} className={`wizard-step ${state}`}
              aria-current={state === 'current' ? 'step' : undefined}>
              <button type="button" className="wizard-step-head"
                aria-expanded={state === 'current'}
                aria-label={`${t.wizStepOf} ${i + 1}: ${s.title}`}
                onClick={() => setStep(i)}>
                <span className="wizard-num" aria-hidden="true">
                  {state === 'done' ? <Icon name="check" size={15} /> : i + 1}
                </span>
                <span className="wizard-step-title">{s.title}</span>
              </button>
              {state === 'current' && (
                <div className="wizard-step-body">
                  <p>{s.body}</p>
                  {i === 0 && (
                    <>
                      <div className="wizard-services">
                        {SERVICES.filter((x) => x.id !== 'tunemymusic').map((x) => (
                          <button key={x.id} type="button" className="wizard-service" onClick={open}>
                            <BrandIcon id={x.id} size={30} /><span dir="ltr">{x.name}</span>
                          </button>
                        ))}
                      </div>
                      <button type="button" className="btn btn-primary" onClick={open}>
                        <BrandIcon id="tunemymusic" size={22} />{t.wizOpen}
                      </button>
                    </>
                  )}
                  {i === 4 && (
                    <div className="wizard-import">
                      <div className="searchbox big">
                        <Icon name="import" size={18} />
                        <input value={url} onChange={(e) => setUrl(e.target.value)}
                          placeholder={t.wizPastePh} inputMode="url" aria-label={t.wizPastePh} />
                      </div>
                      <div className="play-row">
                        <button type="button" className="btn btn-primary"
                          disabled={!url.trim() || busy} onClick={onImportUrl}>
                          {busy ? <><Spinner size={18} />{t.importing}</> : t.wizImport}
                        </button>
                        <label className="btn file-btn">{t.importFile}
                          <input type="file" accept=".csv,.tsv,.json,.xml,.txt,.m3u,.m3u8" hidden
                            onChange={(e) => { const f = e.target.files?.[0]; if (f) onImportFile(f); }} />
                        </label>
                      </div>
                      {busy && result && <p className="wizard-result" role="status">{result}</p>}
                      {!busy && result && <p className="wizard-result" role="status">{result}</p>}
                    </div>
                  )}
                  <div className="wizard-nav">
                    {i > 0 && (
                      <button type="button" className="btn" onClick={() => setStep(i - 1)}>{t.wizBack}</button>
                    )}
                    {i < steps.length - 1 && (
                      <button type="button" className="btn btn-primary"
                        onClick={() => setStep(i + 1)}>{t.wizNext}</button>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
