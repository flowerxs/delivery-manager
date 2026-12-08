/** Keep native page zoom out of the dispatch UI; Leaflet owns gestures inside maps. */
export function installTouchZoomGuard(surface: Document) {
  const inMap = (target: EventTarget | null) => Boolean((target as Element | null)?.closest?.('.leaflet-container'));
  const touch = (event: TouchEvent) => {
    if (event.touches.length > 1 && !Array.from(event.touches).every(t => inMap(t.target))) {
      if (event.cancelable) event.preventDefault();
    }
  };
  const gesture = (event: Event) => {
    if (!inMap(event.target) && event.cancelable) event.preventDefault();
  };
  surface.addEventListener('touchstart', touch, { passive: false });
  surface.addEventListener('touchmove', touch, { passive: false });
  surface.addEventListener('gesturestart', gesture, { passive: false });
  surface.addEventListener('gesturechange', gesture, { passive: false });
  return () => {
    surface.removeEventListener('touchstart', touch);
    surface.removeEventListener('touchmove', touch);
    surface.removeEventListener('gesturestart', gesture);
    surface.removeEventListener('gesturechange', gesture);
  };
}
