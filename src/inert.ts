/**
 * Make a hidden region non-interactive and remove it from sequential focus.
 * If focus is still inside (an editor finishing up), wait for it to leave before
 * applying `inert`, so the browser does not force a blur mid-edit. Returns a
 * cleanup that cancels a pending application (it never removes an applied one;
 * call again with `false` for that).
 */
export function setInertWhenIdle(element: HTMLElement, inert: boolean): () => void {
  if (!inert) {
    element.removeAttribute("inert");
    return () => {};
  }
  let done = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  const cleanup = () => {
    done = true;
    element.removeEventListener("focusout", onFocusOut, true);
    if (timer !== undefined) clearInterval(timer);
    timer = undefined;
  };
  const apply = () => {
    if (done) return;
    if (element.contains(document.activeElement)) return;
    element.setAttribute("inert", "");
    cleanup();
  };
  function onFocusOut() { queueMicrotask(apply); }
  apply();
  if (!done) {
    element.addEventListener("focusout", onFocusOut, true);
    // An editor removed from the DOM may not dispatch focusout.
    timer = setInterval(apply, 500);
  }
  return cleanup;
}
