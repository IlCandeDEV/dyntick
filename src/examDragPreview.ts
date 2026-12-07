import { REDUCED_MOTION_QUERY } from "./motion.ts";

export type ExamDragPreview = {
  readonly released: boolean;
  release: (event: DragEvent) => void;
  land: (destination: HTMLElement, finish: () => void) => void;
  dispose: () => void;
};

export function startExamDragPreview(card: HTMLButtonElement, event: DragEvent, end: () => void): ExamDragPreview {
  const bounds = card.getBoundingClientRect();
  const offsetX = event.clientX - bounds.left;
  const offsetY = event.clientY - bounds.top;
  const preview = document.createElement("div");
  preview.className = "exam-drag-preview";
  preview.inert = true;
  preview.setAttribute("aria-hidden", "true");
  preview.style.width = `${bounds.width}px`;
  const clone = card.cloneNode(true) as HTMLButtonElement;
  clone.removeAttribute("id");
  clone.removeAttribute("draggable");
  clone.removeAttribute("data-dragging");
  clone.style.height = `${bounds.height}px`;
  preview.append(clone);

  // The native drag image is static. A transparent image lets the live card follow the pointer.
  const image = document.createElement("canvas");
  image.width = image.height = 1;
  image.className = "exam-drag-image";
  image.setAttribute("aria-hidden", "true");
  document.body.append(image, preview);
  event.dataTransfer?.setDragImage(image, 0, 0);

  const follow = ({ clientX, clientY }: DragEvent) => {
    preview.style.translate = `${clientX - offsetX}px ${clientY - offsetY}px`;
  };
  follow(event);
  document.addEventListener("dragover", follow, true);
  document.addEventListener("dragend", end);
  document.addEventListener("drop", end);
  const stopFollowing = () => {
    document.removeEventListener("dragover", follow, true);
    document.removeEventListener("dragend", end);
    document.removeEventListener("drop", end);
    image.remove();
  };
  let released = false;
  let revealDestination: (() => void) | undefined;
  return {
    get released() { return released; },
    release(drop) {
      released = true;
      follow(drop);
      stopFollowing();
    },
    land(destination, finish) {
      const start = preview.getBoundingClientRect();
      const target = destination.getBoundingClientRect();
      if (matchMedia(REDUCED_MOTION_QUERY).matches || !start.width || !start.height || !target.width || !target.height) {
        finish();
        return;
      }

      destination.dataset.dragLanding = "";
      revealDestination = () => {
        delete destination.dataset.dragLanding;
        window.removeEventListener("resize", finish);
        document.removeEventListener("scroll", finish, true);
      };
      preview.dataset.landing = "";
      preview.style.translate = `${target.left}px ${target.top}px`;
      window.addEventListener("resize", finish, { once: true });
      document.addEventListener("scroll", finish, { capture: true, once: true });

      const transitions = [...preview.getAnimations(), ...clone.getAnimations()]
        .filter((animation) => animation.effect?.getTiming().iterations === 1);
      if (!transitions.length) finish();
      else void Promise.allSettled(transitions.map((animation) => animation.finished)).then(finish);
    },
    dispose() {
      stopFollowing();
      revealDestination?.();
      preview.remove();
    },
  };
}
