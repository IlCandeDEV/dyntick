import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactElement } from "react";
import { Button } from "@astryxdesign/core/Button";

const HOLD_DURATION_MS = 1200;

export function HoldActionButton({ label, className, icon, disabled, onHold, onKeyboardActivate = onHold }: {
  label: string;
  className?: string;
  icon?: ReactElement;
  disabled: boolean;
  onHold: () => void;
  onKeyboardActivate?: () => void;
}) {
  const [holding, setHolding] = useState(false);
  const hold = useRef<{ button: HTMLButtonElement; pointerId: number; timeout: number } | null>(null);
  const activate = useRef(onHold);
  const cancelHold = useCallback(() => {
    if (!hold.current) return;
    window.clearTimeout(hold.current.timeout);
    hold.current = null;
    setHolding(false);
  }, []);

  useLayoutEffect(() => {
    activate.current = onHold;
    if (disabled) cancelHold();
  }, [onHold, disabled, cancelHold]);

  useLayoutEffect(() => {
    window.addEventListener("blur", cancelHold);
    return () => {
      window.removeEventListener("blur", cancelHold);
      if (hold.current) window.clearTimeout(hold.current.timeout);
    };
  }, [cancelHold]);

  const endPress = (event: PointerEvent<HTMLDivElement>) => {
    if (hold.current?.pointerId === event.pointerId) cancelHold();
  };

  return (
    <div className="hold-action" data-holding={holding}
      style={{ "--hold-duration": `${HOLD_DURATION_MS}ms` } as CSSProperties}
      onPointerDown={(event) => {
        if (disabled || hold.current || !event.isPrimary || event.button !== 0) return;
        const button = event.target instanceof Element ? event.target.closest("button") : null;
        if (!button) return;
        button.setPointerCapture(event.pointerId);
        hold.current = {
          button,
          pointerId: event.pointerId,
          timeout: window.setTimeout(() => {
            cancelHold();
            if (!document.hidden) activate.current();
          }, HOLD_DURATION_MS),
        };
        setHolding(true);
      }}
      onPointerMove={(event) => {
        const current = hold.current;
        if (current?.pointerId !== event.pointerId) return;
        const { left, top, right, bottom } = current.button.getBoundingClientRect();
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) cancelHold();
      }}
      onPointerUp={endPress} onPointerCancel={endPress} onLostPointerCapture={endPress}
      onBlur={cancelHold}
      onContextMenu={(event) => { if (hold.current) event.preventDefault(); }}>
      <Button label={label} type="button" variant="secondary" className={className}
        {...(icon ? { icon, isIconOnly: true as const, size: "lg" as const, title: label } : {})}
        isDisabled={disabled} onClick={(event) => {
          // Keyboard and assistive technology clicks have no pointer click count.
          if (event.detail === 0) onKeyboardActivate();
        }} />
    </div>
  );
}
