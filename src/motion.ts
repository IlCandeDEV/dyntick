// Durations are in milliseconds. The scaled CSS timings follow --motion-scale.
const scaledCssDurations = {
  "--motion-quick": 140,
  "--motion-standard": 240,
  "--motion-panel": 320,
  "--motion-timer-digit": 360,
  "--page-duration": 650,
  "--motion-icon-spring": 380,
  "--motion-cycle-selection": 420,
  "--motion-cycle-detail": 360,
  "--motion-popover": 260,
  "--motion-switch-thumb": 320,
  "--motion-star-settle": 360,
  "--motion-star-sparkle": 1100,
  "--motion-exam-wiggle": 260,
  "--motion-onboarding-pulse": 1400,
  "--dialog-motion-duration": 430,
  "--honours-letter-duration": 220,
  "--honours-letter-stagger": 30,
  "--honours-switch-duration": 170,
  "--grade-slide-duration": 90,
  "--grade-snap-duration": 120,
} as const;

const cssDurations = {
  "--motion-cycle-arrow-ms-per-pixel": 160,
  "--motion-study-patterns": 300,
  "--motion-page-enter": 360,
  "--motion-save-spinner": 750,
  "--hold-duration": 1200,
  "--save-confirmation-fade": 320,
} as const;

const cssCurves = {
  "--motion-ease": "cubic-bezier(.2, .8, .2, 1)",
  "--motion-spring": "cubic-bezier(.34, 1.5, .64, 1)",
  "--motion-study-patterns-ease": "cubic-bezier(.33, 1, .67, 1)",
  "--page-ease": "cubic-bezier(.22, 1, .36, 1)",
  "--motion-switch-ease": "cubic-bezier(.3, .12, .24, 1)",
  "--dialog-motion-ease": "cubic-bezier(.36, 0, .64, 1)",
  "--motion-ease-in-out": "ease-in-out",
  "--motion-linear": "linear",
} as const;

const scrollSpeed = 1; // CSS pixels per millisecond.
const scrollCoastDuration = 280;

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export const motion = {
  interpolation: { duration: 300, ease: (progress: number) => 1 - (1 - progress) ** 3 },
  examReflow: { duration: 280, easing: cssCurves["--motion-ease"] },
  feedback: { duration: 360, reducedDuration: 240, easing: "ease-out" },
  keyboardScroll: {
    speed: scrollSpeed,
    coastDuration: scrollCoastDuration,
    frameLimit: 50,
    // Integrate the linear deceleration over the current frame.
    coastDistance: (remaining: number, elapsed: number) =>
      elapsed * scrollSpeed * (remaining - elapsed / 2) / scrollCoastDuration,
  },
  reducedDialFrameInterval: 250,
  holdDuration: cssDurations["--hold-duration"],
  saveConfirmation: { visibleDuration: 5000, fadeDuration: cssDurations["--save-confirmation-fade"] },
} as const;

export function applyMotionTokens(style: CSSStyleDeclaration) {
  for (const [name, duration] of Object.entries(scaledCssDurations)) {
    style.setProperty(name, `calc(${duration}ms * var(--motion-scale))`);
  }
  for (const [name, duration] of Object.entries(cssDurations)) style.setProperty(name, `${duration}ms`);
  for (const [name, curve] of Object.entries(cssCurves)) style.setProperty(name, curve);
}
