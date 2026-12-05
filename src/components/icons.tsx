import type { SVGProps } from 'react'

const base = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, viewBox: '0 0 16 16' }
type P = SVGProps<SVGSVGElement>

export const IChevron = (p: P) => <svg {...base} {...p}><path d="M6 4l4 4-4 4" /></svg>
export const IChevronDown = (p: P) => <svg {...base} {...p}><path d="M4 6l4 4 4-4" /></svg>
export const IFolder = (p: P) => <svg {...base} {...p}><path d="M2 4.5A1.5 1.5 0 013.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5z" /></svg>
export const IFolderOpen = (p: P) => <svg {...base} {...p}><path d="M2 11.5V4.5A1.5 1.5 0 013.5 3h2.6l1.4 1.5h4A1.5 1.5 0 0113 6v.5" /><path d="M2.3 12.2l1.6-4.6A1 1 0 014.8 7h8.7a.7.7 0 01.66.93l-1.4 4.1a1.5 1.5 0 01-1.42 1H3a.75.75 0 01-.7-.83z" /></svg>
export const IUp = (p: P) => <svg {...base} {...p}><path d="M8 13V3M4 7l4-4 4 4" /></svg>
export const IHome = (p: P) => <svg {...base} {...p}><path d="M2.5 7.5L8 3l5.5 4.5V13a.5.5 0 01-.5.5H10V10H6v3.5H3a.5.5 0 01-.5-.5z" /></svg>
export const IRefresh = (p: P) => <svg {...base} {...p}><path d="M13 8a5 5 0 11-1.5-3.55M13 3v2.5h-2.5" /></svg>
export const IEye = (p: P) => <svg {...base} {...p}><path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" /></svg>
export const IEyeOff = (p: P) => <svg {...base} {...p}><path d="M2 2l12 12M6.6 3.7A6.5 6.5 0 018 3.5C12 3.5 14.5 8 14.5 8a12 12 0 01-1.9 2.5M10.2 10.3A3 3 0 015.7 5.8M4 5.2A11.8 11.8 0 001.5 8S4 12.5 8 12.5c1 0 1.9-.3 2.7-.7" /></svg>
export const ICollapse = (p: P) => <svg {...base} {...p}><path d="M5 3l3 3 3-3M5 13l3-3 3 3" /></svg>
export const ISearch = (p: P) => <svg {...base} {...p}><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5L14 14" /></svg>
export const IX = (p: P) => <svg {...base} {...p}><path d="M4 4l8 8M12 4l-8 8" /></svg>
export const ICopy = (p: P) => <svg {...base} {...p}><rect x="5" y="5" width="8.5" height="8.5" rx="1.5" /><path d="M11 5V3.5A1.5 1.5 0 009.5 2h-6A1.5 1.5 0 002 3.5v6A1.5 1.5 0 003.5 11H5" /></svg>
export const ITerminal = (p: P) => <svg {...base} {...p}><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M4.5 6l2 2-2 2M8.5 10.5h3" /></svg>
export const IReveal = (p: P) => <svg {...base} {...p}><path d="M9 2.5h4.5V7M13.5 2.5L7 9M11.5 9.5v3a1 1 0 01-1 1h-7a1 1 0 01-1-1v-7a1 1 0 011-1h3" /></svg>
export const IAt = (p: P) => <svg {...base} {...p}><circle cx="8" cy="8" r="2.5" /><path d="M10.5 8v1a1.75 1.75 0 003.5 0V8a6 6 0 10-2.4 4.8" /></svg>
export const IOpen = (p: P) => <svg {...base} {...p}><path d="M3 2.5h6l4 4v7a1 1 0 01-1 1H3a1 1 0 01-1-1v-10a1 1 0 011-1z" /><path d="M9 2.5v4h4" /></svg>
export const IBranch = (p: P) => <svg {...base} {...p}><circle cx="4.5" cy="3.5" r="1.5" /><circle cx="4.5" cy="12.5" r="1.5" /><circle cx="11.5" cy="5.5" r="1.5" /><path d="M4.5 5v6M11.5 7c0 3-7 2-7 4" /></svg>
export const ICommit = (p: P) => <svg {...base} {...p}><circle cx="8" cy="8" r="2.5" /><path d="M1.5 8h4M10.5 8h4" /></svg>
export const IPanelLeft = (p: P) => <svg {...base} {...p}><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M6 2.5v11" /></svg>
export const IPanelRight = (p: P) => <svg {...base} {...p}><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M10 2.5v11" /></svg>
export const ISplit = (p: P) => <svg {...base} {...p}><rect x="1.5" y="2.5" width="13" height="11" rx="2" /><path d="M8 2.5v11" /></svg>
export const IMax = (p: P) => <svg {...base} {...p}><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9" /></svg>
export const IPlus = (p: P) => <svg {...base} {...p}><path d="M8 3v10M3 8h10" /></svg>
export const IBack = (p: P) => <svg {...base} {...p}><path d="M10 3.5L5.5 8l4.5 4.5" /></svg>
export const IWrap = (p: P) => <svg {...base} {...p}><path d="M2.5 4h11M2.5 8h9a2 2 0 010 4H8m0 0l1.5-1.5M8 12l1.5 1.5M2.5 12h3" /></svg>
export const IFile = (p: P) => <svg {...base} {...p}><path d="M4 1.5h5l3.5 3.5v9a.5.5 0 01-.5.5H4a.5.5 0 01-.5-.5V2a.5.5 0 01.5-.5z" /><path d="M9 1.5V5h3.5" /></svg>
export const IKey = (p: P) => <svg {...base} {...p}><circle cx="5" cy="11" r="2.5" /><path d="M7 9l6-6M11 5l1.5 1.5" /></svg>
