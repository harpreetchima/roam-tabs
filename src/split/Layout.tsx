import React, { Fragment, useLayoutEffect, useRef } from "react";
import ReactDOM from "react-dom/client";
import { TabStrip } from "../extension";
import { closePane, markPane, navigateEmbedded, paneHistory, paneIsFocused, setPaneWidths } from "../config";
import { activeTab, type Pane, type Workspace } from "./model";
import { attachView, checkpointViews } from "./views";
import { closeTabContextMenu } from "../contextMenu";

const MIN_WIDTH = 240;
const GUTTER = 6;
let host: HTMLDivElement | null = null;
let main: HTMLElement | null = null;
let root: ReactDOM.Root | null = null;
let observer: ResizeObserver | null = null;
let state: Workspace;
let visible = false;
let focusFrame = 0;

export function splitVisible() { return visible; }

export function focusPaneElement(id: string) {
  cancelAnimationFrame(focusFrame);
  const deadline = performance.now() + 750;
  function focusReadyStrip() {
    focusFrame = 0;
    if (!paneIsFocused(id)) return;
    const selector = `[role="tablist"][data-pane-id="${CSS.escape(id)}"]`;
    const strip = visible ? host?.querySelector(selector) : document.querySelector(`.rm-topbar > .roam-tabs ${selector}`);
    const target = strip?.querySelector<HTMLElement>('[role="tab"][tabindex="0"]') || strip?.closest<HTMLElement>(".rt-pane-header");
    if (target) target.focus({preventScroll: true});
    // Independent React roots can commit on different frames during promotion.
    else if (performance.now() < deadline) focusFrame = requestAnimationFrame(focusReadyStrip);
  }
  focusFrame = requestAnimationFrame(focusReadyStrip);
}

function focusFromEvent(event: Event) {
  if (!visible || !(event.target instanceof Element)) return;
  const pane = event.target.closest<HTMLElement>(".rt-pane, .rt-pane-header");
  if (pane && host?.contains(pane)) markPane(pane.dataset.paneId);
  else if (event.target.closest(".roam-body-main")) markPane(state.nativePaneId);
}

function columns(ratios: number[]) {
  const total = ratios.reduce((sum, fr) => sum + fr, 0);
  return ratios.map(fr => `minmax(${MIN_WIDTH}px, ${100 * fr / total}fr)`).join(` ${GUTTER}px `);
}

function EmbeddedPane({pane, column, visible}: {pane: Pane; column: number; visible: boolean}) {
  const ref = useRef<HTMLDivElement>(null);
  const leaf = useRef<HTMLDivElement>(null);
  const view = useRef<ReturnType<typeof attachView>>();
  useLayoutEffect(() => {
    const controller = attachView(pane.id, ref.current, leaf.current, () => paneIsFocused(pane.id),
      (uid, newTab) => navigateEmbedded(pane.id, uid, newTab));
    view.current = controller;
    return () => { view.current = undefined; void controller.dispose(); };
  }, [pane.id]);
  const tab = activeTab(pane);
  useLayoutEffect(() => { view.current?.show(visible ? tab : undefined); }, [visible, tab]);
  return <section className="rt-pane" data-pane-id={pane.id} style={{gridColumn: column}} ref={ref}
    aria-label={tab?.title || "Pane"}><div className="roam-article" ref={leaf} /></section>;
}

function Splitter({panes, index}: {panes: Pane[]; index: number}) {
  const drag = useRef<{pointer: number; x: number; widths: number[]; delta: number; el: HTMLDivElement}>();
  const ids = panes.map(p => p.id);
  const signature = JSON.stringify(ids);
  function clearDragVisual(current?: {el: HTMLDivElement}) {
    if (current) {
      current.el.style.transform = "";
      delete current.el.dataset.dragging;
    }
    main?.classList.remove("rt-resizing");
  }
  useLayoutEffect(() => () => {
    clearDragVisual(drag.current);
    drag.current = undefined;
  }, [signature]);
  function clampDelta(widths: number[], delta: number) {
    return Math.max(MIN_WIDTH - widths[index], Math.min(widths[index + 1] - MIN_WIDTH, delta));
  }
  function adjust(widths: number[], delta: number) {
    const next = widths.slice();
    const bounded = clampDelta(widths, delta);
    next[index] += bounded;
    next[index + 1] -= bounded;
    return next;
  }
  function sizes() {
    return Array.from(host.querySelectorAll(".rt-pane-header"), h => h.getBoundingClientRect().width);
  }
  function finish(save: boolean) {
    const current = drag.current;
    drag.current = undefined;
    clearDragVisual(current);
    if (save && current && current.delta !== 0) {
      const next = adjust(current.widths, current.delta);
      if (main && visible) main.style.setProperty("--rt-cols", columns(next));
      setPaneWidths(ids, next);
    }
  }
  return <div className="rt-splitter" role="separator" aria-label={`Resize panes ${index + 1} and ${index + 2}`}
    aria-orientation="vertical" aria-valuenow={Math.round(100 * panes[index].fr / (panes[index].fr + panes[index + 1].fr))}
    tabIndex={0} style={{gridColumn: 2 * index + 2}}
    onPointerDown={e => {
      if (e.button !== 0) return;
      e.preventDefault();
      const widths = sizes();
      const el = e.currentTarget;
      drag.current = {pointer: e.pointerId, x: e.clientX, widths, delta: 0, el};
      el.dataset.dragging = "true";
      main?.classList.add("rt-resizing");
      el.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      const current = drag.current;
      if (!current || current.pointer !== e.pointerId) return;
      const bounded = clampDelta(current.widths, e.clientX - current.x);
      current.delta = bounded;
      // GPU-composited preview avoids per-pixel reflow of heavy Roam DOM trees.
      current.el.style.transform = `translate3d(${bounded}px, 0, 0)`;
    }}
    onPointerUp={e => { if (drag.current?.pointer === e.pointerId) finish(true); }}
    onLostPointerCapture={() => { if (drag.current) finish(false); }}
    onPointerCancel={() => finish(false)}
    onDoubleClick={() => setPaneWidths(ids, panes.map(() => 1))}
    onKeyDown={e => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault(); setPaneWidths(ids, adjust(sizes(), e.key === "ArrowLeft" ? -24 : 24));
    }} />;
}

function Layout({workspace, wide}: {workspace: Workspace; wide: boolean}) {
  return <>{workspace.panes.map((pane, i) => {
    const native = pane.id === workspace.nativePaneId;
    const col = 2 * i + 1;
    return <Fragment key={pane.id}>
      <header data-pane-id={pane.id} className="rt-pane-header roam-tabs" tabIndex={-1}
        data-focused={pane.id === workspace.focusedPaneId} style={{gridColumn: col}} aria-label={`Pane ${i + 1}`}>
        {!native && <div className="rt-history">
          <button aria-label="Back in pane" disabled={pane.historyIndex <= 0} onClick={() => paneHistory(pane.id, -1)}>‹</button>
          <button aria-label="Forward in pane" disabled={pane.historyIndex + 1 >= pane.history.length} onClick={() => paneHistory(pane.id, 1)}>›</button>
        </div>}
        <TabStrip tabs={pane.tabs} currentTab={activeTab(pane)} paneId={pane.id} />
        <button aria-label={`Close pane ${i + 1}`} title="Close pane" onClick={() => closePane(pane.id)}>×</button>
      </header>
      {!native && <EmbeddedPane pane={pane} column={col} visible={wide} />}
      {i < workspace.panes.length - 1 && <Splitter panes={workspace.panes} index={i} />}
    </Fragment>;
  })}</>;
}

function isWide() {
  if (!main || !state) return false;
  const minimum = state.panes.length * MIN_WIDTH + (state.panes.length - 1) * GUTTER;
  return window.innerWidth >= 640 && main.clientWidth >= minimum;
}

function syncWidth() {
  if (!root || !main || !state) return;
  if (isWide() !== visible) paint();
}

function paint() {
  if (!root || !main) return;
  const wide = isWide();
  if (wide !== visible) closeTabContextMenu("horizontal");
  if (visible && !wide) checkpointViews();
  visible = wide;
  main.classList.toggle("rt-split", wide);
  if (wide) {
    main.style.setProperty("--rt-cols", columns(state.panes.map(p => p.fr)));
    main.style.setProperty("--rt-native-col", String(2 * state.panes.findIndex(p => p.id === state.nativePaneId) + 1));
  } else {
    main.style.removeProperty("--rt-cols");
    main.style.removeProperty("--rt-native-col");
    if (state.focusedPaneId !== state.nativePaneId) markPane(state.nativePaneId);
  }
  root.render(<Layout workspace={state} wide={wide} />);
}

export function disposeSplit() {
  if (visible) checkpointViews();
  visible = false;
  cancelAnimationFrame(focusFrame);
  focusFrame = 0;
  observer?.disconnect(); observer = null;
  window.removeEventListener("resize", syncWidth);
  main?.removeEventListener("pointerdown", focusFromEvent, true);
  main?.removeEventListener("focusin", focusFromEvent, true);
  main?.classList.remove("rt-split", "rt-resizing");
  main?.style.removeProperty("--rt-cols");
  main?.style.removeProperty("--rt-native-col");
  if (host) closeTabContextMenu("horizontal");
  root?.unmount(); root = null;
  host?.remove(); host = null;
  main = null;
}

export function renderSplit(mode: string, next: Workspace) {
  const parent = document.querySelector<HTMLElement>(".roam-main");
  if (mode !== "horizontal" || next.panes.length < 2 || !parent) {
    if (host) disposeSplit();
    return;
  }
  if (main !== parent || !host?.isConnected) {
    disposeSplit();
    main = parent;
    host = document.createElement("div");
    host.className = "rt-split-root";
    main.append(host);
    root = ReactDOM.createRoot(host);
    observer = new ResizeObserver(syncWidth);
    observer.observe(main);
    window.addEventListener("resize", syncWidth);
    main.addEventListener("pointerdown", focusFromEvent, true);
    main.addEventListener("focusin", focusFromEvent, true);
  }
  state = next;
  paint();
}
