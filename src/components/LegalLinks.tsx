import type { Strings } from '../i18n';

// Split from Legal.tsx so the footer links don't drag the full
// Terms/Privacy texts (75KB source, 9 languages) into the main bundle.
export function LegalLinks({ t, go, className = '' }: {
  t: Strings; go: (doc: 'terms' | 'privacy') => void; className?: string;
}) {
  return (
    <nav className={`legal-links ${className}`} aria-label={t.legal}>
      <button type="button" onClick={() => go('terms')}>{t.terms}</button>
      <span aria-hidden="true">·</span>
      <button type="button" onClick={() => go('privacy')}>{t.privacy}</button>
    </nav>
  );
}
