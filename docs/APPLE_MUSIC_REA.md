# Apple Music design research (REA) — 2026-12-27

Sources:
- Apple Music design system doc: https://github.com/meliwat/awesome-ios-design-md/blob/HEAD/design-md/music/apple-music/DESIGN.md
- iOS HIG specs: https://github.com/doxuto/ios-ai-skill/blob/HEAD/apple-hig-specs/SKILL.md
- Liquid Glass player analysis: https://liquidglassdesign.com/blog/liquid-glass-music-player

## Measured spec applied
- Canvas: #FFFFFF light / #000000 dark (not warm white, not #121212)
- Accent: Apple Music red family #FA2D48; label #000/#FFF; secondaryLabel rgba(60,60,67,.6) / rgba(235,235,245,.6); separator hairline; surfaces #F2F2F7, dark #1C1C1E/#2C2C2E
- Margins: 20px content; large title 34/41 bold; section header 20-22 bold; track row 56px, thumb 44x44 r8, title 17, artist 15 secondary; shelf tile 160px r12 gap 16; hero full-width-32 r16; tab bar 49+safe-area, icon 25, label 10; mini-player 64px thumb 44; search 36px r10 fill #E5E5EA/#1C1C1E; Now Playing art ~340px, title 18 semibold, artist 15 70%, play 64; lyrics current 28 bold, others 22 semibold 60%/30%; tap targets >=44px; SF/system font stack only.
- Glass/material only on floating chrome (tab bar, mini player, sheets); content flat on canvas.

## Global catalogue evidence (live 2026-12-27)
- iTunes RSS US Top Songs: 200, CORS * — global chart source.
- Deezer chart + playlist API: 200 — chart/import source.
- Spotify embed page: __NEXT_DATA__ trackList (50 tracks on Today's Top Hits) — server proxy import.
- song.link public API: 401 deprecated — not used.
- Piped playlist instance tested: empty — fallback only.
