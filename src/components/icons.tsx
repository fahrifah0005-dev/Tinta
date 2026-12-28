const make = (d: string) =>
  function Icon() {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d={d} />
      </svg>
    );
  };

export const PlayIcon = make("M8 5.2v13.6c0 .8.9 1.3 1.6.8l10.2-6.8c.6-.4.6-1.2 0-1.6L9.6 4.4C8.9 3.9 8 4.4 8 5.2Z");
export const PauseIcon = make("M7 5h3.4v14H7zM13.6 5H17v14h-3.4z");
export const NextIcon = make("M6 6.2v11.6c0 .7.8 1.1 1.4.7l8-5.8c.5-.4.5-1 0-1.4l-8-5.8C6.8 5.1 6 5.5 6 6.2ZM16.5 6H19v12h-2.5z");
export const PrevIcon = make("M18 6.2v11.6c0 .7-.8 1.1-1.4.7l-8-5.8c-.5-.4-.5-1 0-1.4l8-5.8c.6-.4 1.4 0 1.4.7ZM5 6h2.5v12H5z");
export const SearchIcon = make("M10.5 4a6.5 6.5 0 1 0 4 11.6l4.3 4.3 1.4-1.4-4.3-4.3A6.5 6.5 0 0 0 10.5 4Zm0 2a4.5 4.5 0 1 1 0 9 4.5 4.5 0 0 1 0-9Z");
export const SlidersIcon = make("M4 7h9.1a3 3 0 0 0 5.8 0H20V5h-1.1a3 3 0 0 0-5.8 0H4v2Zm0 6h3.1a3 3 0 0 0 5.8 0H20v-2h-7.1a3 3 0 0 0-5.8 0H4v2Zm0 6h9.1a3 3 0 0 0 5.8 0H20v-2h-1.1a3 3 0 0 0-5.8 0H4v2Z");
export const ShuffleIcon = make("M16 4l4 4-4 4V9h-2.3l-3.4 5.1a3 3 0 0 1-2.5 1.4H4v-2h3.8l3.4-5.1A3 3 0 0 1 13.7 7H16V4ZM4 7h3.8a3 3 0 0 1 2.5 1.4l.6.9-1.2 1.8-1.2-1.8a1 1 0 0 0-.7-.3H4V7Zm12 13v-3h-2.3a3 3 0 0 1-2.5-1.4l-.6-.9 1.2-1.8 1.2 1.8c.2.2.4.3.7.3H16v-3l4 4-4 4Z");
export const RepeatIcon = make("M7 7h10v3l4-4-4-4v3H5v6h2V7Zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4Z");
export const QueueIcon = make("M4 6h12v2H4zM4 11h12v2H4zM4 16h8v2H4zM17 12v6.2a2 2 0 1 0 1.5 1.9V15H21v-3h-4Z");
export const HeartIcon = make("M12 20.3 4.9 13.4a4.8 4.8 0 0 1 6.8-6.8l.3.3.3-.3a4.8 4.8 0 0 1 6.8 6.8L12 20.3Z");
export const HeartOutlineIcon = make("M12 20.3 4.9 13.4a4.8 4.8 0 0 1 6.8-6.8l.3.3.3-.3a4.8 4.8 0 0 1 6.8 6.8L12 20.3Zm0-2.8 5.7-5.5a2.8 2.8 0 0 0-4-4L12 9.7 10.3 8a2.8 2.8 0 0 0-4 4l5.7 5.5Z");
export const FullscreenIcon = make("M4 4h6v2H6v4H4V4Zm10 0h6v6h-2V6h-4V4ZM4 14h2v4h4v2H4v-6Zm14 0h2v6h-6v-2h4v-4Z");
export const CloseIcon = make("m6.4 5 5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4 6.4 5Z");
export const BackIcon = make("M11 5 4 12l7 7 1.4-1.4L7.8 13H20v-2H7.8l4.6-4.6L11 5Z");
export const PlusIcon = make("M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5Z");
export const VolumeIcon = make("M4 9v6h4l5 5V4L8 9H4Zm12.5 3a4 4 0 0 0-2-3.5v7a4 4 0 0 0 2-3.5Zm-2-8.5v2.1a7 7 0 0 1 0 12.8v2.1a9 9 0 0 0 0-17Z");
