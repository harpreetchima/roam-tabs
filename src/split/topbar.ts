import { isSplitResizing, onSplitResizeEnd } from "./resizeState";

// Split pane headers share Roam's topbar row, each over its own column, just as the
// single strip shares the bar when there is one pane. Roam's controls stay where they
// are: the first header starts after the left controls and the last header ends before
// the right icons. Themes and extensions add, hide and resize those controls (search
// opening, sidebar toggles), so the offsets are measured from the live bar and written
// as custom properties on the headers and dividers only, never on an ancestor whose
// change would restyle the pages inside the panes.

// The single strip's `margin: 0 4px` beside Roam's controls.
const CONTROL_GAP = 4;
// One 88px tab, 4px tablist padding, the 28px new-tab control and a 24px close button.
const MIN_HEADER_WIDTH = 144;
const HISTORY_WIDTH = 2 * 24;

type Geometry = { left: number; right: number; z: number; twoRow: boolean };

let main: HTMLElement | null = null;
let host: HTMLElement | null = null;
let topbar: HTMLElement | null = null;
let stale = true;
let resize: ResizeObserver | null = null;
let observed = new Set<Element>();
let mutations: MutationObserver | null = null;
let stopResizeEnd: (() => void) | undefined;
let frame = 0;
let current: Geometry = { left: 0, right: 0, z: 0, twoRow: false };

// Used track sizes, straight from the grid. Header boxes are narrower than their
// columns where they clear Roam's controls, so they cannot stand in for the columns.
function tracks(grid: HTMLElement) {
  return Array.from(getComputedStyle(grid).gridTemplateColumns.matchAll(/(\d*\.?\d+)px/g), m => Number(m[1]));
}

export function paneTracks(grid: HTMLElement, count: number) {
  const sizes = tracks(grid);
  if (sizes.length < 2 * count - 1) return [];
  return Array.from({ length: count }, (_, i) => sizes[2 * i]);
}

function contentBox(el: HTMLElement) {
  const box = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  const left = box.left + el.clientLeft;
  return {
    left: left + (parseFloat(style.paddingLeft) || 0),
    right: left + el.clientWidth - (parseFloat(style.paddingRight) || 0),
  };
}

// Headers paint over the bar's background; a theme may lift the bar into its own layer.
function stackLevel(grid: HTMLElement, bar: HTMLElement) {
  let level = 0;
  for (let el: HTMLElement | null = bar; el && el !== grid; el = el.parentElement) {
    const style = getComputedStyle(el);
    const z = parseInt(style.zIndex, 10);
    if (Number.isFinite(z) && (el.parentElement === grid || style.position !== "static")) level = z;
  }
  return Math.max(0, level);
}

function measureGeometry(grid: HTMLElement, bar: HTMLElement): Geometry {
  const area = contentBox(grid);
  const inner = contentBox(bar);
  let leftEdge = inner.left;
  let rightEdge = inner.right;
  // Roam's left controls sit before the flexible spacer, everything else after it.
  const spacer = bar.querySelector(":scope > .rm-topbar__left-spacer");
  const middle = (inner.left + inner.right) / 2;
  let beforeSpacer = !!spacer;
  const barRect = bar.getBoundingClientRect();
  for (const child of Array.from(bar.children)) {
    if (child === spacer) {
      beforeSpacer = false;
      continue;
    }
    if (child.classList.contains("roam-tabs")) continue;
    // Roam's agent-run zone spans the bar's middle; it only needs room once it holds a card.
    if (child.matches(".rm-agent-run-cards--topbar") && !child.querySelector(".rm-agent-run-card")) continue;
    const rect = child.getBoundingClientRect();
    if (!rect.width) continue;
    const position = getComputedStyle(child).position;
    if (position === "fixed") continue;
    if (position === "absolute" && (rect.bottom <= barRect.top || rect.top >= barRect.bottom)) continue;
    if (spacer ? beforeSpacer : rect.left + rect.width / 2 < middle) leftEdge = Math.max(leftEdge, rect.right);
    else rightEdge = Math.min(rightEdge, rect.left);
  }
  const left = Math.max(0, Math.ceil(leftEdge + CONTROL_GAP - area.left));
  const right = Math.max(0, Math.ceil(area.right - rightEdge + CONTROL_GAP));
  const sizes = tracks(grid);
  const typingInBar = bar.contains(document.activeElement) && document.activeElement?.matches("input, textarea");
  const twoRow = sizes.length < 3 ||
    (typingInBar && current.twoRow) ||
    sizes[0] - left < MIN_HEADER_WIDTH || sizes[sizes.length - 1] - right < MIN_HEADER_WIDTH + HISTORY_WIDTH;
  return { left, right, z: stackLevel(grid, bar), twoRow };
}

function observe(bar: HTMLElement | null) {
  topbar = bar;
  stale = false;
  // Only newly added controls start an observation (each reports its size once).
  const next = new Set<Element>(bar ? [bar, ...Array.from(bar.children)] : []);
  for (const el of observed) if (!next.has(el)) resize.unobserve(el);
  for (const el of next) if (!observed.has(el)) resize.observe(el);
  observed = next;
  // Shallow only: the bar or its wrapper being replaced, or controls added/removed.
  mutations.disconnect();
  mutations.observe(main, { childList: true });
  if (!bar) return;
  if (bar.parentElement && bar.parentElement !== main) mutations.observe(bar.parentElement, { childList: true });
  mutations.observe(bar, { childList: true });
}

// Writes the last measurement to the headers and dividers; cheap and layout-free, so
// it also runs after every Layout commit for headers React just created or reordered.
export function applyTopbar() {
  if (!host) return;
  const values: [string, string][] = [
    ["--rt-topbar-left", `${current.left}px`],
    ["--rt-topbar-right", `${current.right}px`],
    ["--rt-topbar-z", String(current.z)],
  ];
  for (const el of Array.from(host.querySelectorAll<HTMLElement>(":scope > .rt-pane-header, :scope > .rt-splitter"))) {
    for (const [name, value] of values) {
      if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
    }
  }
}

// `rebind` is false inside resize callbacks, where starting new observations would
// trip the ResizeObserver loop limit; a frame later picks the new controls up.
export function syncTopbar(rebind = true) {
  cancelAnimationFrame(frame);
  frame = 0;
  if (!main || !host) return;
  if (!main.classList.contains("rt-split")) {
    main.classList.remove("rt-split-two-row");
    return;
  }
  // Nothing in the bar moves during a divider drag; the drag end re-measures.
  if (isSplitResizing()) return;
  const bar = main.querySelector<HTMLElement>(":scope > .rm-topbar, :scope > * > .rm-topbar");
  if (stale || bar !== topbar) {
    if (rebind) observe(bar);
    else scheduleTopbarSync();
  }
  current = bar ? measureGeometry(main, bar) : { left: 0, right: 0, z: 0, twoRow: true };
  main.classList.toggle("rt-split-two-row", current.twoRow);
  applyTopbar();
}

export function scheduleTopbarSync() {
  if (main && !frame) frame = requestAnimationFrame(() => syncTopbar());
}

export function watchTopbar(grid: HTMLElement, root: HTMLElement) {
  unwatchTopbar();
  main = grid;
  host = root;
  // Resize callbacks run after layout and before paint: measuring there keeps a
  // growing search box from ever being drawn under a header.
  resize = new ResizeObserver(() => syncTopbar(false));
  mutations = new MutationObserver(() => {
    stale = true;
    scheduleTopbarSync();
  });
  stopResizeEnd = onSplitResizeEnd(() => syncTopbar());
}

export function unwatchTopbar() {
  cancelAnimationFrame(frame);
  frame = 0;
  resize?.disconnect();
  resize = null;
  observed = new Set();
  mutations?.disconnect();
  mutations = null;
  stopResizeEnd?.();
  stopResizeEnd = undefined;
  main?.classList.remove("rt-split-two-row");
  main = null;
  host = null;
  topbar = null;
  stale = true;
  current = { left: 0, right: 0, z: 0, twoRow: false };
}
