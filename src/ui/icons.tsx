// Real SVG icons (stroke style, currentColor). No emoji anywhere in the UI.
import type {SVGProps} from 'react'

const base = {
  fill: 'none', stroke: 'currentColor', strokeWidth: 1.8,
  strokeLinecap: 'round', strokeLinejoin: 'round', viewBox: '0 0 24 24',
} as const

type P = SVGProps<SVGSVGElement> & {size?: number}
const make = (paths: React.ReactNode, filled = false) =>
  function Icon({size = 22, ...props}: P) {
    return (
      <svg width={size} height={size} aria-hidden="true"
        {...(filled ? {viewBox: '0 0 24 24', fill: 'currentColor'} : base)} {...props}>
        {paths}
      </svg>
    )
  }

export const IconHome = make(<><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/></>)
export const IconSearch = make(<><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></>)
export const IconLibrary = make(<><path d="M4 4v16"/><path d="M8 4v16"/><path d="m12.5 5 4.5 14.5"/><path d="M20 4v16"/></>)
export const IconPlay = make(<path d="M7 4.5v15l13-7.5z"/>, true)
export const IconPause = make(<><rect x="6" y="4.5" width="4" height="15" rx="1.2"/><rect x="14" y="4.5" width="4" height="15" rx="1.2"/></>, true)
export const IconNext = make(<><path d="M6 5v14l9-7z"/><rect x="16.5" y="5" width="2.6" height="14" rx="1"/></>, true)
export const IconPrev = make(<><path d="M18 5v14l-9-7z"/><rect x="4.9" y="5" width="2.6" height="14" rx="1"/></>, true)
export const IconShuffle = make(<><path d="M4 6h4l8 12h4"/><path d="m17 15 3 3-3 3"/><path d="M4 18h4l2.5-3.7"/><path d="M13.5 9.7 16 6h4"/><path d="m17 3 3 3-3 3"/></>)
export const IconRepeat = make(<><path d="m17 2.5 3.5 3.5L17 9.5"/><path d="M20.5 6H8a4 4 0 0 0-4 4v1"/><path d="m7 21.5-3.5-3.5L7 14.5"/><path d="M3.5 18H16a4 4 0 0 0 4-4v-1"/></>)
export const IconHeart = make(<path d="M12 20.5C7 16.5 3.5 13.2 3.5 9.3 3.5 6.4 5.7 4.5 8.2 4.5c1.6 0 3 .8 3.8 2 .8-1.2 2.2-2 3.8-2 2.5 0 4.7 1.9 4.7 4.8 0 3.9-3.5 7.2-8.5 11.2z"/>)
export const IconHeartFill = make(<path d="M12 20.5C7 16.5 3.5 13.2 3.5 9.3 3.5 6.4 5.7 4.5 8.2 4.5c1.6 0 3 .8 3.8 2 .8-1.2 2.2-2 3.8-2 2.5 0 4.7 1.9 4.7 4.8 0 3.9-3.5 7.2-8.5 11.2z"/>, true)
export const IconMore = make(<><circle cx="12" cy="5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></>, true)
export const IconChevronDown = make(<path d="m5 9 7 7 7-7"/>)
export const IconQueue = make(<><path d="M4 6h12"/><path d="M4 11h12"/><path d="M4 16h7"/><path d="m16 14.5 6 3.5-6 3.5z"/></>)
export const IconLyrics = make(<><path d="M5 5h14"/><path d="M5 10h14"/><path d="M5 15h9"/><path d="M5 20h6"/></>)
export const IconRadio = make(<><circle cx="12" cy="12" r="1.8"/><path d="M8.5 15.5a5 5 0 0 1 0-7"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M5.6 18.4a9 9 0 0 1 0-12.8"/><path d="M18.4 5.6a9 9 0 0 1 0 12.8"/></>)
export const IconPlus = make(<><path d="M12 5v14"/><path d="M5 12h14"/></>)
export const IconX = make(<><path d="M6 6l12 12"/><path d="M18 6 6 18"/></>)
export const IconCheck = make(<path d="m4.5 12.5 5 5 10-11"/>)
export const IconMusic = make(<><path d="M9 18V6l10-2v11"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="15" r="2.5"/></>)
export const IconClock = make(<><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></>)
export const IconTrash = make(<><path d="M4 7h16"/><path d="M9 7V4.5h6V7"/><path d="M6 7l1 13.5h10L18 7"/></>)
export const IconSettings = make(<><path d="M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="12" r="2.2"/><circle cx="17" cy="17" r="2.2"/></>)
export const IconGlobe = make(<><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5s1.2-6.1 3.6-8.5z"/></>)
export const IconSun = make(<><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5 5l1.8 1.8M17.2 17.2 19 19M19 5l-1.8 1.8M6.8 17.2 5 19"/></>)
export const IconMoon = make(<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z"/>)
export const IconFlame = make(<path d="M12 3c1 3-2 4.5-2 7a2.5 2.5 0 0 0 5 0c0-1-.5-1.8-1-2.5 2.3 1.2 4 3.6 4 6.5a6 6 0 0 1-12 0C6 8.5 10.5 6.5 12 3z"/>)
export const IconSpark = make(<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>)
