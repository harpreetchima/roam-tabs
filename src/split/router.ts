const SELECTOR = "[data-link-uid], .rm-bullet, .rm-ref-page-view-title, .rm-block-ref, .rm-zoom-item, a[href]";

function pageUid(title: string) {
  return window.roamAlphaAPI.data.pull("[:block/uid]", [":node/title", title])?.[":block/uid"] as string | undefined;
}

function hashUid(href: string) {
  const match = /^#\/app\/([^/]+)\/page\/([^/?#]+)(?:\?.*)?$/.exec(href);
  try {
    if (match && decodeURIComponent(match[1]) === window.roamAlphaAPI.graph.name) return decodeURIComponent(match[2]);
  } catch { /* Invalid percent encoding is not a Roam route. */ }
}

function breadcrumbUid(item: Element, viewUid: string) {
  const path = item.closest(".rm-zoom-path");
  if (!path || !viewUid || !path.closest(".rm-api-render--block")) return;
  const items = Array.from(path.querySelectorAll(":scope > .rm-zoom-item"));
  const index = items.indexOf(item);
  if (index < 0) return;
  let node = window.roamAlphaAPI.data.pull("[:block/uid {:block/_children ...}]", [":block/uid", viewUid]) as any;
  // Roam's overflow list keeps the trailing (nearest) ancestors visible.
  for (let i = items.length - 1; i >= index; i--) node = node?.[":block/_children"]?.[0];
  return node?.[":block/uid"] as string | undefined;
}

function mouseUid(item: Element, modified: boolean, viewUid: string) {
  if (item.hasAttribute("data-link-uid")) return item.getAttribute("data-link-uid");
  if (item.matches(".rm-bullet")) {
    const uid = item.closest<HTMLElement>(".roam-block-container[data-block-uid]")?.dataset.blockUid;
    if (uid) return uid;
    const id = item.closest(".rm-block-main")?.querySelector('[id^="block-input-"]')?.id;
    return id?.slice(-9);
  }
  if (item.matches(".rm-block-ref")) return modified ? item.getAttribute("data-uid") : undefined;
  if (item.matches(".rm-ref-page-view-title")) return pageUid(item.textContent.trim());
  if (item.matches(".rm-zoom-item")) return breadcrumbUid(item, viewUid);
  return hashUid(item.getAttribute("href") || "");
}

function editorLink(editor: HTMLTextAreaElement) {
  const caret = editor.selectionStart;
  const source = editor.value;
  const refs = /\(\(([^()]+)\)\)|#?\[\[([^\]]+)\]\]|(?:^|\s)#([^\s#[\]()]+)/g;
  let match: RegExpExecArray;
  while ((match = refs.exec(source))) {
    if (match.index <= caret && caret <= refs.lastIndex) return match[1] || pageUid(match[2] || match[3]);
  }
}

// The listener lives outside Roam's React root. Capture both phases of a press:
// several Roam targets act on mousedown, while keyboard activation sends click alone.
export function attachPaneRouter(root: HTMLElement, currentView: () => string, navigate: (uid: string, newTab: boolean) => void) {
  let handled: Element | null = null;
  let recent: {time: number; target: EventTarget} | undefined;
  const stop = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); recent = undefined; };
  const mouse = (e: MouseEvent) => {
    if (e.type === "mousedown") handled = null;
    if (e.shiftKey || e.altKey || e.button !== 0 || !(e.target instanceof Element)) return;
    const item = e.target.closest(SELECTOR);
    if (!item || !root.contains(item)) return;
    if (e.type === "click" && item === handled) { handled = null; stop(e); return; }
    if (e.type === "mousedown" && item.matches(".rm-bullet, .rm-zoom-item")) return;
    const modified = e.ctrlKey || e.metaKey;
    const uid = mouseUid(item, modified, currentView());
    if (!uid) return;
    stop(e);
    if (e.type === "mousedown") handled = item;
    navigate(uid, modified);
  };
  const key = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.isComposing ||
        e.key.toLowerCase() !== "o" || !(e.target instanceof HTMLTextAreaElement)) return;
    stop(e);
    const uid = editorLink(e.target);
    if (uid) navigate(uid, false);
  };
  const pointer = (e: PointerEvent) => {
    recent = e.button === 0 && !e.shiftKey ? {time: performance.now(), target: e.target} : undefined;
  };
  const tripwire = () => {
    if (recent && performance.now() - recent.time < 300) console.debug("[roam-tabs] uncaught nav from pane", recent.target);
    recent = undefined;
  };
  const navigation = (window as Window & {navigation?: EventTarget}).navigation;
  if (process.env.NODE_ENV === "development") {
    root.addEventListener("pointerdown", pointer, true);
    navigation?.addEventListener("navigate", tripwire);
  }
  root.addEventListener("mousedown", mouse, true);
  root.addEventListener("click", mouse, true);
  root.addEventListener("keydown", key, true);
  return () => {
    root.removeEventListener("pointerdown", pointer, true);
    navigation?.removeEventListener("navigate", tripwire);
    root.removeEventListener("mousedown", mouse, true);
    root.removeEventListener("click", mouse, true);
    root.removeEventListener("keydown", key, true);
  };
}
