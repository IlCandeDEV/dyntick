import { animateFeedback, shakeSteps } from "./feedbackMotion.ts";

const backdropListeners = new WeakSet<HTMLDialogElement>();
// Rock around the center without shifting the popup's position.
const dialogShake = shakeSteps.map(([, angle]) => ({
  transform: `rotate(${angle / 2}deg)`,
}));

function bindBackdropFeedback(dialog: HTMLDialogElement) {
  if (backdropListeners.has(dialog)) return;
  backdropListeners.add(dialog);
  let backdropPointer: number | null = null;
  let feedback: Animation | undefined;

  const isBackdrop = (event: PointerEvent) => {
    if (event.target !== dialog || !dialog.open || dialog.hasAttribute("data-closing")) return false;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    return event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom;
  };

  dialog.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary) return;
    backdropPointer = event.button === 0 && isBackdrop(event) ? event.pointerId : null;
    if (backdropPointer !== null) event.preventDefault();
  });
  dialog.addEventListener("pointerup", (event) => {
    if (event.pointerId !== backdropPointer) return;
    backdropPointer = null;
    if (!isBackdrop(event)) return;
    feedback?.cancel();
    feedback = animateFeedback(dialog, dialogShake, 1.08);
  });
  dialog.addEventListener("pointercancel", (event) => {
    if (event.pointerId === backdropPointer) backdropPointer = null;
  });
}

export function openDialog(dialog: HTMLDialogElement | null) {
  if (!dialog || dialog.open) return;

  dialog.dataset.opening = "";
  try {
    dialog.showModal();
    bindBackdropFeedback(dialog);
    // Establish the offscreen position before starting the transition.
    dialog.getBoundingClientRect();
  } finally {
    delete dialog.dataset.opening;
  }
}

export function closeDialog(dialog: HTMLDialogElement | null, onDismiss?: () => void) {
  if (!dialog?.open || dialog.hasAttribute("data-closing")) return;

  const restingPosition = dialog.style.translate;
  const position = getComputedStyle(dialog).translate;
  const isMoving = position !== restingPosition && position !== "none";
  if (isMoving) dialog.style.translate = position;

  // Keep the modal in the top layer until its exit transitions finish.
  dialog.dataset.closing = "";
  dialog.inert = true;
  if (isMoving) {
    // Let the exit pick up from the position reached during opening.
    dialog.getBoundingClientRect();
    dialog.style.translate = restingPosition;
  }

  const finish = () => {
    const stillOpen = dialog.isConnected && dialog.open;
    if (stillOpen) dialog.close();
    dialog.inert = false;
    delete dialog.dataset.closing;
    if (stillOpen) onDismiss?.();
  };

  const transitions = dialog.getAnimations();
  if (transitions.length === 0) finish();
  else void Promise.allSettled(transitions.map((transition) => transition.finished)).then(finish);
}
