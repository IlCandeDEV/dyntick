import { useRef, type PointerEvent } from "react";
import { animateFeedback, shakeSteps } from "./feedbackMotion.ts";

const switchShake = shakeSteps.map(([offset, angle]) => ({ translate: `${offset}px`, rotate: `${angle}deg` }));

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
    animation.current = animateFeedback(track, switchShake);
  };

  const lockedControlProps = (locked: boolean) => ({
    "data-switch-locked": locked || undefined,
    onPointerDown: locked ? showFeedback : undefined,
  });

  return { ref, cancel, lockedControlProps };
}
