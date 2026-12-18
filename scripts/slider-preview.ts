import type { Locator } from "playwright";

/** Count geometry reads during one burst, with the pointer ending at 75%. */
export async function sliderPreviewBurst(slider: Locator, moves: number): Promise<number> {
  return slider.evaluate(async (input, count) => {
    // Let any real pointer movement settle before instrumenting this burst.
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const track = input.nextElementSibling!;
    const initialBounds = track.getBoundingClientRect();
    const measure = track.getBoundingClientRect;
    let reads = 0;
    track.getBoundingClientRect = () => {
      reads++;
      return measure.call(track);
    };
    try {
      for (let index = 1; index <= count; index++) {
        input.dispatchEvent(new PointerEvent("pointermove", {
          bubbles: true,
          pointerType: "mouse",
          clientX: initialBounds.left + initialBounds.width * 0.75 * index / count,
        }));
      }
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      return reads;
    } finally {
      track.getBoundingClientRect = measure;
    }
  }, moves);
}
