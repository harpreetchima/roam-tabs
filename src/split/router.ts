import { attachLinkRouter, pageUid, type LinkOpen } from "../links";
import { isAutoFocusNewTab } from "../config";

function editorLink(editor: HTMLTextAreaElement) {
  const caret = editor.selectionStart;
  const source = editor.value;
  const refs = /\(\(([^()]+)\)\)|#?\[\[([^\]]+)\]\]|(?:^|\s)#([^\s#[\]()]+)/g;
  let match: RegExpExecArray;
  while ((match = refs.exec(source))) {
    if (match.index <= caret && caret <= refs.lastIndex) return match[1] || pageUid(match[2] || match[3]);
  }
}

// The listeners live outside Roam's React root, in the capture phase. Every link in
// a pane is the pane's: a plain click changes its tab, Ctrl/Cmd+click or a middle
// click opens a tab, and Ctrl/Cmd+Alt+click opens a new pane.
export function attachPaneRouter(root: HTMLElement, currentView: () => string, navigate: (uid: string, how: LinkOpen) => void) {
  let recent: {time: number; target: EventTarget} | undefined;
  const stopLinks = attachLinkRouter(root, {
    focusNewTabs: isAutoFocusNewTab,
    accepts: item => root.contains(item),
    // Only a zoomed block's own breadcrumb maps onto the pane's view.
    zoomedUid: path => path.closest(".rm-api-render--block") ? currentView() : undefined,
    open: (uid, how) => { recent = undefined; navigate(uid, how); return true; },
  });
  const stop = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); recent = undefined; };
  const key = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.isComposing ||
        e.key.toLowerCase() !== "o" || !(e.target instanceof HTMLTextAreaElement)) return;
    stop(e);
    const uid = editorLink(e.target);
    if (uid) navigate(uid, "current");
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
  root.addEventListener("keydown", key, true);
  return () => {
    stopLinks();
    root.removeEventListener("pointerdown", pointer, true);
    navigation?.removeEventListener("navigate", tripwire);
    root.removeEventListener("keydown", key, true);
  };
}
