import { useId } from 'react';

/** MJ Music logo: soundwave bars in an M rhythm + wordmark. */
export function LogoMark({ size = 34 }: { size?: number }) {
  const gid = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" role="img" aria-label="MJ Music"
      style={{ borderRadius: size * 0.227, flexShrink: 0, display: 'block' }}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#FF5C73" />
          <stop offset=".52" stopColor="#FA2D48" />
          <stop offset="1" stopColor="#FF7A18" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill="#0A0A0C" />
      <g fill={`url(#${gid})`}>
        <rect x="88" y="138" width="52" height="236" rx="26" />
        <rect x="164" y="198" width="52" height="116" rx="26" />
        <rect x="230" y="138" width="52" height="236" rx="26" />
        <rect x="296" y="198" width="52" height="116" rx="26" />
        <rect x="372" y="138" width="52" height="236" rx="26" />
      </g>
    </svg>
  );
}

export function Logo({ size = 34, wordmark = true }: { size?: number; wordmark?: boolean }) {
  return (
    <span className="mj-logo notranslate" translate="no">
      <LogoMark size={size} />
      {wordmark && <span className="mj-logo-name" style={{ fontSize: Math.round(size * 0.59) }}>MJ Music</span>}
    </span>
  );
}
