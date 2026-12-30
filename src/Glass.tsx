import { LiquidGlass, useBrowserDetection } from '@creativoma/liquid-glass';
import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ElementType, type ReactNode } from 'react';
import { getLowDataState, subscribeLowData } from './engine/lowdata';

/**
 * MJ Music glass material — real Liquid Glass via @creativoma/liquid-glass
 * (MIT, zero deps, v1.6.0). Used ONLY on floating chrome: tab pill,
 * mini player, Now Playing toolbar. Content stays flat (Apple HIG).
 * Chromium gets edge refraction; Safari/Firefox/reduced-transparency
 * fall back to the library frost automatically.
 */
function useDarkTheme(): boolean {
  const [dark, setDark] = useState(
    () => typeof document !== 'undefined' && document.documentElement.dataset.theme === 'dark',
  );
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setDark(root.dataset.theme === 'dark');
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return dark;
}

export interface GlassSurfaceProps {
  as?: ElementType;
  variant?: 'regular' | 'clear' | 'dark';
  className?: string;
  contentClassName?: string;
  style?: CSSProperties;
  children?: ReactNode;
  [key: string]: unknown;
}

export function GlassSurface({
  as = 'div', variant = 'clear', className, contentClassName, style, children, ...rest
}: GlassSurfaceProps) {
  const dark = useDarkTheme();
  const { prefersReducedTransparency } = useBrowserDetection();
  // Lite / low-data: skip Liquid Glass entirely (backdrop blur +
  // refraction is the most expensive paint in the app). Same DOM
  // shape and classes, flat opaque surface from styles.css.
  const lite = useSyncExternalStore(subscribeLowData,
    () => getLowDataState().lite, () => false);
  if (lite) {
    const Tag = as;
    return (
      <Tag className={className} style={style} {...rest}>
        <div className={contentClassName}>{children}</div>
      </Tag>
    );
  }
  // Native WebView: refraction/displacement over a scrolling list is
  // the classic Android jank source. Keep the frost, drop the warp,
  // halve the blur radius — same look at a fraction of the GPU cost.
  const native = typeof document !== 'undefined'
    && document.documentElement.classList.contains('native-app');
  const onDark = variant === 'dark';
  const tint = prefersReducedTransparency
    ? (dark || onDark ? 'rgba(28,28,30,.96)' : 'rgba(255,255,255,.96)')
    : onDark
      ? 'rgba(255,255,255,.16)'
      : dark ? 'rgba(28,28,30,.62)' : 'rgba(255,255,255,.62)';
  return (
    <LiquidGlass
      as={as}
      className={className}
      contentClassName={contentClassName}
      style={style}
      tintColor={tint}
      backdropBlur={native ? 12 : 22}
      displacementScale={native ? 0 : 54}
      turbulenceBaseFrequency="0.01 0.01"
      refraction={prefersReducedTransparency || native ? 0 : 0.6}
      {...rest}
    >
      {children}
    </LiquidGlass>
  );
}
