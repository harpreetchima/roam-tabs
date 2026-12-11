import { attachLinkRouter, BLOCK_BULLET_SELECTOR, isPageUid, ZOOM_PATH_SELECTOR, type LinkOpen } from "../links";
import { isNewTabSearchRow } from "../split/search";
import { isAutoFocusNewTab } from "../config";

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
  BLOCK_BULLET_SELECTOR,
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

function routeUid(hash: string): string | undefined {
  const parts = hash.replace(/^#\/?/, "").split("/");
  try {
    const graph = decodeURIComponent(parts[1] || "");
    if (parts[0] === "app" && graph === window.roamAlphaAPI.graph.name && parts[2] === "page") {
      return decodeURIComponent((parts[3] || "").split("?")[0]) || undefined;
    }
  } catch {
    // An incomplete or malformed hash represents no active page.
  }
}

/**
 * Observe committed Roam routes, and open links pressed outside embedded panes
 * with Ctrl/Cmd, Ctrl/Cmd+Alt or the middle button. `onOpenLink` returns false for
 * a press Roam should keep; a Ctrl/Cmd press then still marks Roam's route change
 * as a new tab. Subscriptions belong to one extension load.
 */
export function initNavigationTracking(
  onNavigate: (uid: string | undefined, newTab: boolean) => void,
  onOpenLink: (uid: string, how: LinkOpen, item: Element) => boolean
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
    onNavigate(routeUid(hash), newTab);
  };

  // Window capture runs ahead of every Roam listener, including document-level ones.
  const stopLinks = attachLinkRouter(window, {
    focusNewTabs: isAutoFocusNewTab,
    // Plain clicks in the main view stay with Roam's router; left-sidebar page links
    // are also routed here so they open in the focused split pane without flashing left.
    accepts: (item, how) => (how !== "current" || !!item.closest(".roam-sidebar-container")) &&
      !item.closest(NON_NAVIGATION_SELECTOR) && !isNewTabSearchRow(item),
    zoomedUid: path => {
      // Only the zoomed block's own breadcrumb, the first in the main view, maps
      // onto the route; a page route's breadcrumbs belong to its references.
      const body = path.closest(".roam-body-main");
      const uid = routeUid(window.location.hash);
      return body && uid && body.querySelector(ZOOM_PATH_SELECTOR) === path && !isPageUid(uid) ? uid : undefined;
    },
    open: (uid, how, item) => {
      if (disposed || !onOpenLink(uid, how, item)) return false;
      // This press is handled; its pointerdown intent must not mark a later route.
      resetPress();
      return true;
    },
  });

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
    stopLinks();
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
