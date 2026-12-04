import test from "node:test";
import assert from "node:assert/strict";
import { attachOrderDrag } from "../utils/map-order-drag.ts";

function setup() {
  const surface = new EventTarget();
  const button = new EventTarget();
  const captured = new Set();
  button.ownerDocument = { defaultView: surface };
  button.setPointerCapture = (id) => captured.add(id);
  button.hasPointerCapture = (id) => captured.has(id);
  button.releasePointerCapture = (id) => captured.delete(id);
  const phases = [];
  const cleanup = attachOrderDrag(button, (...args) => phases.push(args));
  const send = (type, props = {}, target = surface) => {
    const event = Object.assign(new Event(type, { cancelable: true }), {
      pointerId: 1, isPrimary: true, button: 0, clientX: 10, clientY: 20, ...props,
    });
    target.dispatchEvent(event);
    return event;
  };
  const down = (props) => send("pointerdown", props, button);
  return { button, captured, phases, send, down, cleanup };
}

test("a tap or small finger movement remains a click", () => {
  const s = setup();
  s.down(); s.send("pointermove", { clientX: 13 }); s.send("pointerup");
  assert.deepEqual(s.phases, []);
  assert.equal(s.send("click", {}, s.button).defaultPrevented, false);
  assert.equal(s.captured.size, 0);
  s.cleanup();
});

test("drag reports the drop coordinates once and suppresses the following click", () => {
  const s = setup();
  s.down(); s.send("pointermove", { clientX: 40 });
  s.send("pointerup", { clientX: 600, clientY: 200 });
  s.send("pointerup", { clientX: 600, clientY: 200 });
  assert.deepEqual(s.phases, [["inicio", 40, 20], ["mover", 40, 20], ["soltar", 600, 200]]);
  assert.equal(s.send("click", {}, s.button).defaultPrevented, true);
  assert.equal(s.captured.size, 0);
  s.cleanup();
});

for (const cancellation of ["pointercancel", "Escape", "blur", "cleanup"]) {
  test(`${cancellation} cancels a drag and prevents a later drop`, () => {
    const s = setup(); s.down(); s.send("pointermove", { clientX: 40 });
    if (cancellation === "cleanup") s.cleanup();
    else if (cancellation === "Escape") s.send("keydown", { key: "Escape" });
    else s.send(cancellation);
    s.send("pointerup");
    assert.deepEqual(s.phases.map(([phase]) => phase), ["inicio", "mover", "cancelar"]);
    assert.equal(s.captured.size, 0);
    s.cleanup();
  });
}

test("other fingers and secondary mouse buttons cannot finish or start a drag", () => {
  const s = setup();
  s.down({ button: 2 }); s.send("pointermove", { clientX: 40 });
  assert.deepEqual(s.phases, []);
  s.down(); s.send("pointermove", { pointerId: 2, clientX: 40 });
  s.send("pointerup", { pointerId: 2 });
  assert.deepEqual(s.phases, []);
  s.send("pointermove", { clientX: 40 }); s.send("pointerup");
  assert.equal(s.phases.at(-1)[0], "soltar");
  s.cleanup();
});
