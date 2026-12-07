import { motion, REDUCED_MOTION_QUERY } from "./motion.ts";

export const shakeSteps = [[0, 0], [4, 6], [-4, -6], [2, 3], [-2, -3], [0, 0]] as const;

export function animateFeedback(element: Element, shake: Keyframe[], reducedMotionBrightness = 1.24) {
  const reducedMotion = matchMedia(REDUCED_MOTION_QUERY).matches;
  const frames = reducedMotion
    ? [{ filter: `brightness(${reducedMotionBrightness})` }, { filter: "brightness(1)" }]
    : shake;
  return element.animate(frames, {
    duration: reducedMotion ? motion.feedback.reducedDuration : motion.feedback.duration,
    easing: motion.feedback.easing,
  });
}
