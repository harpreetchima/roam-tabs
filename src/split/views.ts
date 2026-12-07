import { createEmbeddedPage, type EmbeddedPage } from "../stack/embeddedPage";
import type { Tab } from "../type";
import { attachPaneRouter } from "./router";
import type { LinkOpen } from "../links";

type Editor = {blockUid: string; selection: {start: number; end: number}};
type Position = {top: number; editor?: Editor};
const positions = new Map<string, Map<string, Position>>();
const mounted = new Map<string, ReturnType<typeof mountView>>();
const controllers = new Set<EmbeddedPage>();
let stopNativeRestore = () => {};

function rememberEditor(el: HTMLTextAreaElement): Editor | undefined {
  const focused = window.roamAlphaAPI.ui.getFocusedBlock();
  const uid = focused?.["block-uid"] && el.id.endsWith("-" + focused["block-uid"])
    ? focused["block-uid"] : el.closest<HTMLElement>(".roam-block-container[data-block-uid]")?.dataset.blockUid || el.id.slice(-9);
  if (!uid || !el.id.endsWith("-" + uid)) return;
  return {blockUid: uid, selection: {start: el.selectionStart, end: el.selectionEnd}};
}

// Roam commits the editor DOM after its render call resolves. Restore only inside
// the new window, and give up on a fresh user gesture or a bounded timeout.
function restore(position: Position, resolve: () => HTMLElement | null, observe: HTMLElement,
  canFocus: () => boolean, waitFor: (scope: HTMLElement) => boolean = () => true) {
  let stopped = false;
  let frame = 0;
  let focusRequested = false;
  const observer = new MutationObserver(schedule);
  const timer = setTimeout(stop, 2200);
  const inputs = ["pointerdown", "wheel", "keydown", "touchstart"];
  function stop() {
    stopped = true;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    observer.disconnect();
    inputs.forEach(type => document.removeEventListener(type, stop, true));
  }
  function apply() {
    frame = 0;
    const scope = resolve();
    if (stopped || !scope || !waitFor(scope) || !scope.firstElementChild) return;
    scope.scrollTop = position.top;
    const editor = position.editor;
    if (editor && canFocus()) {
      const input = scope.querySelector(`[id^="block-input-"][id$="-${CSS.escape(editor.blockUid)}"]`);
      if (!input) return;
      const windowId = input.id.slice("block-input-".length, -(editor.blockUid.length + 1));
      if (focusRequested) {
        // Focusing Roam's new textarea may scroll it into view a frame later.
        // Let that focus settle, then put the scroller back at the saved offset.
        if (document.activeElement === input && Math.abs(scope.scrollTop - position.top) < 1) stop();
        return;
      }
      focusRequested = true;
      void Promise.resolve(window.roamAlphaAPI.ui.setBlockFocusAndSelection({
        location: {"block-uid": editor.blockUid, "window-id": windowId}, selection: editor.selection,
      })).then(schedule).catch(console.error);
    } else if (Math.abs(scope.scrollTop - position.top) < 1) stop();
  }
  function schedule() { if (!stopped && !frame) frame = requestAnimationFrame(apply); }
  observer.observe(observe, {childList: true, subtree: true});
  inputs.forEach(type => document.addEventListener(type, stop, true));
  schedule();
  return stop;
}

// `scroller` is the pane's padded scroll container; Roam renders into `leaf` inside it.
function mountView(id: string, root: HTMLElement, scroller: HTMLElement, leaf: HTMLDivElement,
  canFocus: () => boolean, navigate: (uid: string, how: LinkOpen) => void) {
  let view = "";
  let disposed = false;
  let editor: Editor | undefined;
  let cancelRestore = () => {};
  let composing = false;
  const pointers = new Set<number>();
  const saved = positions.get(id) || new Map<string, Position>();
  positions.set(id, saved);
  function capture() {
    if (leaf.contains(document.activeElement) && document.activeElement instanceof HTMLTextAreaElement) {
      editor = rememberEditor(document.activeElement) || editor;
    }
    if (!scroller.getClientRects().length && saved.has(view)) return saved.get(view);
    return {top: scroller.scrollTop, editor};
  }
  let rendered = "";
  const checkpoint = () => { if (view && rendered === view) saved.set(view, capture()); };
  const renderer = createEmbeddedPage(leaf, () => composing || !!pointers.size || leaf.contains(document.activeElement), () => {
    if (rendered === view) return;
    rendered = view;
    const previous = saved.get(view);
    if (previous) cancelRestore = restore(previous, () => scroller, leaf, canFocus, () => !!leaf.firstElementChild);
  }, controllers, () => composing || !!pointers.size, scroller);
  const stopRouter = attachPaneRouter(root, () => view, navigate);
  function blur(e: FocusEvent) {
    if (e.target instanceof HTMLTextAreaElement && leaf.contains(e.target)) {
      editor = rememberEditor(e.target) || editor;
    }
    queueMicrotask(() => renderer.retry());
  }
  function focus(e: FocusEvent) { if (e.target instanceof HTMLTextAreaElement) editor = rememberEditor(e.target); }
  const pointer = (e: PointerEvent) => pointers.add(e.pointerId);
  const release = (e: PointerEvent) => { pointers.delete(e.pointerId); renderer.retry(); };
  const compose = () => { composing = true; };
  const end = () => { composing = false; renderer.retry(); };
  const reset = () => { pointers.clear(); end(); };
  root.addEventListener("focusin", focus, true);
  root.addEventListener("focusout", blur, true);
  root.addEventListener("pointerdown", pointer, true);
  document.addEventListener("pointerup", release, true);
  document.addEventListener("pointercancel", release, true);
  root.addEventListener("compositionstart", compose, true);
  root.addEventListener("compositionend", end, true);
  window.addEventListener("blur", reset);
  return {
    show(tab?: Tab) {
      const uid = tab?.blockUid || tab?.uid || "";
      if (view === uid) return;
      checkpoint();
      cancelRestore();
      view = uid;
      rendered = "";
      editor = saved.get(view)?.editor;
      renderer.show(tab ? {uid, page: uid === (tab.pageUid || tab.uid)} : null);
    },
    checkpoint,
    dispose() {
      if (disposed) return renderer.dispose();
      disposed = true;
      if (mounted.get(id) === this) mounted.delete(id);
      checkpoint();
      cancelRestore();
      stopRouter();
      root.removeEventListener("focusin", focus, true);
      root.removeEventListener("focusout", blur, true);
      root.removeEventListener("pointerdown", pointer, true);
      document.removeEventListener("pointerup", release, true);
      document.removeEventListener("pointercancel", release, true);
      root.removeEventListener("compositionstart", compose, true);
      root.removeEventListener("compositionend", end, true);
      window.removeEventListener("blur", reset);
      return renderer.dispose();
    },
  };
}

export function attachView(...args: Parameters<typeof mountView>) {
  const view = mountView(...args);
  mounted.set(args[0], view);
  return view;
}

export function checkpointViews() {
  for (const view of mounted.values()) view.checkpoint();
}

export function releaseForPromotion(id: string, uid?: string) {
  const view = mounted.get(id);
  view?.checkpoint();
  return {position: positions.get(id)?.get(uid), released: view?.dispose()};
}

function nativeScroller(main: HTMLElement | null) {
  return main?.querySelector<HTMLElement>(".roam-body-main .rm-article-wrapper") || main?.querySelector<HTMLElement>(".roam-body-main");
}

export function nativeScrollTop() {
  return nativeScroller(document.querySelector<HTMLElement>(".roam-main"))?.scrollTop;
}

export function restoreNative(position: Position | undefined, tab: Tab | undefined, canFocus: () => boolean) {
  stopNativeRestore();
  const main = document.querySelector<HTMLElement>(".roam-main");
  if (!position || !main || !tab) return;
  const uid = tab.blockUid || tab.uid;
  stopNativeRestore = restore(position, () => nativeScroller(main), main, canFocus, scope => {
    const route = location.hash.split("/page/")[1]?.split("?")[0];
    if (route !== encodeURIComponent(uid)) return false;
    // The hash can settle before Roam replaces the old native article.
    return !!scope.querySelector(`[id^="block-input-"][id*="-${CSS.escape(uid)}-"], [id^="block-input-"][id$="-${CSS.escape(uid)}"]`);
  });
}

/** Restore the native pane's scroll on routes without a tab (Daily Notes, All Pages). */
export function restoreNativeScroll(top: number, expectedHash: string) {
  stopNativeRestore();
  const main = document.querySelector<HTMLElement>(".roam-main");
  if (!main || !expectedHash) return;
  stopNativeRestore = restore({top}, () => nativeScroller(main), main, () => false,
    () => location.hash === expectedHash);
}

export function forgetPositions(ids: string[]) {
  for (const id of positions.keys()) if (!ids.includes(id)) positions.delete(id);
}

export async function disposeSplitViews() {
  stopNativeRestore();
  for (const view of Array.from(mounted.values())) void view.dispose();
  await Promise.all([...controllers].map(c => c.dispose()));
  positions.clear();
}
