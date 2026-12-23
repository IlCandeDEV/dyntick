import type { SVGProps } from "react";

export type IconName =
  | "timer" | "play" | "pause" | "reset" | "settings" | "sun" | "moon"
  | "sound" | "muted" | "arrow" | "check" | "close" | "slash" | "lifebuoy" | "cup" | "display"
  | "expand" | "collapse" | "copy"
  | "book" | "spark" | "chevron" | "dashboard" | "activity" | "calendar" | "calendar-pending" | "keyboard" | "globe" | "repeat"
  | "planning" | "snow" | "waves" | "plus" | "minus" | "grip" | "pencil" | "info" | "flame" | "trophy" | "lock" | "graduation-cap" | "medal" | "scale"
  | "seed" | "germinating-seed" | "sprout" | "leafy-plant" | "flower-bud" | "flower" | "radiant-bloom";

const calendarOutline = ["M8 2v4M16 2v4M3 10h18", "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"];

const paths: Record<IconName, string[]> = {
  copy: ["M8 16H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2", "M10 8h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Z"],
  globe: ["M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z", "M3 12h18M12 3c4 4 4 14 0 18-4-4-4-14 0-18Z"],
  repeat: ["m17 2 4 4-4 4M3 11V8a2 2 0 0 1 2-2h16", "m7 22-4-4 4-4M21 13v3a2 2 0 0 1-2 2H3"],
  calendar: calendarOutline,
  "calendar-pending": [
    "M8 2v4M16 2v4M3 9h18M10 20H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4",
    "M22 17.5a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM17.5 15.5v2l1.25 1",
  ],
  activity: [...calendarOutline, "m9 16 2 2 4-4"],
  dashboard: ["M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"],
  planning: ["M3 12h18M5 5v14M12 2v20M19 5v14"],
  snow: ["M12 2v20M3.34 7l17.32 10M20.66 7 3.34 17", "m9 4 3 3 3-3m-6 16 3-3 3 3M4 10l4-1-1-4m10 14-1-4 4-1M4 14l4 1-1 4m10-14-1 4 4 1"],
  waves: [
    "M3 6c2.25 0 2.25 2 4.5 2s2.25-2 4.5-2 2.25 2 4.5 2 2.25-2 4.5-2",
    "M3 11c2.25 0 2.25 2 4.5 2s2.25-2 4.5-2 2.25 2 4.5 2 2.25-2 4.5-2",
    "M3 16c2.25 0 2.25 2 4.5 2s2.25-2 4.5-2 2.25 2 4.5 2 2.25-2 4.5-2",
  ],
  plus: ["M12 5v14M5 12h14"],
  minus: ["M5 12h14"],
  grip: ["M8 5h.01M16 5h.01M8 12h.01M16 12h.01M8 19h.01M16 19h.01"],
  pencil: ["M4 20l1-4.5 11-11a2.5 2.5 0 0 1 3.5 3.5l-11 11L4 20ZM14.5 6l3.5 3.5"],
  timer: ["M10 2h4M12 2v3M18 6l1.5-1.5", "M20 13a8 8 0 1 1-16 0 8 8 0 0 1 16 0", "M12 9v4l2 2"],
  play: ["m8 5 11 7-11 7V5Z"],
  pause: ["M7 5h3v14H7ZM14 5h3v14h-3Z"],
  reset: ["M3 10a9 9 0 1 1 1.5 7M3 4v6h6"],
  settings: ["M4 7h3m4 0h9M4 17h9m4 0h3", "M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM17 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z"],
  sun: ["M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0", "M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"],
  moon: ["M20.8 13.2A9 9 0 0 1 10.8 3.2 9 9 0 1 0 20.8 13.2Z"],
  sound: ["M11 4 6 8H3v8h3l5 4V4Z", "M15 8a6 6 0 0 1 0 8M18 5a10 10 0 0 1 0 14"],
  muted: ["M11 4 6 8H3v8h3l5 4V4Z", "m16 9 5 6M21 9l-5 6"],
  arrow: ["M4 12h16m-6-6 6 6-6 6"],
  check: ["m5 12 4 4L19 6"],
  info: ["M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z", "M12 11v5m0-8h.01"],
  close: ["m6 6 12 12M18 6 6 18"],
  slash: ["m8 18 8-12"],
  lock: ["M7 10V7a5 5 0 0 1 10 0v3M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM12 14v3"],
  lifebuoy: ["M20.4 12a8.4 8.4 0 1 1-16.8 0 8.4 8.4 0 0 1 16.8 0ZM16.1 12a4.1 4.1 0 1 1-8.2 0 4.1 4.1 0 0 1 8.2 0Z"],
  display: ["M3 5h18v12H3z", "M12 17v4m-4 0h8"],
  expand: ["M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"],
  collapse: ["M4 9h5V4m6 0v5h5M9 20v-5H4m11 5v-5h5"],
  cup: [
    "M5 9h12l-1 5a4.5 4.5 0 0 1-4.4 3.6h-1.2A4.5 4.5 0 0 1 6 14L5 9Z",
    "M16.7 10h2.5a2 2 0 0 1 0 4h-3.1",
    "M3 21h18M10 6c-1.5-1.2 1.5-2.1 0-3.6",
  ],
  book: ["M12 6C8 3 4 4 2 5v14c3-1 6-1 10 1 4-2 7-2 10-1V5c-2-1-6-2-10 1ZM12 6v14"],
  "graduation-cap": ["m2.5 9.5 9.5-4.5 9.5 4.5-9.5 4.5-9.5-4.5Z", "M6.5 11.5v4.2c3.3 2.8 7.7 2.8 11 0v-4.2", "M21.5 9.5V16"],
  scale: ["M12 3v17m-5 0h10M4 7h16", "m5.5 7-3 7h6l-3-7Zm13 0-3 7h6l-3-7Z"],
  medal: [
    "M10 10.4 6 3h4.5l4 7.6M14.5 10.6 18 3h-4.5L12 5.8",
    "M17.5 15.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0Z",
    "m10 15.5 1.4 1.4 2.6-2.7",
  ],
  spark: ["m12 3 2.7 6.3L21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7L12 3Z"],
  flame: [
    "M12 22c3.9 0 7-3 7-7 0-2.7-1.4-5-3.5-6.8 0 1.6-.8 2.7-2 3.3C14 7.4 11.8 4 9 2c.4 5-4 8-4 13 0 4 3.1 7 7 7Z",
    "M12 22a3 3 0 0 0 3-3c0-1.8-1.6-3.2-3-4.5-1.4 1.3-3 2.7-3 4.5a3 3 0 0 0 3 3Z",
  ],
  trophy: ["M7 3h10v6a5 5 0 0 1-10 0V3ZM7 5H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4M12 14v4m-4 3h8m-7 0v-3h6v3"],
  seed: [
    "M5 15c0-4.8 5-8.6 13.5-9.5C18 13.7 14.1 19 9.2 19 6.8 19 5 17.4 5 15Z",
    "M7 17c2.3-2.8 4.7-5 7.8-7.4",
  ],
  "germinating-seed": [
    "M4.5 17.5c2.5-3.1 7.5-2.9 10.2-.5-2 3.1-6.9 4.7-9.4 2.9-.8-.6-1-1.5-.8-2.4Z",
    "M9.5 17.5c1.5-3 1.8-5.9 3-8.5m0 0c.1-3.4 2.7-5.9 6.9-6-1 4.1-3.4 6.1-6.9 6Z",
  ],
  sprout: [
    "M12 21v-7m-7 7h14",
    "M12 15C6 15.7 3 12.2 3 7c5.1 0 8.1 2.7 9 8Zm0 0c.7-5.1 3.7-7.8 9-8 0 5.1-3.1 8-9 8Z",
  ],
  "leafy-plant": [
    "M5 21h14m-7 0V8",
    "M12 8C9 7.6 7.7 4.9 8.6 2.5 12 3.3 13.1 5.5 12 8Zm0 5c1.2-4 3.7-5.6 7.5-5.5-.6 4-3 5.9-7.5 5.5Zm0 4C7.7 17.3 5 15 4.7 11c4.1.1 6.5 2.2 7.3 6Z",
  ],
  "flower-bud": [
    "M5 21h14m-7 0V10",
    "M12 10A4.5 4.5 0 0 1 7.5 5.5V4l2.7 1.5L12 2l1.8 3.5L16.5 4v1.5A4.5 4.5 0 0 1 12 10Z",
    "M12 17c-4.3.3-6.8-1.8-7.5-5.5 4 0 6.4 2 7.5 5.5Zm0 1c.9-3.6 3.4-5.6 7.5-5.5-.8 3.7-3.1 5.7-7.5 5.5Z",
  ],
  flower: [
    "M12 4c-1.8-2.8-5.3-.9-4.5 1.9-2.8.1-3.5 3.7-1 4.7-.1 2.7 3.5 3.4 5.5 1.3 2 2.1 5.6 1.4 5.5-1.3 2.5-1 1.8-4.6-1-4.7C17.3 3.1 13.8 1.2 12 4Z",
    "M13.5 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z",
    "M7 22h10m-5 0V12m0 7c-3.5.2-5.6-1.5-6-4.4 3 0 5 1.4 6 4.4Z",
  ],
  "radiant-bloom": [
    "M12 3.5c-1.5-2.7-4.8-1.1-4.5 1.5-2.6.2-3.1 3.5-.9 4.5-.3 2.6 3 3.8 5.4 1.9 2.4 1.9 5.7.7 5.4-1.9 2.2-1 1.7-4.3-.9-4.5.3-2.6-3-4.2-4.5-1.5Z",
    "M13.5 7.4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z",
    "M12 22V11.5M6.5 22h11M12 19c-4.5.3-7.3-1.9-7.8-5.3 4 .1 6.7 2.1 7.8 5.3Zm0 0c1.1-3.2 3.8-5.2 7.8-5.3-.5 3.4-3.3 5.6-7.8 5.3Z",
    "M3 3v3M1.5 4.5h3M21 3v3m-1.5-1.5h3M2.5 10.5h.01m18.99 0h.01",
  ],
  chevron: ["m9 5 7 7-7 7"],
  keyboard: ["M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z", "M7 9h1m3 0h1m3 0h2M7 13h1m3 0h1m3 0h2M8 16h8"],
};

// Optical adjustments in viewBox units balance asymmetric ink, rather than its box.
// Keep these outside the motion group so hover never replaces the resting alignment.
const opticalOffsets: Partial<Record<IconName, readonly [number, number]>> = {
  timer: [0, .35],
  play: [.55, 0],
  pause: [0, .15],
  reset: [.35, .2],
  moon: [.65, -.55],
  sound: [.6, 0],
  muted: [1, 0],
  arrow: [-.65, 0],
  check: [0, .2],
  cup: [.15, .35],
  book: [0, -.15],
  chevron: [-.5, 0],
};

export function Icon({ name, className, ...props }: SVGProps<SVGSVGElement> & { name: IconName }) {
  const [x, y] = opticalOffsets[name] ?? [0, 0];
  return (
    <svg className={`ui-icon${className ? ` ${className}` : ""}`} data-icon={name}
      width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <g className="icon-optical" transform={`translate(${x} ${y})`}>
        <g className="icon-motion">
          {paths[name].map((d, index) => <path className={name === "lifebuoy" ? "lifebuoy-ring" : undefined}
            d={d} key={index} />)}
          {name === "lifebuoy" && <>
            <circle className="lifebuoy-bands" cx="12" cy="12" r="6.25" strokeWidth="4.3"
              strokeLinecap="butt" strokeDasharray="4 5.817" transform="rotate(26.7 12 12)" />
            <path d="M6 6C7.8-.25 16.2-.25 18 6C24.25 7.8 24.25 16.2 18 18C16.2 24.25 7.8 24.25 6 18C-.25 16.2-.25 7.8 6 6Z"
              strokeWidth=".85" transform="rotate(45 12 12)" />
          </>}
        </g>
      </g>
    </svg>
  );
}

const brandOutline = "M16 9.5C12.2 6.7 8.3 6 3.75 7.25v16.5c4.55-1.25 8.45-.55 12.25 2.25 3.8-2.8 7.7-3.5 12.25-2.25V9.1c0-1.4-.53-1.88-1.6-1.16-1.63 1.09-2.86 2.83-4.09 4.57q-.43.6-.92.1l-2.29-2.29M16 9.5V26";
const brandStrokeWidth = 2.25;

export function brandFaviconHref(color: string) {
  const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none" stroke="${color}"
    stroke-width="${brandStrokeWidth}" stroke-linecap="round" stroke-linejoin="round"><path d="${brandOutline}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(icon)}`;
}

export function BrandMark() {
  return (
    <svg className="ui-icon brand-symbol" data-icon="brand" width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor"
      strokeWidth={brandStrokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <g className="icon-motion">
        <path d={brandOutline} />
      </g>
    </svg>
  );
}
