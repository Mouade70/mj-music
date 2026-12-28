// Loading / empty / success motion.
// - Spinner: svg-spinners by Utkarsh Verma (MIT, github.com/n3r4zzurr0/svg-spinners), vendored in ./spinners/,
//   inlined via ?raw so it inherits currentColor. See docs/CREDITS.md.
// - LottieView: player is lottie-web light build (MIT), dynamically
//   imported so it stays out of the main bundle; empty/success JSONs in
//   ./anim/ are original to MJ Music (GPL-3.0 with the project);
//   music.json is "Music animation" by Yogesh Neware from LottieFiles,
//   free under the Lottie Simple License (see docs/CREDITS.md).
//   Reduced-motion users get a static first frame.
import { useEffect, useRef } from 'react';
import ringSvg from './spinners/180-ring-with-bg.svg?raw';
import barsSvg from './spinners/bars-scale-middle.svg?raw';
import emptyAnim from './anim/empty.json';
import successAnim from './anim/success.json';
import musicAnim from './anim/music.json';

export function Spinner({ size = 20, bars = false, label }: {
  size?: number; bars?: boolean; label?: string;
}) {
  return (
    <span className="mj-spinner" role={label ? 'status' : undefined}
      aria-label={label} aria-hidden={label ? undefined : true}
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: bars ? barsSvg : ringSvg }} />
  );
}

const ANIMS = { empty: emptyAnim, success: successAnim, music: musicAnim } as const;
export type AnimKind = keyof typeof ANIMS;

export function LottieView({ kind, size = 160, loop, label }: {
  kind: AnimKind; size?: number; loop?: boolean; label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let anim: { destroy: () => void } | undefined;
    let cancelled = false;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    import('lottie-web/build/player/lottie_light')
      .then((mod) => {
        if (cancelled || !ref.current) return;
        const lottie = (mod as { default: typeof import('lottie-web').default }).default;
        const a = lottie.loadAnimation({
          container: ref.current,
          renderer: 'svg',
          loop: loop ?? kind !== 'success',
          autoplay: !reduced,
          animationData: structuredClone(ANIMS[kind]),
        });
        if (reduced) a.goToAndStop(kind === 'success' ? 74 : 0, true);
        anim = a;
      })
      .catch(() => { /* decorative — static fallback space stays empty */ });
    return () => { cancelled = true; anim?.destroy(); };
  }, [kind, loop]);
  return (
    <div ref={ref} className="mj-lottie" role={label ? 'img' : undefined}
      aria-label={label} aria-hidden={label ? undefined : true}
      style={{ width: size, height: size }} />
  );
}
