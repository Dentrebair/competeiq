import type { ReactNode } from "react";

import { INK, SOFT, type Hue } from "@/components/ui/hue";

/** Every drawing in the app that is not a kind of change (those are in chips.tsx). */
const SHAPE = {
  overview: (
    <>
      <rect x="2.5" y="2.5" width="5.5" height="5.5" rx="1.6" />
      <rect x="10" y="2.5" width="5.5" height="5.5" rx="1.6" />
      <rect x="2.5" y="10" width="5.5" height="5.5" rx="1.6" />
      <rect x="10" y="10" width="5.5" height="5.5" rx="1.6" />
    </>
  ),
  blueprint: <path d="M3 3.5v11h12M6.2 11.5V9M9.4 11.5V6M12.6 11.5V7.6" />,
  alerts: (
    <>
      <path d="M4.5 7.5a4.5 4.5 0 0 1 9 0c0 3.4 1.2 4.6 1.2 4.6H3.3s1.2-1.2 1.2-4.6Z" />
      <path d="M7.4 14.6a1.8 1.8 0 0 0 3.2 0" />
    </>
  ),
  competitors: (
    <>
      <path d="M3.6 8v6.2c0 .6.4 1 1 1h8.8c.6 0 1-.4 1-1V8" />
      <path d="M2.6 6.2 4 2.8h10l1.4 3.4c0 1.2-.9 2-2.1 2s-2.2-.8-2.2-2c0 1.2-.9 2-2.1 2s-2.1-.8-2.1-2c0 1.2-1 2-2.2 2s-2.1-.8-2.1-2Z" />
    </>
  ),
  reports: (
    <>
      <path d="M4.2 2.6h5.9l4 4v7.8c0 .6-.4 1-1 1H4.2a1 1 0 0 1-1-1V3.6c0-.6.4-1 1-1Z" />
      <path d="M10 2.6v4h4M6 9.6h5.4M6 12.2h3.6" />
    </>
  ),
  setup: (
    <>
      <path d="M2.6 5.4h6.2M13 5.4h2.4M2.6 12.6h2.6M9.4 12.6h6" />
      <circle cx="10.9" cy="5.4" r="2" />
      <circle cx="7.3" cy="12.6" r="2" />
    </>
  ),
  arrow: <path d="M5.4 12.6 12.6 5.4M6.6 5.4h6v6" />,
  bag: <path d="M3.8 6h10.4l.8 9H3ZM6.2 6V5a2.8 2.8 0 0 1 5.6 0v1" />,
  book: <path d="M9 4.6C7.6 3.5 5.6 3.1 3 3.2v10.6c2.6-.1 4.6.3 6 1.4 1.4-1.1 3.4-1.5 6-1.4V3.2c-2.6-.1-4.6.3-6 1.4ZM9 4.6v10.6" />,
  bulb: <path d="M6.6 12.4C5 11.4 4.1 9.8 4.1 8a4.9 4.9 0 0 1 9.8 0c0 1.8-.9 3.4-2.5 4.4v1H6.6ZM7.2 15.8h3.6" />,
  calendar: <path d="M3.4 4.6h11.2v10H3.4ZM3.4 7.8h11.2M6.4 2.8v3M11.6 2.8v3" />,
  chat: <path d="M3 4h12v8.4H8.4L5.2 15.2v-2.8H3Z" />,
  check: <path d="M3.8 9.6 7.3 13l6.9-7.6" />,
  clock: (
    <>
      <circle cx="9" cy="9" r="6.4" />
      <path d="M9 5.4V9l2.5 1.6" />
    </>
  ),
  eye: (
    <>
      <path d="M1.9 9S4.5 4.3 9 4.3 16.1 9 16.1 9 13.5 13.7 9 13.7 1.9 9 1.9 9Z" />
      <circle cx="9" cy="9" r="2" />
    </>
  ),
  flag: <path d="M4.4 15.6V2.8M4.4 3.4h8.8l-1.9 3.1 1.9 3.1H4.4" />,
  gear: (
    <>
      <circle cx="9" cy="9" r="2.3" />
      <path d="M7.6 4.0L7.8 2.0L10.2 2.0L10.4 4.0L11.6 4.5L13.1 3.2L14.8 4.9L13.5 6.4L14.0 7.6L16.0 7.8L16.0 10.2L14.0 10.4L13.5 11.6L14.8 13.1L13.1 14.8L11.6 13.5L10.4 14.0L10.2 16.0L7.8 16.0L7.6 14.0L6.4 13.5L4.9 14.8L3.2 13.1L4.5 11.6L4.0 10.4L2.0 10.2L2.0 7.8L4.0 7.6L4.5 6.4L3.2 4.9L4.9 3.2L6.4 4.5Z" />
    </>
  ),
  pencil: <path d="M11.6 3.4 14.6 6.4 6.4 14.6H3.4v-3ZM9.8 5.2l3 3" />,
  play: <path d="M6.2 4.2v9.6L13.8 9Z" fill="currentColor" />,
  plus: <path d="M9 3.8v10.4M3.8 9h10.4" />,
  right: <path d="M3 9h11.4M10 4.6 14.4 9 10 13.4" />,
  rules: <path d="M7 4.8h7.6M7 9h7.6M7 13.2h7.6M3.6 4.8h.01M3.6 9h.01M3.6 13.2h.01" />,
  shield: <path d="M9 2.4 14.4 4.4v4.2c0 3.4-2.2 5.8-5.4 7-3.2-1.2-5.4-3.6-5.4-7V4.4ZM6.6 8.9l1.8 1.8 3-3.4" />,
  sparkles: <path d="M7.6 3 9 7.2l4.2 1.4L9 10l-1.4 4.2L6.2 10 2 8.6l4.2-1.4ZM13.6 11.6l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6ZM13.4 2.4l.5 1.2 1.2.5-1.2.5-.5 1.2-.5-1.2-1.2-.5 1.2-.5Z" />,
  target: (
    <>
      <circle cx="9" cy="9" r="6.4" />
      <circle cx="9" cy="9" r="2.8" />
    </>
  ),
  user: (
    <>
      <circle cx="9" cy="6.2" r="2.9" />
      <path d="M3.4 15.2c.5-3 2.7-4.6 5.6-4.6s5.1 1.6 5.6 4.6" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof SHAPE;

/** One drawing style for the whole app: thin, round and the colour of the text beside it. */
export const Icon = ({ name, className = "size-5" }: { name: IconName; className?: string }) => (
  <svg aria-hidden viewBox="0 0 18 18" className={`shrink-0 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    {SHAPE[name]}
  </svg>
);

/** The coloured square with a drawing in it, as in a phone's settings. It is how a row or a page is found at a glance. */
export const IconTile = ({ hue, className = "size-7 rounded-lg", children }: { hue: Hue; className?: string; children: ReactNode }) => (
  <span aria-hidden className={`grid shrink-0 place-items-center ${SOFT[hue]} ${className}`}>
    {children}
  </span>
);

/** The small label above a block, with its own icon and colour so blocks can be told apart while scrolling. */
export const TileLabel = ({ icon, hue, className = "", children }: { icon: IconName; hue: Hue; className?: string; children: ReactNode }) => (
  <p className={`eyebrow flex items-center gap-2 ${INK[hue]} ${className}`}>
    <IconTile hue={hue} className="size-6 rounded-md">
      <Icon name={icon} className="size-3.5" />
    </IconTile>
    {children}
  </p>
);
