import { canSplitAtEdge, loadTabsFromSettings, splitTabAtEdge } from "../config";
import type { Tab } from "../type";
import type { SplitSide } from "./model";

// A reading margin must be wide enough to serve as a pointer target.
const MIN_MARGIN_PX = 32;
export let activeTabDrag: {paneId: string; tab: Tab; controller: AbortController} | undefined;

const stripDropHandlers = new WeakMap<Element, (event: DragEvent, target: Element) => void>();

export function registerStripDropHandler(strip: Element, handle: (event: DragEvent, target: Element) => void) {
  stripDropHandlers.set(strip, handle);
  return () => { stripDropHandlers.delete(strip); };
}

function paneEdge(pane: HTMLElement, target: Element, x: number, bounds: {left: number; right: number; bottom: number},
  index: number, count: number) {
  let {left, right, bottom} = bounds;
  const wrapper = pane.querySelector<HTMLElement>(".rm-article-wrapper");
  const scroller = wrapper || pane;
  // clientLeft includes a left-side scrollbar in RTL. Keep both gutters out of the hit area.
  const scroll = scroller.getBoundingClientRect();
  const scrollLeft = scroll.left + scroller.clientLeft;
  if (scroller.clientLeft) {
    left = Math.max(left, scrollLeft);
    if (x < scrollLeft) return;
  }
  if (scroller.offsetWidth > scroller.clientWidth + scroller.clientLeft) {
    right = Math.min(right, scrollLeft + scroller.clientWidth);
    if (x >= right) return;
  }
  if (scroller.offsetHeight > scroller.clientHeight + scroller.clientTop) {
    bottom = Math.min(bottom, scroll.top + scroller.clientTop + scroller.clientHeight);
  }
  if (right <= left) return;
  const column = wrapper?.querySelector(".roam-article")?.getBoundingClientRect();
  // Respect a newly selected full-width setting before widthSync reaches an embedded pane.
  const full = wrapper?.classList.contains("rm-spacing--full") || (index > 0 &&
    pane.closest(".roam-main")?.querySelector(":scope > .roam-body-main .rm-article-wrapper.rm-spacing--full"));
  // Up to 15% per edge keeps at least 70% inert even when a scrollbar narrows a 240px pane.
  const band = Math.min(64, (right - left) * 0.15);
  const sides: SplitSide[] = index === 0 ? ["right"] : ["left", "right"];
  for (const side of sides) {
    const margin = column?.width && !full ? (side === "left" ? column.left - left : right - column.right) : 0;
    let width = band;
    if (margin >= MIN_MARGIN_PX) {
      if (target.closest(".roam-article")) continue;
      width = Math.min(margin, right - left);
    } else if (count === 1) continue;
    const start = side === "left" ? left : right - width;
    // The event target determines the pane's outer edge. Only test the inner edge:
    // at fractional zoom Chromium can hit this pane just across its CSS border.
    if (side === "left" ? x < start + width : x >= start) return {side, left: start, width, bottom};
  }
}

function hoveredEdge(target: Element, x: number, y: number) {
  const surface = target.closest<HTMLElement>(".roam-body-main, .rt-pane, .rt-splitter");
  const main = surface?.closest<HTMLElement>(".roam-main");
  if (!main || !canSplitAtEdge()) return;
  const workspace = loadTabsFromSettings();
  const divider = surface.matches(".rt-splitter");
  const paneId = divider ? surface.dataset.afterPaneId : surface.dataset.paneId || workspace.nativePaneId;
  const index = workspace.panes.findIndex(p => p.id === paneId);
  if (index < 0) return;

  const area = main.getBoundingClientRect();
  const box = surface.getBoundingClientRect();
  const rail = document.querySelector("#right-sidebar")?.getBoundingClientRect();
  const sidebar = document.querySelector(".roam-sidebar-container")?.getBoundingClientRect();
  const visibleLeft = Math.max(0, area.left, sidebar?.right || 0);
  const visibleRight = Math.min(window.innerWidth, area.right, rail?.width ? rail.left : Infinity);
  if (x < visibleLeft || x >= visibleRight) return;
  const left = Math.max(box.left, visibleLeft);
  const right = Math.min(box.right, visibleRight);
  const bar = main.querySelector(".rm-topbar")?.getBoundingClientRect();
  const header = main.querySelector(".rt-pane-header-first")?.getBoundingClientRect();
  const top = Math.max(0, area.top, box.top, bar?.bottom || 0, header?.bottom || 0);
  const bottom = Math.min(window.innerHeight, area.bottom, box.bottom);
  if (left >= right || y < top || y >= bottom) return;

  const edge = divider ? {side: "right" as const, left, width: right - left, bottom}
    : paneEdge(surface, target, x, {left, right, bottom}, index, workspace.panes.length);
  if (!edge || y >= edge.bottom) return;
  const slot = index + (edge.side === "right" ? 1 : 0);
  const interior = slot < workspace.panes.length;
  // Both pane edges and the divider paint the same strip. The divider itself splits its left neighbor.
  const preview = interior && !divider ? main.querySelector(
    `.rt-splitter[data-after-pane-id="${CSS.escape(workspace.panes[slot - 1].id)}"]`)?.getBoundingClientRect() : edge;
  if (!preview) return;
  return {paneId, side: edge.side, main, interior,
    left: preview.left - area.left - main.clientLeft + main.scrollLeft,
    top: top - area.top - main.clientTop + main.scrollTop,
    width: preview.width, height: Math.min(bottom, preview.bottom) - top};
}

export function endTabDrag() {
  const drag = activeTabDrag;
  activeTabDrag = undefined;
  drag?.controller.abort();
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
    // Roam's file dropzone treats even an empty FileList as an import drop.
    // Route our drag at window capture, before Roam's handlers or editor defaults.
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === "dragenter") return;
    const target = event.target instanceof Element ? event.target : undefined;
    const strip = target?.closest(".roam-tabs-container");
    const handleStrip = strip && stripDropHandlers.get(strip);
    try {
      if (event.type === "dragleave" || handleStrip) {
        // Keep shielding if the pointer leaves the window and re-enters before dragend.
        if (handleStrip || !event.relatedTarget) hide();
        if (handleStrip && target) {
          if (event.type !== "dragleave" && event.dataTransfer) event.dataTransfer.dropEffect = "move";
          handleStrip(event, target);
        }
        return;
      }

      const zone = target && hoveredEdge(target, event.clientX, event.clientY);
      if (event.dataTransfer) event.dataTransfer.dropEffect = zone ? "move" : "none";
      if (!zone) { hide(); return; }
      if (event.type === "drop") { splitTabAtEdge(paneId, tab.uid, zone.paneId, zone.side); return; }

      if (!preview) {
        preview = document.createElement("div");
        preview.className = "rt-edge-drop";
        preview.setAttribute("aria-hidden", "true");
      }
      preview.toggleAttribute("data-seam", zone.interior);
      Object.assign(preview.style, {left: `${zone.left}px`, top: `${zone.top}px`,
        width: `${zone.width}px`, height: `${zone.height}px`});
      if (preview.parentElement !== zone.main) zone.main.append(preview);
    } finally {
      if (event.type === "drop") endTabDrag();
    }
  }
  const capture = {capture: true, signal};
  window.addEventListener("dragenter", track, capture);
  window.addEventListener("dragover", track, capture);
  window.addEventListener("drop", track, capture);
  window.addEventListener("dragleave", track, capture);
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
