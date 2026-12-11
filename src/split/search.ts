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
export const SEARCH_ROW = ":is(.rm-find-or-create__menu, .rm-find-or-create-modal-body__list) .bp3-menu-item";
const FIND_INPUT = "#find-or-create-input, #rm-find-or-create-modal-input";

let newTabSearch: {paneId: string; input?: Element} | undefined;
let openTimer: ReturnType<typeof setTimeout> | undefined;

export function isNewTabSearchRow(target: Element) {
  return !!newTabSearch?.input && document.activeElement === newTabSearch.input && !!target.closest(SEARCH_ROW);
}

export function cancelNewTabSearch() {
  clearTimeout(openTimer);
  openTimer = undefined;
  newTabSearch = undefined;
}

export function openNewTabSearch(paneId: string) {
  cancelNewTabSearch();
  const input = document.querySelector<HTMLInputElement>(FIND_INPUT);
  if (input) {
    input.focus();
    if (document.activeElement === input) {
      newTabSearch = {paneId, input};
      return;
    }
  }
  const trigger = document.querySelector<HTMLElement>(".rm-topbar .bp3-button:has(> .bp3-icon-search)");
  if (!trigger) return;
  // Narrow Roam mounts and focuses a distinct modal after the magnifier click.
  newTabSearch = {paneId};
  openTimer = setTimeout(cancelNewTabSearch, 1000);
  trigger.click();
}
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
  const title = item.querySelector(".rm-find-or-create-row__title > span");
  // New-page and date suggestion rows put the title after the label.
  return title?.classList.contains("rm-find-or-create-row__label")
    ? title.nextSibling?.textContent
    : title?.textContent;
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

export type SearchGesture = { modified: boolean; texts: string[]; newTabPane?: string; blockUid?: string };

/**
 * Report selections in Roam's global search (a primary press on a result, or Enter in
 * the query) before Roam handles them, and every other press or key so a stale pick
 * cannot claim a later route. `texts` holds the chosen result's visible text.
 */
export function trackSearchPicks(onPick: (gesture: SearchGesture) => void, onOther: () => void): () => void {
  let pendingMiddle: HTMLElement | undefined;
  let middleRelease: ReturnType<typeof setTimeout> | undefined;
  const resetMiddle = () => {
    pendingMiddle = undefined;
    clearTimeout(middleRelease);
  };
  // If the link router couldn't identify a block row, ask Roam to open it
  // and let the existing search-route handler consume its exact UID.
  const middle = (event: MouseEvent) => {
    if (event.button !== 1) return;
    const item = pendingMiddle;
    resetMiddle();
    if (!item || event.shiftKey || !(event.target instanceof Element) ||
        !item.contains(event.target) || !isSearchResultTarget(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!newTabSearch) onPick({modified: true, texts: []});
    item.click();
  };
  const focusIn = (event: FocusEvent) => {
    if (newTabSearch && event.target instanceof Element && event.target.matches(FIND_INPUT)) {
      if (newTabSearch.input && newTabSearch.input !== event.target) { cancelNewTabSearch(); return; }
      clearTimeout(openTimer);
      newTabSearch.input = event.target;
    }
  };
  const focusOut = (event: FocusEvent) => {
    if (event.target === newTabSearch?.input) cancelNewTabSearch();
  };
  // Roam commits these rows on click, after mousedown would move focus to the li.
  // Keep the input (and its popover) alive until the actual selection or cancellation.
  const down = (event: MouseEvent) => {
    resetMiddle();
    if (!(event.target instanceof Element)) return;
    const explicit = isNewTabSearchRow(event.target);
    if (event.button === 0 && explicit) event.preventDefault();
    if (event.button !== 1 || event.shiftKey || !isSearchResultTarget(event.target)) return;
    const item = event.target.closest<HTMLElement>(ITEM);
    if (!item || (!explicit && !item.querySelector(".rm-find-or-create-row--block"))) return;
    event.preventDefault();
    pendingMiddle = item;
  };
  const up = (event: MouseEvent) => {
    if (event.button !== 1 || !pendingMiddle) return;
    // Suppress primary-selection paste even when the pointer left the row.
    event.preventDefault();
    if (!(event.target instanceof Node) || !pendingMiddle.contains(event.target)) resetMiddle();
    else middleRelease = setTimeout(resetMiddle);
  };
  const cancel = () => {
    resetMiddle();
    cancelNewTabSearch();
  };
  const pickNewTab = (item: HTMLElement, modified: boolean) => {
    const paneId = newTabSearch.paneId;
    cancelNewTabSearch();
    onPick({modified, texts: texts(item), newTabPane: paneId, blockUid: searchBlockUid(item)});
  };
  const click = (event: MouseEvent) => {
    if (!newTabSearch?.input || event.button !== 0 || !(event.target instanceof Element)) return;
    const item = event.target.closest<HTMLElement>(SEARCH_ROW);
    if (item && !event.shiftKey && !event.altKey) pickNewTab(item, event.ctrlKey || event.metaKey);
  };
  const pointer = (event: PointerEvent) => {
    if (!(event.target instanceof Element)) return;
    if (newTabSearch) {
      if (event.target === newTabSearch.input || event.target.closest(SEARCH_ROW)) return;
      cancelNewTabSearch();
    }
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
    resetMiddle();
    if (MODIFIERS.has(event.key)) return;
    if (event.key === "Escape") { cancelNewTabSearch(); onOther(); return; }
    const target = event.target instanceof Element ? event.target : null;
    if (!target || !surface(target)) { onOther(); return; }
    if (event.key !== "Enter" || event.shiftKey || event.altKey || event.isComposing) return;
    if (newTabSearch?.input === target) {
      const item = document.querySelector<HTMLElement>(SEARCH_ROW + ".bp3-active");
      if (item) pickNewTab(item, event.ctrlKey || event.metaKey);
      return;
    }
    const item = target.matches("input, textarea") ? activeResult(target) : target.closest(ITEM) || activeResult(target);
    onPick({modified: event.ctrlKey || event.metaKey, texts: texts(item)});
  };
  const scope = new AbortController();
  const capture = {capture: true, signal: scope.signal};
  document.addEventListener("focusin", focusIn, capture);
  document.addEventListener("focusout", focusOut, capture);
  window.addEventListener("mousedown", down, capture);
  window.addEventListener("mouseup", up, capture);
  document.addEventListener("click", click, capture);
  window.addEventListener("blur", cancel, {signal: scope.signal});
  window.addEventListener("dragstart", cancel, capture);
  document.addEventListener("pointerdown", pointer, capture);
  document.addEventListener("auxclick", middle, capture);
  document.addEventListener("keydown", key, capture);
  return () => {
    scope.abort();
    cancel();
  };
}
