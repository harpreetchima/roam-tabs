// Roam's global search lives outside every pane: the topbar Find-or-Create box, its
// portaled results menu, and omnibar dialogs. A selection there drives Roam's native
// window, so split routing needs to know that the next route came from Search.
const SURFACE = [
  "#find-or-create-input",
  ".rm-find-or-create-wrapper",
  '[class*="rm-find-or-create"]',
  '[class*="rm-search"]',
  ".bp3-omnibar",
].join(", ");
// Inputs and menus that belong to a pane, a sidebar or Roam Tabs itself are never global search.
const OWNED = ".roam-body-main, .rt-pane, .rt-pane-header, .roam-tabs, .roam-tabs-switch-omnibar, #right-sidebar";
const ITEM = '.bp3-menu-item, [role="option"], [class*="list-item"], li';
export const SEARCH_ROW = ".rm-find-or-create__menu .bp3-menu-item";
const SIDEBAR_LINK = ".starred-pages .page, a[href], [data-link-uid], [data-link-title], [data-tag]";
const ACTIVE = '.bp3-menu-item.bp3-active, [role="option"][aria-selected="true"], [class*="list-item"].bp3-active';
const MODIFIERS = new Set(["Control", "Meta", "Shift", "Alt"]);

function surface(el: Element | null | undefined) {
  return !!el && !el.closest(OWNED) && !!el.closest(SURFACE);
}

// The query input keeps focus while its (possibly portaled) results are open. Requiring
// that focus keeps editor autocomplete menus and other popovers out of Search routing.
function searching() {
  return surface(document.activeElement);
}

function inResults(el: Element) {
  return surface(el) || (!!el.closest(".bp3-portal") && !el.closest(OWNED));
}

// The sibling <sup> is a reference count, not part of the page title.
export function searchPageTitle(item: Element) {
  return item.querySelector(".rm-find-or-create-row__title > span")?.textContent;
}

// Roam's block results expose only a snippet in the DOM. Its React list key
// contains the exact UID, including for results with identical text. Limit the
// lookup to this row; if Roam changes the key, let its native selection run.
export function searchBlockUid(item: HTMLElement): string | undefined {
  if (!item.querySelector(".rm-find-or-create-row--block")) return;
  const property = Object.keys(item).find(key => key.startsWith("__reactFiber$"));
  if (!property) return;
  const prefix = `i-${item.tabIndex}-`;
  let fiber = (item as any)[property];
  while (fiber && fiber.stateNode !== item.parentElement) {
    if (typeof fiber.key === "string" && fiber.key.startsWith(prefix)) return fiber.key.slice(prefix.length);
    fiber = fiber.return;
  }
}

function texts(item: Element | null | undefined) {
  if (!item) return [];
  // Block search results carry a body preview beneath the page title; matching only
  // page-only items (whole-item text or explicit title node without a block preview)
  // prevents a slow block navigation from misfiring as a same-page match.
  const title = searchPageTitle(item);
  if (title) return [title];
  if (item.querySelector(".rm-search-list-item, .rm-search-list-item-title, .rm-find-or-create-row--block")) return [];
  const text = item.textContent?.trim();
  return text && text.length <= 1000 ? [text] : [];
}

// The highlighted result: inside the focused surface (an omnibar holds its own list),
// else in the open results menu, which Roam may portal away from the query box.
function activeResult(from: Element) {
  return from.closest(SURFACE)?.querySelector(ACTIVE) || Array.from(document.querySelectorAll(ACTIVE)).find(inResults);
}

export function isSearchResultTarget(el: Element): boolean {
  return searching() && inResults(el);
}

export type SearchGesture = { modified: boolean; texts: string[] };

/**
 * Report selections in Roam's global search (a primary press on a result, or Enter in
 * the query) before Roam handles them, and every other press or key so a stale pick
 * cannot claim a later route. `texts` holds the chosen result's visible text.
 */
export function trackSearchPicks(onPick: (gesture: SearchGesture) => void, onOther: () => void): () => void {
  // If the link router couldn't identify a block row, ask Roam to open it
  // and let the existing search-route handler consume its exact UID.
  const middle = (event: MouseEvent) => {
    if (event.button !== 1 || event.shiftKey || !(event.target instanceof Element) || !isSearchResultTarget(event.target)) return;
    const item = event.target.closest<HTMLElement>(ITEM);
    if (!item?.querySelector(".rm-find-or-create-row--block")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    onPick({modified: true, texts: []});
    item.click();
  };
  const pointer = (event: PointerEvent) => {
    if (!(event.target instanceof Element)) return;
    if (searching() && inResults(event.target)) {
      // Shift/Alt keep Roam's sidebar behaviors; pressing the query box or backdrop is not a pick.
      if (event.button === 0 && !event.shiftKey && !event.altKey && !event.target.closest("input, textarea")) {
        const item = event.target.closest(ITEM);
        if (item) onPick({modified: event.ctrlKey || event.metaKey, texts: texts(item)});
      }
      return;
    }
    // Fallback for left-sidebar page links whose navigation isn't intercepted directly
    // by the link router (e.g. custom React click handlers). Leave `texts` empty so
    // dragging a shortcut to reorder it cannot fire the same-route timer.
    if (event.button === 0 && !event.shiftKey && !event.altKey &&
      event.target.closest(".roam-sidebar-container") &&
      event.target.closest(SIDEBAR_LINK) &&
      !event.target.closest("input, textarea")) {
      onPick({modified: event.ctrlKey || event.metaKey, texts: []});
      return;
    }
    onOther();
  };
  const key = (event: KeyboardEvent) => {
    if (MODIFIERS.has(event.key)) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !surface(target)) { onOther(); return; }
    if (event.key !== "Enter" || event.shiftKey || event.altKey || event.isComposing) return;
    const item = target.matches("input, textarea") ? activeResult(target) : target.closest(ITEM) || activeResult(target);
    onPick({modified: event.ctrlKey || event.metaKey, texts: texts(item)});
  };
  document.addEventListener("pointerdown", pointer, true);
  document.addEventListener("auxclick", middle, true);
  document.addEventListener("keydown", key, true);
  return () => {
    document.removeEventListener("pointerdown", pointer, true);
    document.removeEventListener("auxclick", middle, true);
    document.removeEventListener("keydown", key, true);
  };
}
