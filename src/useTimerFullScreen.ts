import { useEffect, useLayoutEffect, useRef, useState } from "react";

export function useTimerFullScreen(active: boolean) {
  const ref = useRef<HTMLElement>(null);
  const pending = useRef(false);
  const [native, setNative] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const fullScreen = active && (native || expanded);

  useEffect(() => {
    const sync = () => setNative(ref.current !== null && document.fullscreenElement === ref.current);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  useEffect(() => {
    if (active) return;
    setExpanded(false);
    if (native) void document.exitFullscreen().catch(() => {});
  }, [active, native]);

  useLayoutEffect(() => {
    if (!fullScreen) return;
    const inertSiblings: HTMLElement[] = [];
    for (let element = ref.current; element && element !== document.body; element = element.parentElement) {
      for (const sibling of element.parentElement?.children ?? []) {
        if (sibling === element || !(sibling instanceof HTMLElement) || sibling.inert) continue;
        sibling.inert = true;
        inertSiblings.push(sibling);
      }
    }
    const dismiss = (event: KeyboardEvent) => {
      if (!expanded || event.key !== "Escape") return;
      event.preventDefault();
      setExpanded(false);
    };
    window.addEventListener("keydown", dismiss, true);
    return () => {
      window.removeEventListener("keydown", dismiss, true);
      for (const sibling of inertSiblings) sibling.inert = false;
    };
  }, [fullScreen, expanded]);

  const toggle = async () => {
    const card = ref.current;
    if (!card || !active || pending.current) return;
    if (expanded) {
      setExpanded(false);
      return;
    }
    pending.current = true;
    try {
      if (document.fullscreenElement === card) await document.exitFullscreen();
      else if (document.fullscreenEnabled && card.requestFullscreen) await card.requestFullscreen();
      else setExpanded(true);
    } catch {
      if (!document.fullscreenElement && card.isConnected && !card.closest("[hidden]")) setExpanded(true);
    } finally {
      pending.current = false;
    }
  };

  return { ref, fullScreen, expanded: active && expanded, toggle };
}
