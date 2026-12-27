import test from 'node:test';
import assert from 'node:assert/strict';
import { installTouchZoomGuard } from '../utils/touch-zoom.ts';

function setup() {
  const surface = new EventTarget();
  const dispose = installTouchZoomGuard(surface);
  const map = { closest: selector => selector === '.leaflet-container' ? {} : null };
  const ui = { closest: () => null };
  const send = (type, targets) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { touches: targets.map(target => ({ target })) });
    surface.dispatchEvent(event);
    return event.defaultPrevented;
  };
  return { surface, dispose, map, ui, send };
}

test('one finger can still scroll the page and use controls', () => {
 const s=setup(); assert.equal(s.send('touchmove',[s.ui]),false); s.dispose();
});
test('page pinch is blocked without disabling normal taps', () => {
 const s=setup(); assert.equal(s.send('touchstart',[s.ui,s.ui]),true); assert.equal(s.send('touchmove',[s.ui,s.ui]),true); s.dispose();
});
test('two fingers within a map remain available to Leaflet', () => {
 const s=setup(); assert.equal(s.send('touchstart',[s.map,s.map]),false); assert.equal(s.send('touchmove',[s.map,s.map]),false); s.dispose();
});
test('a pinch spanning the map and an outside control cannot zoom the app', () => {
 const s=setup(); assert.equal(s.send('touchmove',[s.map,s.ui]),true); s.dispose();
});
test('Safari native page gestures outside the map are blocked and listeners are removed', () => {
 const s=setup(); const event=new Event('gesturestart',{cancelable:true}); s.surface.dispatchEvent(event); assert.equal(event.defaultPrevented,true);
 s.dispose(); assert.equal(s.send('touchmove',[s.ui,s.ui]),false);
 const later=new Event('gesturechange',{cancelable:true}); s.surface.dispatchEvent(later); assert.equal(later.defaultPrevented,false);
});
