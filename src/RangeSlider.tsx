import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";

const rangeKeys = new Set(["ArrowDown", "ArrowLeft", "ArrowRight", "ArrowUp", "Home", "End", "PageDown", "PageUp"]);

export function RangeSlider({ label, min, max, step = 1, value, disabled, dense, valueText, displayText, format, onChange }: {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number | null;
  disabled?: boolean;
  dense?: boolean;
  valueText?: string;
  displayText?: string;
  format: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const previewFrame = useRef<number | null>(null);
  const pointerX = useRef(0);
  const [preview, setPreview] = useState<number | null>(null);
  // The native input already holds its minimum when empty. Pointer or keyboard activation can select that score.
  const inputValue = value ?? min;
  const count = (max - min) / step;
  const ticks = useMemo(() => Array.from({ length: count + 1 }, (_, index) => <span key={index} />), [count]);
  const percent = (position: number) => `${100 * (position - min) / (max - min)}%`;
  const cancelPreviewFrame = useCallback(() => {
    if (previewFrame.current === null) return;
    cancelAnimationFrame(previewFrame.current);
    previewFrame.current = null;
  }, []);
  useEffect(() => cancelPreviewFrame, [min, max, step, disabled, cancelPreviewFrame]);
  const clearPreview = () => {
    cancelPreviewFrame();
    setPreview(null);
  };
  const previewAtPointer = (event: PointerEvent<HTMLInputElement>) => {
    if (event.pointerType === "touch") {
      clearPreview();
      return;
    }
    pointerX.current = event.clientX;
    if (previewFrame.current !== null) return;
    // Sample the latest pointer position and measure the track once per frame.
    previewFrame.current = requestAnimationFrame(() => {
      previewFrame.current = null;
      const bounds = track.current?.getBoundingClientRect();
      if (!bounds || bounds.width <= 0) return;
      const fraction = Math.max(0, Math.min(1, (pointerX.current - bounds.left) / bounds.width));
      setPreview(min + Math.round(fraction * count) * step);
    });
  };
  return <div className="exam-grade-range" style={{
    "--grade-range-fill": percent(inputValue),
    "--grade-range-preview": preview === null ? undefined : percent(preview),
  } as CSSProperties}>
    <input type="range" min={min} max={max} step={step} value={inputValue}
      disabled={disabled} aria-label={label} aria-valuetext={valueText ?? format(inputValue)}
      onPointerEnter={previewAtPointer} onPointerMove={previewAtPointer}
      onPointerLeave={cancelPreviewFrame} onPointerCancel={clearPreview}
      onClick={value === null ? (event) => onChange(event.currentTarget.valueAsNumber) : undefined}
      onKeyUp={value === null ? (event) => {
        if (rangeKeys.has(event.key)) onChange(event.currentTarget.valueAsNumber);
      } : undefined}
      onChange={(event) => onChange(event.currentTarget.valueAsNumber)} />
    <div ref={track} className="exam-grade-range-visual" aria-hidden="true">
      <div className="exam-grade-range-ticks" data-dense={dense || undefined}>{ticks}</div>
      {value !== null && <div className="exam-grade-range-thumb">
        <span className="exam-grade-range-tooltip">{displayText ?? format(value)}</span>
      </div>}
      {preview !== null && <span className="exam-grade-range-tooltip exam-grade-range-preview">{format(preview)}</span>}
    </div>
  </div>;
}
