export type DragPhase = "inicio" | "mover" | "soltar" | "cancelar";

// Pointer events support mouse, touch and pen without making map coordinates editable.
export function attachOrderDrag(button: HTMLButtonElement, onDrag: (phase: DragPhase, x: number, y: number) => void) {
  const surface = button.ownerDocument.defaultView!;
  let active: { pointerId: number; x: number; y: number; moved: boolean } | null = null;
  let suppressClick = false;
  function removeListeners() {
    surface.removeEventListener("pointermove", move);
    surface.removeEventListener("pointerup", up);
    surface.removeEventListener("pointercancel", cancel);
    surface.removeEventListener("keydown", key);
    surface.removeEventListener("blur", blur);
  }
  function finish(phase: "soltar" | "cancelar", x = 0, y = 0) {
    if (!active) return;
    const previous = active;
    active = null;
    removeListeners();
    if (button.hasPointerCapture(previous.pointerId)) button.releasePointerCapture(previous.pointerId);
    if (previous.moved) {
      suppressClick = true;
      onDrag(phase, x, y);
    }
  }
  function move(event: PointerEvent) {
    if (!active || active.pointerId !== event.pointerId) return;
    if (!active.moved && Math.hypot(event.clientX - active.x, event.clientY - active.y) < 8) return;
    if (!active.moved) {
      active.moved = true;
      onDrag("inicio", event.clientX, event.clientY);
    }
    event.preventDefault();
    onDrag("mover", event.clientX, event.clientY);
  }
  function up(event: PointerEvent) {
    if (active?.pointerId === event.pointerId) finish("soltar", event.clientX, event.clientY);
  }
  function cancel(event: PointerEvent) {
    if (active?.pointerId === event.pointerId) finish("cancelar");
  }
  function key(event: KeyboardEvent) { if (event.key === "Escape") finish("cancelar"); }
  function blur() { finish("cancelar"); }
  function click(event: MouseEvent) {
    if (suppressClick) {
      event.stopImmediatePropagation(); event.preventDefault(); suppressClick = false;
    }
  }
  function down(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || active) return;
    event.stopPropagation();
    suppressClick = false;
    active = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, moved: false };
    button.setPointerCapture(event.pointerId);
    surface.addEventListener("pointermove", move, { passive: false });
    surface.addEventListener("pointerup", up);
    surface.addEventListener("pointercancel", cancel);
    surface.addEventListener("keydown", key);
    surface.addEventListener("blur", blur);
  }
  button.addEventListener("pointerdown", down);
  button.addEventListener("click", click, true);
  return () => {
    finish("cancelar");
    removeListeners();
    button.removeEventListener("pointerdown", down);
    button.removeEventListener("click", click, true);
  };
}
