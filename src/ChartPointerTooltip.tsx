import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export type ChartPointer = { x: number; y: number; anchor: HTMLElement };

export function ChartPointerTooltip({ pointer, onDismiss, className = "", animateSize = false, fading = false, summary, children }: {
  pointer: ChartPointer;
  onDismiss: () => void;
  className?: string;
  animateSize?: boolean;
  fading?: boolean;
  summary?: ReactNode;
  children: ReactNode;
}) {
  const tooltip = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = tooltip.current;
    if (!element) return;
    const anchor = pointer.anchor.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const inner = content.current;
    let width: number;
    if (inner) {
      const bounds = inner.getBoundingClientRect();
      const style = getComputedStyle(element);
      const inlinePadding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) +
        parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
      const blockPadding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) +
        parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
      const compact = summaryRef.current?.getBoundingClientRect();
      if (compact && !element.style.width) {
        element.style.width = `${compact.width + inlinePadding}px`;
        element.style.height = `${compact.height + blockPadding}px`;
        // Commit the compact size before transitioning to the measured details.
        element.getBoundingClientRect();
      }
      const target = fading && compact ? compact : bounds;
      width = bounds.width + inlinePadding;
      element.style.width = `${target.width + inlinePadding}px`;
      element.style.height = `${target.height + blockPadding}px`;
    } else {
      element.style.removeProperty("width");
      element.style.removeProperty("height");
      width = element.getBoundingClientRect().width;
    }
    const edge = 8;
    const right = Math.max(pointer.x + 12, anchor.right + 6);
    const left = Math.min(pointer.x - 12, anchor.left - 6);
    // Percentages follow the live size while keeping the tooltip centered on the pointer.
    const fitsOnRight = right + width <= clientWidth - edge;
    const placeRight = fitsOnRight && (!animateSize || clientWidth - right >= left);
    const x = placeRight ? `${right}px` : `max(${edge}px, calc(${left}px - 100%))`;
    const y = `max(${edge}px, min(calc(${pointer.y}px - 50%), calc(${clientHeight - edge}px - 100%)))`;
    element.style.translate = `${x} ${y}`;
  }, [pointer, children, animateSize, fading, summary]);

  useEffect(() => {
    window.addEventListener("scroll", onDismiss, { capture: true, passive: true });
    window.addEventListener("resize", onDismiss);
    return () => {
      window.removeEventListener("scroll", onDismiss, true);
      window.removeEventListener("resize", onDismiss);
    };
  }, [onDismiss]);

  return createPortal(
    <div ref={tooltip} className={`chart-day-tooltip chart-pointer-tooltip ${className}`.trimEnd()}
      data-animate-size={animateSize || undefined} data-fading={fading || undefined} aria-hidden="true">
      {animateSize ? <div ref={content} className="chart-pointer-tooltip-content">
        {summary && <div ref={summaryRef} className="chart-pointer-tooltip-summary">{summary}</div>}
        {children}
      </div> : children}
    </div>,
    document.body,
  );
}
