// Loading / empty / success motion.
// - Spinner: svg-spinners by Utkarsh Verma (MIT, github.com/n3r4zzurr0/svg-spinners), vendored in ./spinners/,
//   inlined via ?raw so it inherits currentColor. See docs/CREDITS.md.
// - LottieView: player is lottie-web light build (MIT), dynamically
//   imported so it stays out of the main bundle; empty/success JSONs in
//   ./anim/ are original to MJ Music (GPL-3.0 with the project);
//   music.json is "Music animation" by Yogesh Neware from LottieFiles,
//   free under the Lottie Simple License (see docs/CREDITS.md).
//   Reduced-motion users get a static first frame.
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getLowDataState, subscribeLowData } from '../engine/lowdata';
import ringSvg from './spinners/180-ring-with-bg.svg?raw';
import barsSvg from './spinners/bars-scale-middle.svg?raw';
// Animation JSONs (~16KB) load with the player, per kind, only when
// a LottieView actually mounts — Spinner (the common case) pays 0.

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

const ANIMS = {
  empty: () => import('./anim/empty.json'),
  success: () => import('./anim/success.json'),
  music: () => import('./anim/music.json'),
} as const;
export type AnimKind = keyof typeof ANIMS;

export function LottieView({ kind, size = 160, loop, label }: {
  kind: AnimKind; size?: number; loop?: boolean; label?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Lite / low-data: never download or run the Lottie player — a
  // static mark carries the same meaning at zero data/CPU cost.
  const lite = useSyncExternalStore(subscribeLowData,
    () => getLowDataState().lite, () => false);
  useEffect(() => {
    if (lite) return;
    let anim: { destroy: () => void } | undefined;
    let cancelled = false;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    Promise.all([import('lottie-web/build/player/lottie_light'), ANIMS[kind]()])
      .then(([mod, animJson]) => {
        if (cancelled || !ref.current) return;
        const lottie = (mod as { default: typeof import('lottie-web').default }).default;
        const a = lottie.loadAnimation({
          container: ref.current,
          renderer: 'svg',
          loop: loop ?? kind !== 'success',
          autoplay: !reduced,
          animationData: structuredClone(animJson.default),
        });
        if (reduced) a.goToAndStop(kind === 'success' ? 74 : 0, true);
        anim = a;
      })
      .catch(() => { /* decorative — static fallback space stays empty */ });
    return () => { cancelled = true; anim?.destroy(); };
  }, [kind, loop, lite]);
  if (lite) return (
    <div className="mj-lottie mj-lottie-static" role={label ? 'img' : undefined}
      aria-label={label} aria-hidden={label ? undefined : true}
      style={{ width: size, height: size }}>
      <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
        <circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" strokeWidth="5" opacity=".35" />
        <path d="M42 68V34l24-5v32" fill="none" stroke="currentColor" strokeWidth="5"
          strokeLinecap="round" strokeLinejoin="round" opacity=".55" />
        <circle cx="36" cy="68" r="7" fill="currentColor" opacity=".55" />
        <circle cx="60" cy="61" r="7" fill="currentColor" opacity=".55" />
      </svg>
    </div>
  );
  return (
    <div ref={ref} className="mj-lottie" role={label ? 'img' : undefined}
      aria-label={label} aria-hidden={label ? undefined : true}
      style={{ width: size, height: size }} />
  );
}
