import { useLayoutEffect, useRef, useState } from "react";
import { interpolate } from "./chart.ts";
import { motion, REDUCED_MOTION_QUERY } from "./motion.ts";

export function useAnimatedValue<T>(target: T, active: boolean, transition: (from: T, to: T, progress: number) => T): T {
  const [displayed, setDisplayed] = useState(target);
  const current = useRef(target);

  useLayoutEffect(() => {
    const from = current.current;
    if (Object.is(from, target)) return;
    const show = (next: T) => {
      current.current = next;
      setDisplayed(next);
    };
    const reducedMotion = matchMedia(REDUCED_MOTION_QUERY);
    if (!active || reducedMotion.matches) {
      show(target);
      return;
    }

    const start = performance.now();
    const tick = (timestamp: number) => {
      const progress = Math.max(0, Math.min(1, (timestamp - start) / motion.interpolation.duration));
      if (progress === 1 || reducedMotion.matches) {
        show(target);
        return;
      }
      show(transition(from, target, motion.interpolation.ease(progress)));
      frame = requestAnimationFrame(tick);
    };
    let frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, target, transition]);

  return displayed;
}

function interpolateNumbers(from: readonly number[], to: readonly number[], progress: number): readonly number[] {
  return to.map((value, index) => interpolate(from[index], value, progress));
}

export function useAnimatedNumbers(target: readonly number[], active: boolean): readonly number[] {
  return useAnimatedValue(target, active, interpolateNumbers);
}
