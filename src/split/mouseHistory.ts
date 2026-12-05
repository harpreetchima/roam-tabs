// Mouse side buttons: 3 is Back and 4 is Forward. Chromium reports them as mousedown,
// mouseup and auxclick and, unless one is cancelled, moves the tab's history on
// release, which is Roam's native window.
const STEP: Record<number, number> = {3: -1, 4: 1};
const EVENTS = ["mousedown", "mouseup", "auxclick"];
// How long a release stays matched to the auxclick that follows it.
const AUXCLICK_MS = 1000;

type Press = {button: number; paneId?: string; stepped: boolean; time: number};

/**
 * Send mouse Back/Forward to an embedded pane's own history. `target` names the
 * embedded pane a press belongs to, or nothing to leave the press to the browser. A
 * press decides its pane once and steps it once, on release (or on auxclick if no
 * release was seen). Every event of a press aimed at a pane is cancelled, even at
 * either end of the pane's history, so the native window never moves with it.
 */
export function trackMouseHistory(target: (event: MouseEvent) => string | undefined,
  step: (paneId: string, delta: number) => void): () => void {
  let down: Press | undefined;
  let released: Press | undefined;
  const fresh = (event: MouseEvent): Press =>
    ({button: event.button, paneId: target(event), stepped: false, time: event.timeStamp});
  const handle = (event: MouseEvent) => {
    const delta = STEP[event.button];
    if (!delta) return;
    let press: Press;
    if (event.type === "mousedown") {
      press = down = fresh(event);
      released = undefined;
    } else if (event.type === "mouseup") {
      press = down?.button === event.button ? down : fresh(event);
      down = undefined;
      released = press;
      press.time = event.timeStamp;
    } else {
      press = released?.button === event.button && event.timeStamp - released.time < AUXCLICK_MS ? released : fresh(event);
      released = undefined;
    }
    if (!press.paneId) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type !== "mousedown" && !press.stepped) {
      press.stepped = true;
      step(press.paneId, delta);
    }
  };
  const reset = () => { down = released = undefined; };
  EVENTS.forEach(type => window.addEventListener(type, handle as EventListener, true));
  window.addEventListener("blur", reset);
  return () => {
    EVENTS.forEach(type => window.removeEventListener(type, handle as EventListener, true));
    window.removeEventListener("blur", reset);
    reset();
  };
}
