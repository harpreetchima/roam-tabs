import { SEARCH_ROW, searchBlockUid, searchPageTitle } from "./split/search";

// Resolves the Roam link under a press, for the native window and for embedded
// panes alike, so the same element opens the same target wherever it is clicked.

/** Where a link opens: the clicked tab, a new tab in the same pane, or a new pane. */
export type LinkOpen = "current" | "tab" | "panel";

export const BLOCK_BULLET_SELECTOR = ".rm-bullet, .simple-bullet-outer";
const BLOCK_CONTROLS = ".rm-block__controls, .controls";
const BLOCK_LINK = `${BLOCK_BULLET_SELECTOR}, ${BLOCK_CONTROLS}`;
const BLOCK_ROW = ".rm-block-main, .rm-block__self";
const BLOCK_CONTAINER = ".roam-block-container[data-block-uid], .rm-block[data-block-uid]";

// Page refs nest a `.rm-page-ref` inside a `[data-link-title][data-link-uid]` span;
// tags carry `data-tag` themselves.
const LINK_SELECTOR = [
  "[data-link-uid]",
  "[data-link-title]",
  "[data-tag]",
  BLOCK_BULLET_SELECTOR,
  ".rm-block-ref",
  ".rm-ref-page-view-title",
  ".rm-pages-title-text",
  ".starred-pages .page",
  ".rm-zoom-item",
  "a[href]",
].join(", ");

export const ZOOM_PATH_SELECTOR = ".rm-zoom-path, .zoom-path-view, .zoom-mentions-view";

export function linkElement(target: EventTarget | null, middle = false) {
  if (!(target instanceof Element) || target.closest('textarea, input, select, [contenteditable="true"]')) return null;
  // A Search row is one target, including clicks on its breadcrumb or snippet.
  const search = target.closest(SEARCH_ROW);
  if (search) return search;
  const item = target.closest(LINK_SELECTOR);
  if (middle) {
    if (target.closest(".block-expand, .rm-caret")) return null;
    const controls = target.closest(BLOCK_CONTROLS);
    // Include the bullet's gutter without taking over the separate expand caret.
    if (controls && controls.closest(BLOCK_ROW) && (target === controls || item?.matches(BLOCK_BULLET_SELECTOR))) {
      return controls;
    }
  }
  return item;
}

function blockOwner(item: Element) {
  return item.closest(BLOCK_CONTAINER) || item.closest(BLOCK_ROW);
}

/** The UID of the view a breadcrumb path belongs to, when that is known. */
export type ZoomedUid = (path: Element) => string | undefined;

export function pageUid(title: string | null | undefined) {
  if (!title) return;
  return window.roamAlphaAPI.data.pull("[:block/uid]", [":node/title", title])?.[":block/uid"] as string | undefined;
}

export function isPageUid(uid: string) {
  return typeof window.roamAlphaAPI.data.pull("[:node/title]", [":block/uid", uid])?.[":node/title"] === "string";
}

function hashUid(href: string | null | undefined) {
  if (!href) return;
  try {
    const url = new URL(href, location.href);
    if (url.origin !== location.origin || url.pathname !== location.pathname) return;
    const match = /^#\/app\/([^/]+)\/page\/([^/?#]+)(?:\?.*)?$/.exec(url.hash);
    if (match && decodeURIComponent(match[1]) === window.roamAlphaAPI.graph.name) return decodeURIComponent(match[2]);
  } catch { /* Invalid URLs and percent encoding are not Roam routes. */ }
}

function breadcrumbUid(item: Element, zoomedUid: ZoomedUid) {
  const path = item.closest(ZOOM_PATH_SELECTOR);
  if (!path) return;
  // Reference rows and right-sidebar outlines show their own block's ancestors.
  const outline = path.closest(".rm-reference-item, .rm-sidebar-outline");
  const viewUid = outline ? outline.querySelector<HTMLElement>(".roam-block-container[data-block-uid]")?.dataset.blockUid : zoomedUid(path);
  if (!viewUid) return;
  const items = Array.from(path.querySelectorAll(":scope > .rm-zoom-item"));
  const index = items.indexOf(item);
  if (index < 0) return;
  let node = window.roamAlphaAPI.data.pull("[:block/uid {:block/_children ...}]", [":block/uid", viewUid]) as any;
  // Roam's overflow list keeps the trailing (nearest) ancestors visible.
  for (let i = items.length - 1; i >= index; i--) node = node?.[":block/_children"]?.[0];
  return node?.[":block/uid"] as string | undefined;
}

/**
 * The block or page a link element navigates to. Block refs resolve only for an
 * explicit open (Ctrl/Cmd, middle button): a plain click on one is Roam's to handle.
 */
export function linkUid(item: Element, explicit: boolean, zoomedUid: ZoomedUid): string | undefined {
  if (item.hasAttribute("data-link-uid")) return item.getAttribute("data-link-uid") || undefined;
  if (item.hasAttribute("data-link-title")) return pageUid(item.getAttribute("data-link-title"));
  if (item.hasAttribute("data-tag")) return pageUid(item.getAttribute("data-tag"));
  if (item.matches(BLOCK_LINK)) {
    const uid = item.closest(BLOCK_CONTAINER)?.getAttribute("data-block-uid");
    if (uid) return uid;
    const id = item.closest(BLOCK_ROW)?.querySelector('[id^="block-input-"]')?.id;
    return id?.slice(-9);
  }
  if (item.matches(".rm-block-ref")) return explicit ? item.getAttribute("data-uid") || undefined : undefined;
  if (item.matches(".rm-ref-page-view-title, .rm-pages-title-text, .starred-pages .page")) {
    return hashUid(item.closest("a[href]")?.getAttribute("href")) || pageUid(item.textContent.trim());
  }
  if (item.matches(".rm-zoom-item")) return breadcrumbUid(item, zoomedUid);
  if (item instanceof HTMLElement && item.matches(SEARCH_ROW)) return pageUid(searchPageTitle(item)) || searchBlockUid(item);
  return hashUid(item.getAttribute("href"));
}

const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

/**
 * How a mouse press asks to open a link, or undefined when the press is not a link
 * open this extension handles. Shift (Roam's sidebar), Alt alone, and macOS
 * Ctrl+click (context menu) stay with Roam / the browser.
 */
export function linkOpenFor(e: MouseEvent): LinkOpen | undefined {
  if (e.shiftKey) return;
  if (e.button === 1) return "tab";
  if (e.button !== 0) return;
  if (e.altKey) return (e.ctrlKey || e.metaKey) ? "panel" : undefined;
  const modified = IS_MAC ? e.metaKey : (e.ctrlKey || e.metaKey);
  if (IS_MAC && e.ctrlKey && !e.metaKey) return;
  return modified ? "tab" : "current";
}

export type LinkRouterOptions = {
  /** Whether this region handles `item` for this kind of open. */
  accepts(item: Element, how: LinkOpen): boolean;
  focusNewTabs(): boolean;
  zoomedUid: ZoomedUid;
  /** Opens the link; false leaves the press to Roam. */
  open(uid: string, how: LinkOpen, item: Element): boolean;
};

/**
 * Intercepts link presses in the capture phase. Roam navigates most refs on
 * mousedown, so those open on mousedown and the rest of that press (its click or
 * auxclick) is swallowed even if Roam has re-rendered under the pointer since.
 * Bullets and breadcrumbs start drags on a primary mousedown, so they open on click,
 * as does keyboard activation, which sends a click alone. A middle press is stopped
 * on mousedown only on a resolvable link, which leaves autoscroll everywhere else.
 * Blocks open on mouseup so a replaced bullet or missing auxclick cannot lose the press.
 */
export function attachLinkRouter(target: EventTarget, options: LinkRouterOptions) {
  let consumed: number | undefined;
  let pendingMiddle: { item: Element; uid: string; block?: Element | null } | undefined;
  let release: ReturnType<typeof setTimeout> | undefined;
  const stop = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const forget = () => { consumed = undefined; pendingMiddle = undefined; clearTimeout(release); };
  const press = (e: MouseEvent) => {
    if (e.type === "mousedown") forget();
    else if (consumed === e.button) { forget(); stop(e); return; }
    if (e.type === "auxclick" && e.button === 1 && pendingMiddle) {
      const { item, uid, block } = pendingMiddle;
      forget();
      if (block === undefined && e.target instanceof Element && item.contains(e.target) &&
        !options.open(uid, "tab", item)) return;
      stop(e);
      return;
    }
    const how = linkOpenFor(e);
    if (!how) return;
    const item = linkElement(e.target, e.button === 1);
    if (!item || !options.accepts(item, how)) return;
    if (e.type === "auxclick" && item.matches(BLOCK_LINK)) return;
    const uid = linkUid(item, how !== "current", options.zoomedUid);
    if (!uid) return;
    // Bullets, breadcrumbs and left-sidebar shortcuts can start drags on primary
    // mousedown, so open them on click instead.
    if (e.type === "mousedown" && e.button === 0 &&
      (item.matches(`${BLOCK_BULLET_SELECTOR}, .rm-zoom-item`) || !!item.closest(".roam-sidebar-container"))) {
      // The tab opens on click. Keep keyboard focus in the editor for a background open.
      if (how === "tab" && !options.focusNewTabs()) e.preventDefault();
      return;
    }
    // Middle-click stops autoscroll on mousedown and opens only on a matching release.
    if (e.type === "mousedown" && e.button === 1) {
      stop(e);
      pendingMiddle = { item, uid, block: item.matches(BLOCK_LINK) ? blockOwner(item) : undefined };
      return;
    }
    if (!options.open(uid, how, item)) return;
    stop(e);
    if (e.type === "mousedown") consumed = e.button;
  };
  // A press's click/auxclick is dispatched in the same task as its mouseup; a press
  // that ends without one must not swallow a later keyboard click or stale middle press.
  const up = (e: MouseEvent) => {
    // Linux pastes the primary selection into the focused editor or Search input
    // on mouseup, even after the link's middle mousedown was canceled.
    if (e.button === 1 && pendingMiddle) {
      e.preventDefault();
      const { item, uid, block } = pendingMiddle;
      if (block !== undefined) {
        pendingMiddle = undefined;
        consumed = e.button;
        const released = linkElement(e.target, true);
        if (released?.matches(BLOCK_LINK) && options.accepts(released, "tab") &&
          (released === item || (block && blockOwner(released) === block)) &&
          linkUid(released, true, options.zoomedUid) === uid) {
          options.open(uid, "tab", released);
        }
      }
    }
    if (consumed !== undefined || pendingMiddle) { clearTimeout(release); release = setTimeout(forget); }
  };
  const types = ["mousedown", "click", "auxclick"] as const;
  types.forEach(type => target.addEventListener(type, press, true));
  window.addEventListener("mouseup", up, true);
  window.addEventListener("keydown", forget, true);
  window.addEventListener("blur", forget);
  return () => {
    forget();
    types.forEach(type => target.removeEventListener(type, press, true));
    window.removeEventListener("mouseup", up, true);
    window.removeEventListener("keydown", forget, true);
    window.removeEventListener("blur", forget);
  };
}
