import type { Lang } from '../i18n';
import { LEGAL } from '../legal';

export function LegalPage({ lang, doc }: { lang: Lang; doc: 'terms' | 'privacy' }) {
  const d = (LEGAL[lang] || LEGAL.en)[doc];
  return (
    <div className="page legal-page">
      <h1 className="large-title">{d.title}</h1>
      <p className="legal-updated">{d.updated}</p>
      <p className="legal-intro">{d.intro}</p>
      {d.sections.map((s) => (
        <section key={s.h} className="legal-section">
          <h2>{s.h}</h2>
          {s.body.map((p, i) => <p key={i}>{p}</p>)}
        </section>
      ))}
    </div>
  );
}

export { LegalLinks } from './LegalLinks';
