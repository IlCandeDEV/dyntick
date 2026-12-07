import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { trendStroke } from "./chart.ts";

export function useTrendStroke(columns: number, goldenDivisions: number) {
  const plotRef = useRef<HTMLDivElement>(null);
  const [plotWidth, setPlotWidth] = useState(0);

  useLayoutEffect(() => {
    const plot = plotRef.current;
    if (!plot) return;
    const measure = () => {
      const { width } = plot.getBoundingClientRect();
      if (width > 0) setPlotWidth(width);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(plot);
    return () => observer.disconnect();
  }, []);

  const { line, outline } = trendStroke(plotWidth, columns, goldenDivisions);
  const strokeStyle = {
    "--trend-stroke": `${line}px`,
    "--trend-outline-width": `${outline}px`,
  } as CSSProperties;
  return { plotRef, strokeStyle };
}
