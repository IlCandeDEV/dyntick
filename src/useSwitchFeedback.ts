import { useRef, type PointerEvent } from "react";

export function useSwitchFeedback() {
  const ref = useRef<HTMLDivElement>(null);
  const animation = useRef<Animation | null>(null);
  const cancel = () => animation.current?.cancel();

  const showFeedback = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const track = ref.current?.querySelector(".astryx-switch");
    if (!track) return;

    cancel();
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const frames = reducedMotion
      ? [{ filter: "brightness(1.24)" }, { filter: "brightness(1)" }]
      : [[0, 0], [4, 6], [-4, -6], [2, 3], [-2, -3], [0, 0]].map(([offset, angle]) => ({
        translate: `${offset}px`,
        rotate: `${angle}deg`,
      }));
    animation.current = track.animate(frames, { duration: reducedMotion ? 240 : 360, easing: "ease-out" });
  };

  const lockedControlProps = (locked: boolean) => ({
    "data-switch-locked": locked || undefined,
    onPointerDown: locked ? showFeedback : undefined,
  });

  return { ref, cancel, lockedControlProps };
}
