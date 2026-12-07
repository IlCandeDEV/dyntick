type Bounds = Pick<DOMRectReadOnly, "left" | "right" | "top" | "bottom" | "width" | "height">;

export const ONBOARDING_INSET = 12;
const GAP = 14;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

export function placeOnboardingTip(anchor: Bounds, viewport: Bounds, tip: { width: number; height: number }, preferBelow: boolean) {
  const centerX = anchor.left + anchor.width / 2;
  const centerY = anchor.top + anchor.height / 2;
  const inset = ONBOARDING_INSET;
  const left = clamp(centerX - tip.width / 2, viewport.left + inset, viewport.right - tip.width - inset);
  const top = clamp(centerY - tip.height / 2, viewport.top + inset, viewport.bottom - tip.height - inset);
  const positions = {
    bottom: { x: left, y: anchor.bottom + GAP },
    top: { x: left, y: anchor.top - tip.height - GAP },
    right: { x: anchor.right + GAP, y: top },
    left: { x: anchor.left - tip.width - GAP, y: top },
  };
  const sides: readonly (keyof typeof positions)[] = preferBelow ? ["bottom", "top", "right", "left"] : ["right", "left", "bottom", "top"];
  const anchorVisible = anchor.width > 0 && anchor.height > 0 && anchor.left < viewport.right && anchor.right > viewport.left &&
    anchor.top < viewport.bottom && anchor.bottom > viewport.top;
  const side = anchorVisible && sides.find((candidate) => {
    const { x, y } = positions[candidate];
    return x >= viewport.left + inset && x + tip.width <= viewport.right - inset &&
      y >= viewport.top + inset && y + tip.height <= viewport.bottom - inset;
  });
  if (!side) {
    const above = anchor.top - GAP - viewport.top - inset;
    const below = viewport.bottom - inset - anchor.bottom - GAP;
    if (anchorVisible && Math.max(above, below) >= 80) {
      const bottom = below >= above;
      return {
        side: bottom ? "bottom" : "top", x: left, y: bottom ? anchor.bottom + GAP : viewport.top + inset,
        anchorVisible, maxHeight: Math.max(above, below), arrowX: clamp(centerX - left, 12, tip.width - 12), arrowY: 0,
      } as const;
    }
    return { side: "docked", x: viewport.right - tip.width - inset, y: viewport.bottom - tip.height - inset, anchorVisible } as const;
  }
  const { x, y } = positions[side];
  return { side, x, y, anchorVisible, arrowX: clamp(centerX - x, 12, tip.width - 12), arrowY: clamp(centerY - y, 12, tip.height - 12) };
}
