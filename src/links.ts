import { SEARCH_ROW, searchBlockUid, searchPageTitle } from "./split/search";

// Resolves the Roam link under a press, for the native window and for embedded
// panes alike, so the same element opens the same target wherever it is clicked.

/** Where a link opens: the clicked tab, a new tab in the same pane, or a new pane. */
export type LinkOpen = "current" | "tab" | "panel";

// Page refs nest a `.rm-page-ref` inside a `[data-link-title][data-link-uid]` span;
// tags carry `data-tag` themselves.
const LINK_SELECTOR = [
  "[data-link-uid]",
  "[data-link-title]",
  "[data-tag]",
  ".rm-bullet",
  ".rm-block-ref",
  ".rm-ref-page-view-title",
  ".rm-pages-title-text",
  ".starred-pages .page",
  ".rm-zoom-item",
  "a[href]",
].join(", ");

export const ZOOM_PATH_SELECTOR = ".rm-zoom-path, .zoom-path-view, .zoom-mentions-view";

export function linkElement(target: EventTarget | null) {
  if (!(target instanceof Element) || target.closest('textarea, input, select, [contenteditable="true"]')) return null;
  // A Search row is one target, including clicks on its breadcrumb or snippet.
  return target.closest(SEARCH_ROW) || target.closest(LINK_SELECTOR);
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
  if (item.matches(".rm-bullet")) {
    const uid = item.closest<HTMLElement>(".roam-block-container[data-block-uid]")?.dataset.blockUid;
    if (uid) return uid;
    const id = item.closest(".rm-block-main")?.querySelector('[id^="block-input-"]')?.id;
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
 */
export function attachLinkRouter(target: EventTarget, options: LinkRouterOptions) {
  let consumed: number | undefined;
  let pendingMiddle: { item: Element; uid: string } | undefined;
  let release: ReturnType<typeof setTimeout> | undefined;
  const stop = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); };
  const forget = () => { consumed = undefined; pendingMiddle = undefined; clearTimeout(release); };
  const press = (e: MouseEvent) => {
    if (e.type === "mousedown") forget();
    else if (consumed === e.button) { forget(); stop(e); return; }
    if (e.type === "auxclick" && e.button === 1 && pendingMiddle) {
      const { item, uid } = pendingMiddle;
      forget();
      if (e.target instanceof Element && item.contains(e.target) && !options.open(uid, "tab", item)) return;
      stop(e);
      return;
    }
    const how = linkOpenFor(e);
    if (!how) return;
    const item = linkElement(e.target);
    if (!item || !options.accepts(item, how)) return;
    const uid = linkUid(item, how !== "current", options.zoomedUid);
    if (!uid) return;
    // Bullets, breadcrumbs and left-sidebar shortcuts can start drags on primary
    // mousedown, so open them on click instead.
    if (e.type === "mousedown" && e.button === 0 &&
      (item.matches(".rm-bullet, .rm-zoom-item") || !!item.closest(".roam-sidebar-container"))) {
      // The tab opens on click. Keep keyboard focus in the editor for a background open.
      if (how === "tab" && !options.focusNewTabs()) e.preventDefault();
      return;
    }
    // Middle-click stops autoscroll on mousedown, then opens on auxclick only if released on the link.
    if (e.type === "mousedown" && e.button === 1) {
      stop(e);
      pendingMiddle = { item, uid };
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
    if (e.button === 1 && pendingMiddle) e.preventDefault();
    if (consumed !== undefined || pendingMiddle) { clearTimeout(release); release = setTimeout(forget); }
  };
  const types = ["mousedown", "click", "auxclick"] as const;
  types.forEach(type => target.addEventListener(type, press, true));
  target.addEventListener("mouseup", up, true);
  target.addEventListener("keydown", forget, true);
  return () => {
    forget();
    types.forEach(type => target.removeEventListener(type, press, true));
    target.removeEventListener("mouseup", up, true);
    target.removeEventListener("keydown", forget, true);
  };
}
