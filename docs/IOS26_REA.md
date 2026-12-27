# iOS 26 / 27 Apple Music — Liquid Glass REA (2026-12-27)

Research done before the UI rebuild. Goal: exact Apple Music on iPhone
(iOS 26 Liquid Glass), not generic glassmorphism. UI only — no engine changes.

## Sources
- Apple HIG (local skill mirror): `tab-bars.md`, `liquid-glass.md`
  (~/workspace/custom-skills/apple_design/references/hig/)
- Liquid Glass music player analysis:
  https://liquidglassdesign.com/blog/liquid-glass-music-player
- Liquid Glass tab bar guide: https://liquidglassdesign.com/blog/liquid-glass-tab-bar
- iOS 26 roundup (MacRumors): https://www.macrumors.com/roundup/ios-26/
- Apple Music iOS 26 vs iOS 18 (AppleInsider):
  https://forums.appleinsider.com/discussion/240889
- Pixel-measured iOS 26 first-party screens (Apple Music/Messages, ±1pt,
  393×852pt device):
  https://github.com/pupubird/claude-motion-reel/blob/HEAD/projects/almostfriends/research/research-ui.md
- Apple Music design-system tokens:
  https://github.com/meliwat/awesome-ios-design-md/blob/HEAD/design-md/music/apple-music/DESIGN.md
- Prior local research: docs/APPLE_MUSIC_REA.md

## What iOS 26 changed in Apple Music (evidence)
- The full-width frosted bar is gone. Home / New / Radio / Library sit in ONE
  floating Liquid Glass capsule ("blob"); Search is its own separate glass
  circle at the trailing end (AppleInsider; HIG: dedicated search tab at the
  trailing end, on its own piece of glass).
- The MiniPlayer is a third, thinner glass capsule floating ABOVE the tab bar
  (HIG "bottom accessory"). It keeps cover + title/artist + play/next only.
- Scrolling down MINIMIZES the tab bar: the capsule shrinks to a single-icon
  circle and the MiniPlayer + search button merge into that one row; tapping
  the shrunken capsule or scrolling back up restores it (HIG tab-bar minimize
  behavior; MacRumors; AppleInsider).
- Tapping Search unfurls/morphs the circle into a bottom search field and
  collapses the other navigation; leaving search collapses it back
  (MacRumors). Search lives at the bottom, in thumb reach (Apple).
- iOS 26.1: swipe left/right on the MiniPlayer to change tracks, expanded or
  collapsed (liquidglassdesign, citing 9to5Mac).
- Glass belongs ONLY to the floating functional layer (tab bar, search,
  MiniPlayer, playback controls, sheets). Content (artwork, lists, lyrics)
  stays flat underneath and scrolls/peeks through; never glass-on-glass —
  controls ON a glass surface are plain symbols (WWDC25 via liquidglassdesign;
  HIG liquid-glass rules). Scroll-edge effect fades/blurs content where it
  meets the bars instead of a solid background behind them.
- Liquid Glass has no inherent color; symbols on it are monochrome except the
  accent for the selected tab / primary action. Regular variant (blur +
  luminosity adjustment) for bars; clear variant only over rich media.
- iOS 27 kept this structure (artist pages redesigned). One source claims
  iOS 27.2 switched the active tab from red to blue with a B/W brand; MJ
  Music keeps Apple Music red #FA2D48 per product decision.

## Measured geometry applied (pt = px here)
| Element | Measured | Applied |
|---|---|---|
| Tab capsule | 62 tall, inset 21 left/right/bottom | 62, inset 21, bottom 21+safe |
| Search circle | 62 Ø, 8 gap from capsule | 62 Ø, gap 8 |
| Selected tab | pill ≈54 tall inside capsule | sliding lens, inset 4, h 54 |
| Tab icon / label | ≈24 / ≈10 | 24 / 10, weight 500 |
| MiniPlayer accessory | 48 capsule, 8 above tab bar, same 21 insets | 48, gap 8, thumb 36 r6 |
| Large title | 34/41 bold | 34/41, letter-spacing −.02em |
| Section header | 20–22 bold | 22/28 bold, chevron see-all |
| Shelf tile | ≈160, radius 12, gap 16 | 160, r12, gap 16 |
| Song row | 56, thumb 44 r8, title 17, sub 15 | unchanged (already correct) |
| Hero/editorial card | full-width−32, r16, kicker+24–34 title over art | r16, 30 title |
| Top glass circle buttons | 44 Ø | 44 (back, profile, NP top) |
| Touch targets | ≥44 | ≥44 everywhere |

## Color / type tokens (exact)
- Canvas: pure white `#FFFFFF` light / true black `#000000` dark.
- Accent: Apple Music red `#FA2D48` (selected tab, links, play states,
  scrubber/mini progress, library icons). No purple anywhere.
- Label `#000/#FFF`; secondary `rgba(60,60,67,.60)` /
  `rgba(235,235,245,.60)`; separator hairline `rgba(60,60,67,.29)` / `#38383A`;
  grouped surface `#F2F2F7` / `#1C1C1E`, elevated dark `#2C2C2E`.
- Glass (web approximation of regular Liquid Glass): translucent fill
  `rgba(255,255,255,.58)` light / `rgba(28,28,30,.55)` dark,
  `backdrop-filter: blur(24px) saturate(180%)`, .5px edge border,
  inset top specular highlight, soft float shadow. Content colors show
  through — that under-scroll is the point.
- Type: SF stack first (`-apple-system, "SF Pro Text/Display"`), Inter as the
  SF-like fallback off Apple hardware, IBM Plex Sans Arabic for Arabic.
  No letter-spacing on Arabic.

## Interaction spec implemented
1. Floating dock = [MiniPlayer capsule] over [tab capsule + search circle],
   21px insets, content scrolls underneath with a bottom scroll-edge fade.
2. Sliding selected-tab lens (squash-free spring, `cubic-bezier(.32,.72,0,1)`
   420ms), red icon+label on the active tab, grey elsewhere.
3. Search circle morphs: pill collapses to the previous tab's circle, the
   search glass expands into a 62-tall field (magnifier, input, clear ×);
   tapping the collapsed pill exits search. Field is the real search input.
4. Scroll-down minimize: dock becomes one row
   [active-tab circle][MiniPlayer][search circle]; scroll up / tap expands.
5. MiniPlayer swipe left/right = next/prev (iOS 26.1 behavior).
6. Large titles with a 36px profile circle (→ Settings) top-trailing,
   editorial hero card, artwork shelves, hairline song rows — flat content,
   glass only on chrome. Reduced-motion / reduced-transparency fallbacks kept.
