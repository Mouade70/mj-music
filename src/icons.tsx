const P: Record<string, React.ReactNode> = {
  home: <><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/></>,
  homeFill: <path d="M12 3.2 3.4 10.6a.9.9 0 0 0 .6 1.6h1.5V20a1.6 1.6 0 0 0 1.6 1.6h3.4v-5.9h3v5.9h3.4A1.6 1.6 0 0 0 18.5 20v-7.8H20a.9.9 0 0 0 .6-1.6L12 3.2Z" fill="currentColor" stroke="none"/>,
  grid: <><rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/></>,
  gridFill: <><rect x="3.6" y="3.6" width="7.6" height="7.6" rx="2.2" fill="currentColor" stroke="none"/><rect x="12.8" y="3.6" width="7.6" height="7.6" rx="2.2" fill="currentColor" stroke="none"/><rect x="3.6" y="12.8" width="7.6" height="7.6" rx="2.2" fill="currentColor" stroke="none"/><rect x="12.8" y="12.8" width="7.6" height="7.6" rx="2.2" fill="currentColor" stroke="none"/></>,
  stack: <><path d="M8.5 4.5h11v11"/><path d="M5.5 7.5h11v11h-11z"/><path d="M13.2 15.8V10l3.6-.9v5.4"/><circle cx="11.7" cy="15.9" r="1.55" fill="currentColor" stroke="none"/><circle cx="15.3" cy="14.6" r="1.55" fill="currentColor" stroke="none"/></>,
  stackFill: <><path d="M9 3.6h11.4v11.4h-2.2V5.8H9z" fill="currentColor" stroke="none"/><path d="M4.6 7.2h11.6a1 1 0 0 1 1 1v11.6a1 1 0 0 1-1 1H4.6a1 1 0 0 1-1-1V8.2a1 1 0 0 1 1-1Zm8.6 7.9V9.6l3.4-.85v5.1a2.05 2.05 0 1 1-1.7-2.02V10.7l-1.7.42v4.4a2.05 2.05 0 1 1-1.7-2.02v1.6Z" fill="currentColor" stroke="none" fillRule="evenodd"/></>,
  radioFill: <><circle cx="12" cy="12" r="2.3" fill="currentColor" stroke="none"/><path d="M7.6 7.6a6.2 6.2 0 0 0 0 8.8M16.4 7.6a6.2 6.2 0 0 1 0 8.8M5.1 5.1a9.8 9.8 0 0 0 0 13.8M18.9 5.1a9.8 9.8 0 0 1 0 13.8" strokeWidth="2.1"/></>,
  search: <><circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.6-4.6"/></>,
  library: <><path d="M4 4v16"/><path d="M9 4v16"/><path d="m14.5 5 4.8 14.2"/><path d="M4 20h16"/></>,
  play: <path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none"/>,
  pause: <><rect x="6" y="4.5" width="4" height="15" rx="1.2" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1.2" fill="currentColor" stroke="none"/></>,
  next: <><path d="M6 5v14l9-7z" fill="currentColor" stroke="none"/><rect x="16.5" y="5" width="2.6" height="14" rx="1" fill="currentColor" stroke="none"/></>,
  prev: <><path d="M18 5v14l-9-7z" fill="currentColor" stroke="none"/><rect x="4.9" y="5" width="2.6" height="14" rx="1" fill="currentColor" stroke="none"/></>,
  heart: <path d="M12 20.5C6 16.5 3 13.3 3 9.6 3 6.8 5.2 4.8 7.8 4.8c1.7 0 3.3.9 4.2 2.3.9-1.4 2.5-2.3 4.2-2.3 2.6 0 4.8 2 4.8 4.8 0 3.7-3 6.9-9 10.9Z"/>,
  heartFill: <path d="M12 20.5C6 16.5 3 13.3 3 9.6 3 6.8 5.2 4.8 7.8 4.8c1.7 0 3.3.9 4.2 2.3.9-1.4 2.5-2.3 4.2-2.3 2.6 0 4.8 2 4.8 4.8 0 3.7-3 6.9-9 10.9Z" fill="currentColor"/>,
  shuffle: <><path d="M3 7h4l10 10h4"/><path d="m18 14 3 3-3 3"/><path d="M3 17h4l2.5-2.5"/><path d="M13.5 9.5 17 6h4"/><path d="m18 3 3 3-3 3"/></>,
  repeat: <><path d="m17 2.5 3.5 3.5L17 9.5"/><path d="M3.5 11V9.5A3.5 3.5 0 0 1 7 6h13.5"/><path d="m7 21.5-3.5-3.5L7 14.5"/><path d="M20.5 13v1.5A3.5 3.5 0 0 1 17 18H3.5"/></>,
  queue: <><path d="M3.5 6h13M3.5 11h13M3.5 16h8"/><path d="m16.8 14.2 4.7 2.8-4.7 2.8z" fill="currentColor" stroke="none"/></>,
  dots: <><circle cx="5" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.7" fill="currentColor" stroke="none"/></>,
  chevD: <path d="m5 9 7 7 7-7"/>,
  chevR: <path d="m9 5 7 7-7 7"/>,
  back: <path d="m14.5 5-7 7 7 7"/>,
  plus: <path d="M12 5v14M5 12h14"/>,
  x: <path d="M6 6l12 12M18 6L6 18"/>,
  sun: <><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M4.8 4.8l1.7 1.7M17.5 17.5l1.7 1.7M19.2 4.8l-1.7 1.7M6.5 17.5l-1.7 1.7"/></>,
  moon: <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5Z"/>,
  globe: <><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.7 2.6 4 5.6 4 9s-1.3 6.4-4 9c-2.7-2.6-4-5.6-4-9s1.3-6.4 4-9Z"/></>,
  radio: <><circle cx="12" cy="12" r="2"/><path d="M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/></>,
  lyrics: <><path d="M4 6.5h16M4 11h11M4 15.5h13"/><path d="M17.5 21v-6.2l3.2-1v5.4"/><circle cx="15.6" cy="21" r="1.9" fill="currentColor" stroke="none"/><circle cx="18.8" cy="19.2" r="1.9" fill="currentColor" stroke="none"/></>,
  airplay: <><path d="M12 15.5 17.5 21h-11Z" fill="currentColor" stroke="none"/><path d="M6.8 12.8a7.4 7.4 0 0 1 10.4 0M4.2 9.6a11 11 0 0 1 15.6 0"/></>,
  trash: <><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/></>,
  pin: <><path d="M9 4h6l-1 7 3.5 3.5H6.5L10 11z"/><path d="M12 14.5V21"/></>,
  disc: <><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.6"/></>,
  check: <path d="m4.5 12.5 5 5 10-11"/>,
  share: <><path d="M12 3.5v12"/><path d="m7.5 8 4.5-4.5L16.5 8"/><path d="M5 13v7.5h14V13"/></>,
  volume: <><path d="M4 9.5v5h3.5L12 19V5L7.5 9.5Z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/></>,
  download: <><path d="M12 4v11"/><path d="m7 11 5 5 5-5"/><path d="M4.5 20h15"/></>,
  compass: <><circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></>,
  sliders: <><path d="M5 7h9M18 7h1M5 12h3M12 12h7M5 17h11M20 17h-1"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="17" r="2"/></>,
  import: <><path d="M12 15V4"/><path d="m7.5 8.5 4.5-4.5 4.5 4.5"/><path d="M4.5 15v5h15v-5"/></>,
  chart: <><path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/></>,
  spark: <path d="M12 3l1.9 6.1L20 11l-6.1 1.9L12 19l-1.9-6.1L4 11l6.1-1.9Z"/>,
};
export function Icon({ name, size = 22, className }: { name: string; size?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {P[name]}
    </svg>
  );
}
