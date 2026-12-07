import { motion } from "./motion.ts";

const { speed, coastDuration, frameLimit, coastDistance } = motion.keyboardScroll;
const scrollStep = speed * coastDuration / 2;

type ScrollKey = "j" | "k" | "arrowdown" | "arrowup";

export function isPageScrollKey(key: string): key is ScrollKey {
  return key === "j" || key === "k" || key === "arrowdown" || key === "arrowup";
}

function scrollsDown(key: ScrollKey) {
  return key === "j" || key === "arrowdown";
}

export function createKeyboardScroll(page: Element, reducedMotion: MediaQueryList) {
  const heldKeys = new Set<ScrollKey>();
  let activeKey: ScrollKey = "j";
  let frame: number | null = null;
  let lastFrameTime = 0;
  let position = 0;
  let coastRemaining = 0;

  const stop = () => {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
    heldKeys.clear();
    coastRemaining = 0;
  };

  const scroll = (timestamp: number) => {
    frame = null;
    const elapsed = Math.max(0, Math.min(frameLimit, timestamp - lastFrameTime));
    lastFrameTime = timestamp;
    let distance = elapsed * speed;
    if (heldKeys.size === 0) {
      const step = Math.min(elapsed, coastRemaining);
      distance = coastDistance(coastRemaining, step);
      coastRemaining -= step;
    }

    const limit = Math.max(0, page.scrollHeight - page.clientHeight);
    const down = scrollsDown(activeKey);
    position = Math.max(0, Math.min(limit, position + (down ? distance : -distance)));
    page.scrollTo({ top: position, behavior: "instant" });
    const reachedEdge = down ? position === limit : position === 0;
    if (!reachedEdge && (heldKeys.size > 0 || coastRemaining > 0)) {
      frame = requestAnimationFrame(scroll);
    }
  };

  const start = () => {
    if (frame !== null) return;
    position = page.scrollTop;
    lastFrameTime = performance.now();
    frame = requestAnimationFrame(scroll);
  };

  const press = (key: ScrollKey, repeat: boolean) => {
    if (reducedMotion.matches) {
      stop();
      page.scrollBy({ top: scrollsDown(key) ? scrollStep : -scrollStep, behavior: "instant" });
      return;
    }
    if (repeat) return;
    heldKeys.add(key);
    activeKey = key;
    start();
  };

  const release = (key: ScrollKey) => {
    if (!heldKeys.delete(key) || key !== activeKey) return;
    const previousKey = [...heldKeys].at(-1);
    if (previousKey) {
      activeKey = previousKey;
      start();
    } else {
      coastRemaining = coastDuration;
    }
  };

  return { press, release, stop };
}
