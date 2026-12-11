import { canSplitAtEdge, loadTabsFromSettings, splitTabAtEdge } from "../config";
import type { Tab } from "../type";
import type { SplitSide } from "./model";

// A side needs a usable pointer target beyond the article and scrollbar.
const MIN_MARGIN_PX = 32;
export let activeTabDrag: {paneId: string; tab: Tab; controller: AbortController} | undefined;

function hoveredMargin(target: Element, x: number, y: number) {
  const pane = target.closest<HTMLElement>(".roam-body-main, .rt-pane");
  const main = pane?.closest<HTMLElement>(".roam-main");
  if (!main || target.closest(".roam-article") || !canSplitAtEdge()) return;
  const wrapper = pane.querySelector<HTMLElement>(".rm-article-wrapper");
  const article = wrapper?.querySelector(".roam-article");
  if (!article || wrapper.classList.contains("rm-spacing--full")) return;
  // The native width setting can change a frame before widthSync updates embedded panes.
  if (pane.matches(".rt-pane") && main.querySelector(":scope > .roam-body-main .rm-article-wrapper")
    ?.classList.contains("rm-spacing--full")) return;

  // The article's border box already reflects wrapper padding AND a theme's narrower
  // max-width/auto margins. Its own padding belongs to the editor, even below the text.
  const column = article.getBoundingClientRect();
  if (!column.width) return;
  const side: SplitSide = x < column.left ? "left" : "right";
  if (side === "right" && x < column.right) return;
  const workspace = loadTabsFromSettings();
  const edge = workspace.panes[side === "left" ? 0 : workspace.panes.length - 1];
  if (edge.id !== (pane.dataset.paneId || workspace.nativePaneId)) return;

  const area = main.getBoundingClientRect();
  const body = pane.getBoundingClientRect();
  const scroll = wrapper.getBoundingClientRect();
  // clientLeft/clientWidth exclude the scrollbar, including a left-side gutter in RTL.
  let left = Math.max(area.left, body.left, 0);
  let right = Math.min(area.right, body.right, window.innerWidth);
  const scrollLeft = scroll.left + wrapper.clientLeft;
  if (wrapper.clientLeft) left = Math.max(left, scrollLeft);
  if (wrapper.offsetWidth > wrapper.clientWidth + wrapper.clientLeft) right = Math.min(right, scrollLeft + wrapper.clientWidth);
  const rail = document.querySelector(side === "left" ? ".roam-sidebar-container" : "#right-sidebar")?.getBoundingClientRect();
  if (side === "left") {
    right = Math.min(right, column.left);
    if (rail?.width) left = Math.max(left, rail.right);
  } else {
    left = Math.max(left, column.right);
    if (rail?.width) right = Math.min(right, rail.left);
  }
  const bar = main.querySelector(".rm-topbar")?.getBoundingClientRect();
  const header = main.querySelector(`.rt-pane-header-${side === "left" ? "first" : "last"}`)?.getBoundingClientRect();
  const top = Math.max(body.top, area.top, bar?.bottom || 0, header?.bottom || 0, 0);
  const bottom = Math.min(body.bottom, area.bottom, window.innerHeight);
  if (right - left < MIN_MARGIN_PX || x < left || x >= right || y < top || y >= bottom) return;
  return {side, main, left: left - area.left - main.clientLeft + main.scrollLeft,
    top: top - area.top - main.clientTop + main.scrollTop, width: right - left, height: bottom - top};
}

export function endTabDrag() {
  activeTabDrag?.controller.abort();
  activeTabDrag = undefined;
}

// Only TabStrip starts a session. The preview never becomes the native drop target.
export function startTabDrag(paneId: string, tab: Tab) {
  endTabDrag();
  const controller = new AbortController();
  activeTabDrag = {paneId, tab, controller};
  const {signal} = controller;
  let preview: HTMLDivElement | undefined;
  function hide() { preview?.remove(); }
  function track(event: DragEvent) {
    const target = event.target instanceof Element ? event.target : undefined;
    // Strip drops finish in React after this capture listener.
    if (target?.closest(".roam-tabs-container")) { hide(); return; }
    const zone = target && hoveredMargin(target, event.clientX, event.clientY);
    if (zone) {
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    }
    if (event.type === "drop") {
      endTabDrag();
      if (zone) splitTabAtEdge(paneId, tab.uid, zone.side);
    } else if (zone) {
      if (!preview) {
        preview = document.createElement("div");
        preview.className = "rt-edge-drop";
        preview.setAttribute("aria-hidden", "true");
      }
      preview.dataset.side = zone.side;
      Object.assign(preview.style, {left: `${zone.left}px`, top: `${zone.top}px`,
        width: `${zone.width}px`, height: `${zone.height}px`});
      if (preview.parentElement !== zone.main) zone.main.append(preview);
    } else hide();
  }
  const capture = {capture: true, signal};
  window.addEventListener("dragover", track, capture);
  window.addEventListener("drop", track, capture);
  window.addEventListener("dragleave", event => {
    hide();
    if (!event.relatedTarget && (event.target === document.documentElement || event.clientX < 0 ||
      event.clientX >= window.innerWidth || event.clientY < 0 || event.clientY >= window.innerHeight)) endTabDrag();
  }, capture);
  window.addEventListener("dragend", endTabDrag, capture);
  window.addEventListener("dragstart", endTabDrag, capture);
  window.addEventListener("keydown", event => { if (event.key === "Escape") endTabDrag(); }, capture);
  window.addEventListener("blur", endTabDrag, {signal});
  window.addEventListener("resize", hide, {signal});
  // Opening a sidebar can take away room for the next pane without resizing the window.
  const main = document.querySelector(".roam-main");
  const resize = new ResizeObserver(() => { if (!canSplitAtEdge()) hide(); });
  if (main) resize.observe(main);
  signal.addEventListener("abort", () => { hide(); resize.disconnect(); }, {once: true});
}
