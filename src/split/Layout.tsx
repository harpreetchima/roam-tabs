import React, { Fragment, useLayoutEffect, useRef } from "react";
import { Icon } from "@blueprintjs/core";
import ReactDOM from "react-dom/client";
import { TabStrip } from "../extension";
import { closePane, isAutoFocusNewTab, markPane, navigateEmbedded, paneHistory, paneHistoryTarget, paneIsFocused, setPaneWidths } from "../config";
import { linkElement, linkOpenFor } from "../links";
import { activeTab, type Pane, type Workspace } from "./model";
import { attachView, checkpointViews } from "./views";
import { closeTabContextMenu } from "../contextMenu";
import { isSplitResizing, setSplitResizing } from "./resizeState";
import { trackPaneWidth } from "./widthSync";
import { applyTopbar, paneTracks, scheduleTopbarSync, syncTopbar, unwatchTopbar, watchTopbar } from "./topbar";
import { trackMouseHistory } from "./mouseHistory";
import { endTabDrag } from "./edgeDrop";

const MIN_WIDTH = 240;
const GUTTER = 6;
const DRAG_THRESHOLD = 3;
const HEAVY_FRAME_MS = 24;
let host: HTMLDivElement | null = null;
let main: HTMLElement | null = null;
let shield: HTMLDivElement | null = null;
let root: ReactDOM.Root | null = null;
let observer: ResizeObserver | null = null;
let state: Workspace;
let visible = false;
let cancelActiveDrag: (() => void) | undefined;
let focusFrame = 0;
let stopMouseHistory = () => {};

export function splitVisible() { return visible; }

function bindShield(el: HTMLDivElement | null) {
  shield = el;
  if (el) el.hidden = !isSplitResizing();
}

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

// Roam's topbar search sits in .roam-main but in neither branch: opening or using it
// keeps the focused pane, which is where its selection opens.
function focusFromEvent(event: Event) {
  if (!visible || !(event.target instanceof Element)) return;
  if (event instanceof PointerEvent) {
    if (event.button === 1 && event.target.closest('[role="tab"][data-tab-uid]')) return;
    if (!isAutoFocusNewTab() && linkOpenFor(event) === "tab" && linkElement(event.target, event.button === 1)) return;
  }
  const fromFocus = event.type === "focusin";
  const pane = event.target.closest<HTMLElement>(".rt-pane, .rt-pane-header");
  if (pane && host?.contains(pane)) markPane(pane.dataset.paneId, fromFocus);
  else if (event.target.closest(".roam-body-main")) markPane(state.nativePaneId, fromFocus);
}

// Mouse Back/Forward follows the pane under the pointer: an embedded pane's body or
// header steps that pane, Roam's own page body keeps the browser's native history, and
// anywhere else (the topbar, the sidebars) follows the focused pane.
function mouseHistoryTarget(event: MouseEvent) {
  if (!visible) return;
  const el = event.target instanceof Element ? event.target : null;
  const pane = el?.closest<HTMLElement>(".rt-pane, .rt-pane-header");
  if (pane && host?.contains(pane)) return paneHistoryTarget(pane.dataset.paneId);
  if (el?.closest(".roam-body-main")) return;
  return paneHistoryTarget();
}

function columns(ratios: number[]) {
  // Closing a pane can leave weights totaling less than 1. Give the largest
  // track 1fr so the grid fills even when smaller panes hit their minimum.
  const largest = Math.max(...ratios);
  const tracks = ratios.map(weight => {
    const fr = largest > 0 ? weight / largest : 1;
    return `minmax(${MIN_WIDTH}px, ${fr}fr)`;
  });
  return tracks.join(` ${GUTTER}px `);
}

function EmbeddedPane({pane, column, visible}: {pane: Pane; column: number; visible: boolean}) {
  const ref = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const leaf = useRef<HTMLDivElement>(null);
  const view = useRef<ReturnType<typeof attachView>>();
  useLayoutEffect(() => trackPaneWidth(ref.current, scroller.current, leaf.current), []);
  useLayoutEffect(() => {
    const controller = attachView(pane.id, ref.current, scroller.current, leaf.current, () => paneIsFocused(pane.id),
      (uid, how) => navigateEmbedded(pane.id, uid, how));
    view.current = controller;
    return () => { view.current = undefined; void controller.dispose(); };
  }, [pane.id]);
  const tab = activeTab(pane);
  useLayoutEffect(() => { view.current?.show(visible ? tab : undefined); }, [visible, tab]);
  // Same wrapper > article structure as Roam's native pane, so its page width rules
  // (mirrored `rm-spacing--*` classes, see widthSync) apply to this pane's own width.
  return <section className="rt-pane" data-pane-id={pane.id} style={{gridColumn: column}} ref={ref}
    aria-label={tab?.title || "Panel"}>
    <div className="rm-article-wrapper rt-pane-scroll" ref={scroller}><div className="roam-article" ref={leaf} /></div>
  </section>;
}

type DragState = {
  pointer: number;
  x: number;
  el: HTMLDivElement;
  active: boolean;
  widths: number[];
  pendingDelta: number;
  appliedDelta: number;
  commitNow: number;
  lastFrameMs: number;
  skippedFrame: boolean;
};

function Splitter({panes, index}: {panes: Pane[]; index: number}) {
  const drag = useRef<DragState>();
  const frame = useRef(0);
  const ids = panes.map(p => p.id);
  const signature = JSON.stringify(ids);
  function endDrag(current: DragState, applyFinalLayout?: () => void) {
    cancelActiveDrag = undefined;
    current.el.style.transform = "";
    delete current.el.dataset.dragging;
    if (shield) shield.hidden = true;
    applyFinalLayout?.();
    if (current.active) setSplitResizing(false);
  }
  useLayoutEffect(() => () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    const current = drag.current;
    drag.current = undefined;
    if (current) {
      endDrag(current, () => {
        if (main && visible) main.style.gridTemplateColumns = columns(state.panes.map(p => p.fr));
      });
    }
  }, [signature]);
  function clampDelta(widths: number[], delta: number) {
    const min = Math.ceil(MIN_WIDTH - widths[index]);
    const max = Math.floor(widths[index + 1] - MIN_WIDTH);
    if (min > max) return 0;
    return Math.max(min, Math.min(max, Math.round(delta)));
  }
  function adjust(widths: number[], delta: number) {
    const next = widths.slice();
    const bounded = clampDelta(widths, delta);
    next[index] += bounded;
    next[index + 1] -= bounded;
    return next;
  }
  // Column widths, not header widths: the edge headers are inset from their columns
  // to clear Roam's topbar controls.
  function sizes() {
    return main ? paneTracks(main, panes.length) : [];
  }
  function activateDrag(current: DragState) {
    if (!main || !visible) return false;
    const widths = sizes();
    if (widths.length !== panes.length) return false;
    current.widths = widths;
    current.active = true;
    setSplitResizing(true);
    current.el.dataset.dragging = "true";
    if (shield) shield.hidden = false;
    return true;
  }
  function scheduleFrame() {
    if (frame.current) return;
    frame.current = requestAnimationFrame((now) => {
      frame.current = 0;
      const active = drag.current;
      if (!main || !active || !active.active) return;
      if (active.commitNow) {
        active.lastFrameMs = now - active.commitNow;
        active.commitNow = 0;
      }
      if (active.pendingDelta === active.appliedDelta) {
        active.skippedFrame = false;
        active.el.style.transform = "";
        return;
      }
      // If a grid reflow exceeds one frame, skip a single reflow so the GPU-translated
      // splitter stays glued to the cursor while the panes catch up on the next frame.
      if (!active.skippedFrame && active.lastFrameMs > HEAVY_FRAME_MS) {
        active.skippedFrame = true;
        scheduleFrame();
        return;
      }
      active.skippedFrame = false;
      active.appliedDelta = active.pendingDelta;
      active.commitNow = now;
      active.el.style.transform = "";
      // Use the measured widths as weights so the tracks still fill if a sidebar
      // or the viewport changes size while the pointer is held.
      main.style.gridTemplateColumns = columns(adjust(active.widths, active.appliedDelta));
      scheduleFrame();
    });
  }
  function finish(save: boolean) {
    const current = drag.current;
    drag.current = undefined;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    if (!current) return;
    const next = save && current.active && current.pendingDelta !== 0
      ? adjust(current.widths, current.pendingDelta)
      : undefined;
    endDrag(current, current.active ? () => {
      if (main && visible) {
        main.style.gridTemplateColumns = columns(next || state.panes.map(p => p.fr));
      }
    } : undefined);
    if (next) setPaneWidths(ids, next);
  }
  return <div className="rt-splitter" data-after-pane-id={panes[index].id}
    role="separator" aria-label={`Resize panels ${index + 1} and ${index + 2}`}
    aria-orientation="vertical" aria-valuenow={Math.round(100 * panes[index].fr / (panes[index].fr + panes[index + 1].fr))}
    tabIndex={0} style={{gridColumn: 2 * index + 2}}
    onPointerDown={e => {
      if (e.button !== 0 || !main || !visible || drag.current) return;
      e.preventDefault();
      const el = e.currentTarget;
      drag.current = {
        pointer: e.pointerId,
        x: e.clientX,
        el,
        active: false,
        widths: [],
        pendingDelta: 0,
        appliedDelta: 0,
        commitNow: 0,
        lastFrameMs: 0,
        skippedFrame: false,
      };
      cancelActiveDrag = () => finish(false);
      el.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e => {
      const current = drag.current;
      if (!current || current.pointer !== e.pointerId) return;
      const raw = e.clientX - current.x;
      if (!current.active) {
        if (Math.abs(raw) < DRAG_THRESHOLD) return;
        if (!activateDrag(current)) { finish(false); return; }
      }
      const bounded = clampDelta(current.widths, raw);
      if (bounded === current.pendingDelta) return;
      current.pendingDelta = bounded;
      const offset = bounded - current.appliedDelta;
      current.el.style.transform = offset ? `translate3d(${offset}px, 0, 0)` : "";
      scheduleFrame();
    }}
    onPointerUp={e => { if (drag.current?.pointer === e.pointerId) finish(true); }}
    onLostPointerCapture={() => { if (drag.current) finish(false); }}
    onPointerCancel={() => finish(false)}
    onDoubleClick={() => setPaneWidths(ids, panes.map(() => 1))}
    onKeyDown={e => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const widths = sizes();
      if (widths.length === panes.length) setPaneWidths(ids, adjust(widths, e.key === "ArrowLeft" ? -24 : 24));
    }} />;
}

function Layout({workspace, wide}: {workspace: Workspace; wide: boolean}) {
  const paneSignature = workspace.panes.map(p => p.id).join("|");
  // Synchronously re-check row mode when panes are added, closed, or reordered so
  // headers never flash in the wrong row for a frame.
  useLayoutEffect(() => {
    syncTopbar();
  }, [paneSignature]);
  // New or reordered edge headers take the current topbar insets before they paint;
  // the frame after re-checks them against the new column widths.
  useLayoutEffect(() => {
    applyTopbar();
    scheduleTopbarSync();
  });
  const last = workspace.panes.length - 1;
  return <>
    <div className="rt-resize-shield" ref={bindShield} />
    {workspace.panes.map((pane, i) => {
      const native = pane.id === workspace.nativePaneId;
      const col = 2 * i + 1;
      return <Fragment key={pane.id}>
        <header data-pane-id={pane.id} tabIndex={-1}
          className={["rt-pane-header roam-tabs", i === 0 && "rt-pane-header-first", i === last && "rt-pane-header-last"].filter(Boolean).join(" ")}
          data-focused={pane.id === workspace.focusedPaneId} style={{gridColumn: col}} aria-label={`Panel ${i + 1}`}>
          {!native && <div className="rt-history">
            <button type="button" className="rm-topbar__arrow-button bp3-button bp3-minimal bp3-icon-arrow-left pointer bp3-small"
              aria-label="Back in panel" disabled={pane.historyIndex <= 0} onClick={() => paneHistory(pane.id, -1)} />
            <button type="button" className="rm-topbar__arrow-button bp3-button bp3-minimal bp3-icon-arrow-right pointer bp3-small"
              aria-label="Forward in panel" disabled={pane.historyIndex + 1 >= pane.history.length} onClick={() => paneHistory(pane.id, 1)} />
          </div>}
          <TabStrip tabs={pane.tabs} currentTab={activeTab(pane)} paneId={pane.id} />
          <button type="button" className="rt-pane-close roam-tabs-icon-button" aria-label={`Close panel ${i + 1}`} title="Close panel" onClick={() => closePane(pane.id)}><Icon icon="small-cross" /></button>
        </header>
        {!native && <EmbeddedPane pane={pane} column={col} visible={wide} />}
        {i < last && <Splitter panes={workspace.panes} index={i} />}
      </Fragment>;
    })}
  </>;
}

/** Whether `count` columns fit side by side; also answers before a first split. */
export function panesFit(count: number) {
  const area = main || document.querySelector<HTMLElement>(".roam-main");
  const minimum = count * MIN_WIDTH + (count - 1) * GUTTER;
  return !!area && window.innerWidth >= 640 && area.clientWidth >= minimum;
}

function isWide() {
  return !!main && !!state && panesFit(state.panes.length);
}

function syncWidth() {
  if (!root || !main || !state) return;
  if (isWide() !== visible) paint();
}

function paint() {
  if (!root || !main) return;
  const wasVisible = visible;
  const wide = isWide();
  if (wide !== visible) {
    endTabDrag();
    closeTabContextMenu();
  }
  if (!wide) cancelActiveDrag?.();
  if (visible && !wide) checkpointViews();
  visible = wide;
  main.classList.toggle("rt-split", wide);
  if (wide) {
    if (!isSplitResizing()) main.style.gridTemplateColumns = columns(state.panes.map(p => p.fr));
  } else {
    main.style.gridTemplateColumns = "";
    if (state.focusedPaneId !== state.nativePaneId) markPane(state.nativePaneId);
  }
  // Place the headers beside Roam's topbar controls before the split's first frame.
  if (wide !== wasVisible) syncTopbar();
  root.render(<Layout workspace={state} wide={wide} />);
}

export function disposeSplit() {
  endTabDrag();
  cancelActiveDrag?.();
  if (visible) checkpointViews();
  visible = false;
  setSplitResizing(false);
  cancelAnimationFrame(focusFrame);
  focusFrame = 0;
  observer?.disconnect(); observer = null;
  stopMouseHistory();
  stopMouseHistory = () => {};
  unwatchTopbar();
  window.removeEventListener("resize", syncWidth);
  main?.removeEventListener("pointerdown", focusFromEvent, true);
  main?.removeEventListener("focusin", focusFromEvent, true);
  main?.classList.remove("rt-split");
  if (main) main.style.gridTemplateColumns = "";
  if (host) closeTabContextMenu();
  root?.unmount(); root = null;
  host?.remove(); host = null;
  shield = null;
  main = null;
}

export function renderSplit(next: Workspace) {
  const parent = document.querySelector<HTMLElement>(".roam-main");
  if (next.panes.length < 2 || !parent) {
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
    watchTopbar(main, host);
    observer = new ResizeObserver(syncWidth);
    observer.observe(main);
    window.addEventListener("resize", syncWidth);
    main.addEventListener("pointerdown", focusFromEvent, true);
    main.addEventListener("focusin", focusFromEvent, true);
    stopMouseHistory = trackMouseHistory(mouseHistoryTarget, paneHistory);
  }
  state = next;
  paint();
}
