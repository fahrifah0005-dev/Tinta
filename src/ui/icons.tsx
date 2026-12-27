import type { ReactElement } from "react";

const make = (d: string, label: string) =>
  function Icon(): ReactElement {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true" role="img">
        <title>{label}</title>
        <path d={d} />
      </svg>
    );
  };

export const PlayIcon = make("M8 5.2v13.6c0 .8.9 1.3 1.6.8l10.2-6.8c.6-.4.6-1.2 0-1.6L9.6 4.4C8.9 3.9 8 4.4 8 5.2Z", "Putar");
export const PauseIcon = make("M7 5h3.4v14H7zM13.6 5H17v14h-3.4z", "Jeda");
export const NextIcon = make("M6 6.2v11.6c0 .7.8 1.1 1.4.7l8-5.8c.5-.4.5-1 0-1.4l-8-5.8C6.800 5.100 6 5.500 6 6.200ZM16.500 6H19v12h-2.500z", "Berikutnya");
export const PrevIcon = make("M18 6.200v11.600c0 .7-.8 1.100-1.400.7l-8-5.800c-.5-.4-.5-1 0-1.400l8-5.800C17.200 5.100 18 5.500 18 6.200ZM5 6h2.500v12H5z", "Sebelumnya");
export const SearchIcon = make("M10.500 4a6.500 6.500 0 1 0 4 11.600l4.300 4.300 1.400-1.400-4.300-4.300A6.500 6.500 0 0 0 10.500 4Zm0 2a4.500 4.500 0 1 1 0 9 4.500 4.500 0 0 1 0-9Z", "Cari");
export const SlidersIcon = make("M4 7h9.100a3 3 0 0 0 5.800 0H20V5h-1.100a3 3 0 0 0-5.800 0H4v2Zm12-1.500a1 1 0 1 1 0 2 1 1 0 0 1 0-2ZM4 19h1.100a3 3 0 0 0 5.800 0H20v-2h-9.100a3 3 0 0 0-5.800 0H4v2Zm4-1.500a1 1 0 1 1 0 2 1 1 0 0 1 0-2ZM4 13h5.100a3 3 0 0 0 5.800 0H20v-2h-5.100a3 3 0 0 0-5.800 0H4v2Zm8-1.500a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z", "Pengaturan");
export const ShuffleIcon = make("M16 4l4 4-4 4V9h-2.300l-3.400 5.100A3 3 0 0 1 7.800 15.500H4v-2h3.800l3.400-5.100A3 3 0 0 1 13.700 7H16V4ZM4 7.500h3.800a3 3 0 0 1 2.300 1.100l.9 1.300-1.300 1.900-1.100-1.600H4v-2.700ZM16 20l4-4-4-4v3h-2.300a1 1 0 0 1-.8-.4l-.8-1.200-1.300 1.900.5.7a3 3 0 0 0 2.400 1h2.300v3Z", "Acak");
export const RepeatIcon = make("M7 7h10v3l4-4-4-4v3H5v6h2V7Zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4Z", "Ulangi");
