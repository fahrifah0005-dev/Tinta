// One icon system: 24px grid, 1.75 stroke, round caps. Transport glyphs are solid, everything else is outline.
import type { ReactNode } from "react";

const outline = (children: ReactNode) =>
  function Icon() {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round">
        {children}
      </svg>
    );
  };

const solid = (d: string) =>
  function Icon() {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor">
        <path d={d} />
      </svg>
    );
  };

export const PlayIcon = solid("M8 5.2v13.6c0 .8.9 1.3 1.6.8l10.2-6.8c.6-.4.6-1.2 0-1.6L9.6 4.4C8.9 3.9 8 4.4 8 5.2Z");
export const PauseIcon = solid("M7.5 5h2.8c.4 0 .7.3.7.7v12.6c0 .4-.3.7-.7.7H7.5a.7.7 0 0 1-.7-.7V5.7c0-.4.3-.7.7-.7Zm6.2 0h2.8c.4 0 .7.3.7.7v12.6c0 .4-.3.7-.7.7h-2.8a.7.7 0 0 1-.7-.7V5.7c0-.4.3-.7.7-.7Z");
export const NextIcon = solid("M6 6.2v11.6c0 .7.8 1.1 1.4.7l8-5.8c.5-.4.5-1 0-1.4l-8-5.8C6.8 5.1 6 5.5 6 6.2ZM16.7 5.8c-.4 0-.7.3-.7.7v11c0 .4.3.7.7.7h1.6c.4 0 .7-.3.7-.7v-11c0-.4-.3-.7-.7-.7h-1.6Z");
export const PrevIcon = solid("M18 6.2v11.6c0 .7-.8 1.1-1.4.7l-8-5.8c-.5-.4-.5-1 0-1.4l8-5.8c.6-.4 1.4 0 1.4.7ZM7.3 5.8c.4 0 .7.3.7.7v11c0 .4-.3.7-.7.7H5.7a.7.7 0 0 1-.7-.7v-11c0-.4.3-.7.7-.7h1.6Z");
export const HeartIcon = solid("M12 20.3 4.9 13.4a4.8 4.8 0 0 1 6.8-6.8l.3.3.3-.3a4.8 4.8 0 0 1 6.8 6.8L12 20.3Z");

export const HeartOutlineIcon = outline(<path d="M12 19.8 5.3 13.2a4.2 4.2 0 0 1 5.9-6l.8.8.8-.8a4.2 4.2 0 0 1 5.9 6L12 19.8Z" />);
export const SearchIcon = outline(
  <>
    <circle cx="10.5" cy="10.5" r="6" />
    <path d="m15 15 5 5" />
  </>,
);
export const QueueIcon = outline(<path d="M4 6.5h11M4 11.5h11M4 16.5h6M18 9v8.2m0 0a2.2 2.2 0 1 1-1.6-2.1" />);
export const SlidersIcon = outline(
  <>
    <path d="M4 7h9M17 7h3M4 17h3M11 17h9" />
    <circle cx="15" cy="7" r="2" />
    <circle cx="9" cy="17" r="2" />
  </>,
);
export const ShuffleIcon = outline(<path d="M4 7h3.2c1.3 0 2.5.7 3.200 1.800l3.200 5.400c.7 1.100 1.900 1.800 3.200 1.800H20m0 0-2.500-2.500M20 16.500l-2.500 2.500M4 17h3.200c1.300 0 2.500-.7 3.200-1.800M14.400 8.800C15.100 7.700 16.300 7 17.600 7H20m0 0-2.500-2.500M20 7l-2.500 2.500" />);
export const RepeatIcon = outline(<path d="M5 11V9.500A2.500 2.500 0 0 1 7.500 7H19m0 0-2.500-2.500M19 7l-2.500 2.500M19 13v1.500a2.500 2.500 0 0 1-2.500 2.500H5m0 0 2.500 2.500M5 17l2.500-2.500" />);
export const FullscreenIcon = outline(<path d="M4 9V5.500C4 4.700 4.700 4 5.500 4H9M15 4h3.500c.8 0 1.500.7 1.500 1.500V9M20 15v3.500c0 .8-.7 1.500-1.500 1.500H15M9 20H5.500C4.700 20 4 19.300 4 18.500V15" />);
export const CloseIcon = outline(<path d="m6 6 12 12M18 6 6 18" />);
export const BackIcon = outline(<path d="m11 6-6 6 6 6M5 12h14" />);
export const PlusIcon = outline(<path d="M12 5v14M5 12h14" />);
export const MinusIcon = outline(<path d="M5 12h14" />);
export const VolumeIcon = outline(<path d="M4 9.500v5h3.500l4.500 4v-13l-4.500 4H4ZM15.500 9a4 4 0 0 1 0 6M18 6.500a7.500 7.500 0 0 1 0 11" />);
export const RefreshIcon = outline(<path d="M19.500 12a7.500 7.500 0 1 1-2.200-5.300M19.500 4.500v4h-4" />);
export const LyricsIcon = outline(<path d="M4 6.500h16M4 11h16M4 15.500h9M17 14.500l1.500 1.500 2.500-3" />);
export const TextSizeIcon = outline(<path d="M4 18 8.500 6 13 18M5.700 14h5.600M15.500 18l2.500-6.500 2.500 6.500M16.400 16h3.200" />);
