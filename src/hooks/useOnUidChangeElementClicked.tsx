// Roam surfaces that navigate on (Ctrl/Cmd+)press. A modified press anywhere else
// (an editor, a non-navigating menu or control) must not mark the next route as
// "open in new tab".
export const NAVIGATION_TARGET_SELECTOR = [
  "a[href]",
  ".rm-page-ref",
  ".rm-block-ref",
  "[data-link-title]",
  "[data-link-uid]",
  ".rm-ref-page-view-title",
  ".rm-zoom-item",
  ".rm-pages-title-text",
  ".rm-bullet",
  ".controls",
  ".rm-block__controls",
  ".starred-pages .page",
  ".log-button",
  ".rm-search-list-item",
  ".rm-find-or-create__menu .bp3-menu-item",
  ".bp3-popover .bp3-menu-item",
  ".bp3-omnibar .bp3-menu-item",
].join(", ");

const NON_NAVIGATION_SELECTOR = [
  "textarea",
  "input",
  "select",
  "[contenteditable=\"true\"]",
  ".roam-tabs",
  ".rt-pane",
  ".rt-pane-header",
  ".roam-tabs-switch-omnibar",
  ".bp3-context-menu",
].join(", ");

export function isNavigationTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return !target.closest(NON_NAVIGATION_SELECTOR) && !!target.closest(NAVIGATION_TARGET_SELECTOR);
}

/** Observe committed Roam routes; subscription belongs to one extension load. */
export function initNavigationTracking(
  onNavigate: (uid: string | undefined, newTab: boolean) => void
): () => void {
  let disposed = false;
  let lastRoute: string | undefined;
  let modifiedClick = false;
  let consumedThisPress = false;
  let intentTimer: ReturnType<typeof setTimeout> | undefined;

  const clearIntent = () => {
    modifiedClick = false;
    if (intentTimer !== undefined) clearTimeout(intentTimer);
    intentTimer = undefined;
  };

  const resetPress = () => {
    consumedThisPress = false;
    clearIntent();
  };

  const scheduleClearIntent = (delayMs: number) => {
    if (intentTimer !== undefined) clearTimeout(intentTimer);
    intentTimer = setTimeout(clearIntent, delayMs);
  };

  const captureIntent = (event: MouseEvent, delayMs: number) => {
    clearIntent();
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.button !== 0) return;
    // Keep the capture-phase press (Roam navigates refs on mousedown), but only for
    // surfaces that actually navigate.
    if (!isNavigationTarget(event.target)) return;
    modifiedClick = true;
    scheduleClearIntent(delayMs);
  };

  // Roam navigates page/block refs on mousedown (before pointerup/click, often
  // unmounting the target before click can fire), so capture intent on pointerdown
  // and also refresh on click for click-driven links held longer than 750ms.
  const onPointerDown = (event: PointerEvent) => {
    consumedThisPress = false;
    captureIntent(event, 750);
  };
  const onClick = (event: MouseEvent) => {
    if (consumedThisPress) {
      consumedThisPress = false;
      return;
    }
    captureIntent(event, 150);
  };
  const onPointerUp = () => {
    if (modifiedClick) scheduleClearIntent(150);
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (event.key !== "Control" && event.key !== "Meta") clearIntent();
  };

  const onRouteChange = () => {
    if (disposed) return;
    const hash = window.location.hash;
    if (hash === lastRoute) return;
    lastRoute = hash;
    const newTab = modifiedClick;
    if (newTab) consumedThisPress = true;
    clearIntent();
    const parts = hash.replace(/^#\/?/, "").split("/");
    let uid: string | undefined;
    try {
      const graph = decodeURIComponent(parts[1] || "");
      if (parts[0] === "app" && graph === window.roamAlphaAPI.graph.name && parts[2] === "page") {
        uid = decodeURIComponent((parts[3] || "").split("?")[0]) || undefined;
      }
    } catch {
      // An incomplete or malformed hash represents no active page.
    }
    onNavigate(uid, newTab);
  };

  document.addEventListener("pointerdown", onPointerDown, true);
  document.addEventListener("pointerup", onPointerUp, true);
  document.addEventListener("pointercancel", resetPress, true);
  document.addEventListener("click", onClick, true);
  document.addEventListener("keydown", onKeydown, true);
  window.addEventListener("blur", resetPress);
  window.addEventListener("hashchange", onRouteChange);
  window.addEventListener("popstate", onRouteChange);
  // currententrychange also covers committed pushState/replaceState changes,
  // which do not dispatch hashchange. Older clients keep the hash fallback.
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  navigation?.addEventListener("currententrychange", onRouteChange);
  onRouteChange();

  return () => {
    if (disposed) return;
    disposed = true;
    resetPress();
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("pointerup", onPointerUp, true);
    document.removeEventListener("pointercancel", resetPress, true);
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("keydown", onKeydown, true);
    window.removeEventListener("blur", resetPress);
    window.removeEventListener("hashchange", onRouteChange);
    window.removeEventListener("popstate", onRouteChange);
    navigation?.removeEventListener("currententrychange", onRouteChange);
  };
}
