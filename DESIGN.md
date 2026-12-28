# MJ Music — Design System (DESIGN.md)

Apple Music on iPhone, measured. This file is the single source of truth for
MJ Music's visual tokens; `src/styles.css` implements it through CSS custom
properties (stylesheet-first: fix tokens, never hard-code colours in
components). Layout/metrics/tokens are copied from the reference; MJ Music
keeps its own name, icon and identity — no Apple assets, logos or branding.

Sources: `docs/APPLE_MUSIC_REA.md` (measured Apple Music spec),
`docs/IOS26_REA.md` (iOS 26 Liquid Glass geometry, 393×852pt device,
±1pt), Apple HIG via the `apple_design` skill (type scale, 44pt targets,
Liquid Glass = functional layer only), applied with the `copy_any_ui`
workflow (dry-run token diff → stylesheet only → verify light/dark/RTL).

Units: pt = CSS px at phone width. Reference width 390px.

## Colour

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` (canvas) | `#FFFFFF` pure white | `#000000` true black | page background — never warm white, never `#121212` |
| `--accent` | `#FA2D48` | `#FA2D48` | Apple Music red: selected tab, links, play states, scrubber/mini progress, library symbols |
| `--accent-bright` | `#FA2D48` | `#FF5C73` | accent step over artwork / on black |
| `--accent-fill` | `#FA2D48` | `#FA2D48` | filled buttons, active chips |
| `--accent-soft` / `-2` | red 10% / 16% | red 16% / 24% | tinted fills, focus ring |
| `--label` | `#000000` | `#FFFFFF` | primary text |
| `--label-2` (secondaryLabel) | `rgba(60,60,67,.74)`¹ | `rgba(235,235,245,.60)` | artist/sub text, captions |
| `--label-3` (tertiary) | `rgba(60,60,67,.30)` | `rgba(235,235,245,.30)` | decoration only, never body text |
| `--label-4` (quaternary) | `rgba(60,60,67,.18)` | `rgba(235,235,245,.16)` | sheet grabber |
| `--separator` | `rgba(60,60,67,.29)` | `#38383A` | hairlines (rendered .5px) |
| `--separator-strong` | `rgba(60,60,67,.36)` | `#48484A` | stronger hairlines |
| `--bg-grouped` / `--surface-2` | `#F2F2F7` | `#000000` / `#2C2C2E` | grouped lists, cards |
| `--surface` / `--elevated` | `#FFFFFF` | `#1C1C1E` | cells, elevated surfaces |
| `--fill` / `--fill-2` / `--fill-3` | `rgba(120,120,128,.20/.12/.08)` | `…,.36/.24/.18` | neutral control fills |
| `--search-fill` | `#E5E5EA` | `#1C1C1E` | search field fill |
| `--glass-bg` | `rgba(255,255,255,.58)` | `rgba(28,28,30,.55)` | Liquid Glass chrome fill |
| `--glass-border` | `rgba(0,0,0,.08)` | `rgba(255,255,255,.16)` | .5px glass edge |
| `--glass-highlight` | `rgba(255,255,255,.85)` | `rgba(255,255,255,.10)` | inset top specular |

¹ Nominal secondaryLabel is `rgba(60,60,67,.60)`; light mode is raised to
.74 so secondary text reaches WCAG AA 4.5:1 on white/grouped backgrounds
(copy-any-ui contrast rule: adjust lightness, keep hue). Dark .60 already
passes. `prefers-contrast: more` raises label-2 to .88/.90 and darkens the
accent to `#C81E3A` (light) / `#FF5C73` (dark).

Rules: no purple anywhere. Glass has no inherent colour; symbols on glass
are monochrome except the accent for the selected tab / primary action.
Genre tiles use red/orange/teal/green/blue/brown gradients — never purple.
`theme-color` meta matches the canvas: `#FFFFFF` light, `#000000` dark.

## Typography

Font stack (SF-like): `-apple-system, BlinkMacSystemFont, "SF Pro Text",
"SF Pro Display", Inter, "IBM Plex Sans Arabic", "Segoe UI", Roboto,
"Helvetica Neue", Arial, sans-serif`. Inter is the SF-like fallback off
Apple hardware; IBM Plex Sans Arabic serves Arabic. No letter-spacing on
Arabic script. Body 17/22 (iOS default); minimum text 11.

| Style | Size/leading | Weight | Tracking | Where |
|---|---|---|---|---|
| Large title | 34/41 | 700 | −.02em | page headers (Home, New, Library…) |
| Section header | 20/25 | 600 | −.01em | shelf/section heads + accent see-all |
| Hero title | 30/34 (2-line clamp) | 700 | −.02em | editorial hero over artwork |
| Hero kicker / sub | 12 / 17 | 700 / 500 | .08em / 0 | hero eyebrow (uppercase) / artist |
| Row title | 17/22 | 400 | 0 | song rows |
| Row sub | 15/20 | 400 | 0 | artist · album, `--label-2` |
| Card title / sub | 15/19.5 / 13 | 500 / 400 | 0 | shelf tiles (2-line clamp / 1-line) |
| Tab label | 10/12 | 500 | .01em | dock tabs, icon 24 |
| Mini title / sub | 15/19 / 13/17 | 600 / 400 | 0 | MiniPlayer capsule |
| Now Playing title / artist | 18/22 / 15/20 | 600 / 400 | −.01em / 0 | artist at 70% white |
| Lyrics current / others | 28 / 22 | 700 / 600 | −.01em | past 60%, upcoming 30% opacity |
| Button | 16 | 600 | 0 | pill/rounded buttons |
| Kicker | 12 | 700 | .08em | uppercase eyebrow |

## Layout & geometry (390px reference)

- Content margin `--page-pad: 20px` (40px ≥900px desktop). Shelves and
  chip rows bleed to the screen edge, padding back in by 20.
- Song row: min-height 56, artwork 44×44 radius 8, gap 12, hairline inset
  past the artwork (64 from row start). Rank number 28 wide when charting.
- Shelf tile: 160 wide, artwork square radius 12, gap 16, scroll-snap.
  Big tile `clamp(176px, 54vw, 224px)`. Artist artwork is a circle.
- Hero: full-width − 32 (16 inset each side at 390 → 358 wide), height
  380 (max 54dvh), radius 16, artwork fills, bottom gradient, meta padded
  20, glass play button 48 at bottom-trailing.
- Floating dock (iOS 26): inset 21 left/right, bottom 21 + safe-area.
  Total dock width at 390 = 348.
  - Tab capsule 278×62 + gap 8 + search circle 62 Ø = 348. Capsule radius
    pill, padding 4, selected lens 54 tall inset 4 sliding under tabs.
    Tabs: icon 24, label 10, inactive `#8E8E93` light / `#98989F` dark,
    active accent. Four tabs: Home / New / Radio / Library.
  - MiniPlayer capsule 348×48, 8 above the tab row, radius pill, artwork
    36×36 radius 6, title/sub, play + next 44 targets, 2.5px accent
    progress on the bottom edge. Swipe left/right = next/prev.
  - Searching: tab capsule collapses to the current tab's 62 circle; the
    search glass morphs into a 62-tall pill field (magnifier, 17 input,
    clear ×, accent Cancel). Search lives at the bottom, in thumb reach.
  - Scroll-down minimize: one row — [active-tab circle 62][MiniPlayer
    62 tall, flex][search circle 62]; scroll up or tap restores.
  - Content scrolls under the dock with a 150px scroll-edge fade to
    `--bg`; page bottom padding clears dock (+ mini when present).
- In-page search field: height 36, radius 10, `--search-fill`, magnifier
  17, input 17, placeholder `--label-2`, focus ring accent-soft.
- Profile button: 36 Ø gradient circle top-trailing of the large title,
  hit area extended to 44. Top glass circle buttons 44 Ø.
- Chips: 38 tall pill, `--fill-2`, active = label-on-bg inversion,
  hit area extended to 44. Segmented: pill track, 34 segments, hit 44.
- Buttons: min-height 48, radius 12; default = `--fill-2` + accent label
  (Apple Music Play/Shuffle style), primary = accent fill + white.
- Library nav rows: 54 tall, plain accent symbol 26, label 20.
- Settings: grouped surface radius 16, rows ≥52, switch 51×31.
- Sheet: radius 36 top corners, grabber 38×5, max-height 86dvh.
  Menu: radius 16, items ≥46.
- Desktop ≥900px: 264 glass sidebar replaces the tab capsule; mini
  capsule floats bottom, max-width 760; hero 420 tall.

## Now Playing

- Full-screen over blurred artwork (`blur(64px) saturate(165%)
  brightness(.58)`, scale 1.25) + black gradient scrim; always white text.
- Artwork `min(100%, 340px, 46dvh)` square, radius 16, deep shadow;
  paused scale .93 → playing 1.0 (spring). Lyrics/queue open: shrinks to
  a ≤150 thumb.
- Title 18 semibold, artist 15 at 70% white, heart 44 at the end.
  Latin titles keep natural alignment (`dir=auto` semantics) in RTL.
- Scrubber always LTR (elapsed left, −remaining right, even in Arabic):
  5px white fill on 32% white track, grows to 9px while scrubbing,
  thumb 15 (×1.45 scrubbing), times 12 tabular at 62% white.
- Transport (never mirrored in RTL): prev/next 56 targets, glyphs 36;
  play/pause plain glyph 52 in a 72 target (iOS 26 — no white disc);
  shuffle/repeat 44 toggles at 66% white, accent + dot when on.
- Bottom labeled glass toolbar: radius 26, actions ≥52, icon + 10.5
  label (Lyrics / Queue / AirPlay-style / More), accent when active.
- Lyrics: current 28 bold full white, past 22 semibold 60%, upcoming
  22 semibold 30%, edge fade mask, tap a line to seek.

## Radius scale

6 (mini artwork) · 8 (row artwork) · 10 (search field, controls) ·
12 (shelf artwork, buttons, grouped) · 16 (hero, cards, Now Playing
artwork, menu) · 26 (NP toolbar) · 36 (sheet top) · pill 999 (dock,
mini, chips, segmented). Concentric: inner radius = outer − inset
(tab lens 54 inside 62 capsule, inset 4).

## Material & depth

Liquid Glass only on the floating functional layer: tab capsule, search
circle/field, MiniPlayer, sheets, menus, NP toolbar, top circle buttons.
Content (artwork, lists, lyrics) stays flat on the canvas and scrolls
underneath. Never glass-on-glass — controls on glass are plain symbols.
Glass recipe: `--glass-bg` fill, `backdrop-filter: blur(24px)
saturate(180%)`, .5px `--glass-border`, inset top specular highlight,
soft float shadow `0 12px 32px rgba(0,0,0,.14)`. Artwork shadows:
`--shadow-art` (shelf), `--shadow-art-lg` (hero/detail/NP).
`prefers-reduced-transparency` swaps glass for solid `--elevated`.

## Motion

Calm, spatial, interruptible. `--ease: cubic-bezier(.32,.72,0,1)`
(Apple-style) for layout/opacity 150–500ms; `--spring:
cubic-bezier(.34,1.3,.4,1)` for arrivals (mini player, toast, artwork
scale, menu). Tab lens slides 420ms ease; dock morph/minimize 450ms
ease; page-in 400ms fade+10px rise; Now Playing rises 500ms; sheet
450ms; press states scale .92–.98. Lyrics colour/size cross-fade 450ms.
`prefers-reduced-motion` collapses all of it.

## Accessibility & RTL

- Tap targets ≥44 everywhere (visual may be smaller with extended hit
  area: profile 36→44, chips 38→44, segmented 34→44, search clear).
- AA contrast: secondary text adjusted (see ¹); accent is for large/
  bold/icon use and selected states, not small body text on white.
- Logical properties throughout; dock, shelves, rows mirror in RTL.
  Transport and scrubber never mirror. Arabic: IBM Plex Sans Arabic,
  zero letter-spacing.
- Focus-visible: 2.5px accent outline. Skip link. Real SVG icons only —
  no emoji UI icons. VoiceOver/aria labels on icon-only controls.

## Identity guard

Copy the measurements, not the brand: MJ Music name/icon, red accent
family as identity, no Apple logos, artwork, or copy. No purple, no
emoji, no implementation-tech names in product UI.

## Reference patterns (Mouade screenshots, iOS 27 beta glass)

Measured from 10 Apple Music iPhone screenshots supplied 2026-12-28
(736px-wide captures scaled to 390pt; ratios, not pixels, carried over).
Same glass touch as the dock; identity guard still applies.

- **Home Top Picks**: large cards ~85% of screen width (332 at 390,
  next card peeks), height 380 (max 54dvh), radius 16, gap 14,
  scroll-snap. Text over artwork bottom-start, inset 18: kicker 15
  medium at 78% white ("Listen Again" / "Made for You"), title 19
  bold (2-line clamp), artist 16 at 88% white, bottom gradient scrim.
  Followed by Recently Played shelf (160 tiles, radius 12, gap 16,
  title/sub below artwork) and the floating dock.
- **Artist page (iOS 27)**: full-bleed artwork fills the screen,
  blurred/darkened toward the bottom; content floats on glass over
  it. Centred: glass chip (12.5 semibold, pill, blur 16) above the
  artist name 30 bold white; control row = glass side circles 44
  (info/star) around a white play circle 58 with black glyph.
  Latest-release / Top Songs sit in glass cards: radius 20, fill
  white 10%, blur 24 saturate 180%, .5px white-20% edge, inset top
  highlight; rows inside keep 56/44 metrics, secondary text 66%
  white, hairlines white 18%. Top chrome: glass back circle and a
  glass pill (share + more) at the trailing end.
- **Library**: pin card first — surface fill (`#F2F2F7` light /
  `#1C1C1E` dark), radius 24, padding 20, pin symbol 30 at the
  start, title 20 bold, sub 15 secondary (wraps to ~3 lines),
  chevron at the end. Then red-symbol list rows: symbol 26 in
  accent, label 20, row 60, hairline inset past the symbol
  (Playlists / Artists / Albums / Songs / Downloaded). Recently
  Added shelf of large square tiles below.
- **Replay hero**: full-bleed colour field, giant year glyph
  (~96, weight 800, white 34%) over a saturated gradient (MJ uses
  the red family, never purple), title 24 bold centred, sub 16 at
  85% white, Play/Shuffle as glass pills 52 tall below. In MJ it
  heads History with real totals (minutes + song count).
- **Stats (Top Artists)**: headline 28 with the number bold;
  portrait cards ~62% width, aspect 3:4, radius 16, rank numeral
  36 weight-800 top-start over artwork, name 16 semibold centred
  at the bottom with minutes 13 at 78% white, bottom scrim.
  Top Songs rows carry plays in the sub line.
- **Dock/mini confirmed by refs**: floating glass tab pill +
  separate search circle, glass MiniPlayer capsule above it,
  selected tab = red filled icon + label on a lighter lens,
  content (artwork shelves) scrolling visibly underneath.

## Player layouts + smoothness (2026-12-28)

Karaoke/Sing removed completely at Mouade's order; word-by-word lyrics
kept. Vivi Music (GPL-3.0) feature patterns reimplemented clean-room —
no code/assets copied: switchable Apple/Expressive player layouts
(Expressive = glass transport pill, filled dynamic-accent play disc,
28-radius artwork), animated canvas backdrop while playing, dynamic
`--np-accent` extracted from artwork (purple hues shifted to the red
family), custom 5-band EQ, library backup/restore. Gestures: swipe
down on Now Playing closes, swipe artwork left/right = next/prev.
Motion: spring artwork/page/sheet/mini entrances, press scale .96,
`content-visibility` rows, shelf momentum; reduced-motion respected.

## Reference exact screens + lyrics performance (2026-12-28)

Measured from Mouade's 3 images (390pt): Sing lyrics = 44 art + title
top-start, active line 34 bold / others 30 at distance opacity, vertical
54×172 glass capsule at trailing edge (MJ: lyrics-size slider, karaoke
stays removed), scrub with centred "Sing" badge, volume row, 5-icon
bottom row. Now Playing = full-bleed hero artwork (360, aspect .94,
radius 14), title/artist + glass heart, scrub with centred
"MJ · {quality}" badge (never Dolby branding), transport, volume,
bottom icons (lyrics/shuffle/AirPlay-share/repeat/queue). Artist =
glass share+more pill top-trailing, followers chip, centred 30 name,
info/star 44 glass circles around white 58 play, latest-release glass
card (64 art, kicker, 2-line title, plus), Top Songs glass rows.
Lyrics perf: clock isolated in memoised LyricsView, rAF ~30fps updates
only the singing word's `--wp` in DOM, active-line state once per line,
opacity-only distance styling (no blur filters), backdrop blur 48 and
static while lyrics open, balanced sqrt word weights with capped sung
span so repeated words highlight evenly.
