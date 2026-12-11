import { isSplitResizing, onSplitResizeEnd } from "./resizeState";

// Roam applies the topbar page width (small / medium / large / full) as an
// `rm-spacing--<size>` class on the native `.rm-article-wrapper` scroller, which pads
// itself to `calc((100% - <measure>) / 2)`; `.roam-article` adds its own inset inside.
// Embedded panes mirror that structure and the classes, so unscoped Roam and theme rules
// resolve against each pane's own width. Rules scoped to `.roam-body-main` cannot match a
// pane, so the native geometry is also measured and re-expressed as the same
// width-relative formula: every pane gets the native reading column centered in itself,
// never the native pane's pixel padding.

type Styles = Record<string, string>;
type Plan = {classes: string[]; pane: Styles; wrapper: Styles; article: Styles};
type Surface = {pane: HTMLElement; wrapper: HTMLElement; article: HTMLElement; applied: Plan};
type Native = {main?: HTMLElement; app?: HTMLElement; body?: HTMLElement; wrapper?: HTMLElement; article?: HTMLElement};

const SPACING = "rm-spacing--";
const WIDTH_SIZES = new Set(["small", "medium", "large", "full"]);
const MEASURED = new Set(["small", "medium", "large"]);
const IGNORED_CLASSES = /^(rt-split(?:-two-row)?|bp3-overlay-open)$/;
const SCROLLING = new Set(["auto", "scroll", "overlay"]);
const ATTRIBUTES = ["class", "style"];
const EMPTY: Plan = {classes: [], pane: {}, wrapper: {}, article: {}};
const surfaces = new Set<Surface>();
// Widest native reading column seen per configuration. Once the native pane is narrower
// than its configured measure the centering padding clamps to zero and hides it, so a
// wider embedded pane keeps using the last unclamped value. Reset on any config change.
const columns = new Map<string, number>();
let plan: Plan | undefined;
let native: Native = {};
let mutations: MutationObserver | null = null;
let resizes: ResizeObserver | null = null;
let stopResizeEnd = () => {};
let frame = 0;
let deferred = false;

const px = (value: string) => parseFloat(value) || 0;
const round = (value: number) => Math.round(value * 100) / 100;

function touchesStylesheet(record: MutationRecord) {
  const target = record.target instanceof Element ? record.target : record.target.parentElement;
  if (target?.closest("style, link")) return true;
  return [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)]
    .some(node => node instanceof Element && !!node.closest("style, link"));
}

function isIgnoredClassMutation(record: MutationRecord) {
  if (record.type !== "attributes" || record.attributeName !== "class" || !(record.target instanceof Element)) return false;
  const before = new Set((record.oldValue || "").trim().split(/\s+/).filter(Boolean));
  const after = new Set((record.target.getAttribute("class") || "").trim().split(/\s+/).filter(Boolean));
  const changed: string[] = [];
  for (const name of before) if (!after.has(name)) changed.push(name);
  for (const name of after) if (!before.has(name)) changed.push(name);
  return changed.length > 0 && changed.every(name => IGNORED_CLASSES.test(name));
}

function onMutations(records: MutationRecord[]) {
  let relevant = false;
  for (const record of records) {
    const head = document.head.contains(record.target);
    if (head && !touchesStylesheet(record)) continue; // e.g. the <title> on navigation
    if (!head && isIgnoredClassMutation(record)) continue; // our own split toggles / Blueprint overlays
    relevant = true;
    // A stylesheet, theme, width setting or sidebar change can redefine the measure.
    if (head || (record.type === "attributes" && record.target !== native.article)) columns.clear();
  }
  if (relevant) schedule();
}

function onTransition(event: TransitionEvent) {
  if (event.target === native.wrapper || event.target === native.article) schedule();
}

// A theme may animate the padding; computed values mid-transition are not the setting.
function settling(el: Element) {
  return !!el.getAnimations?.().some(animation => "transitionProperty" in animation);
}

function bind(): Native {
  const main = document.querySelector<HTMLElement>(".roam-main") || undefined;
  const body = main?.querySelector<HTMLElement>(":scope > .roam-body-main") || undefined;
  const wrapper = body?.querySelector<HTMLElement>(".rm-article-wrapper") || undefined;
  const article = wrapper?.querySelector<HTMLElement>(":scope > .roam-article")
    || wrapper?.querySelector<HTMLElement>(".roam-article") || undefined;
  const app = document.querySelector<HTMLElement>(".roam-app") || undefined;
  const next: Native = {main, app, body, wrapper, article};
  if (next.main === native.main && next.app === native.app && next.body === native.body
    && next.wrapper === native.wrapper && next.article === native.article) return native;
  native.wrapper?.removeEventListener("transitionend", onTransition);
  native.wrapper?.removeEventListener("transitioncancel", onTransition);
  native = next;
  if (!mutations || !resizes) return native;
  // Shallow observers only: Roam's editor churn inside the article never reaches them.
  mutations.disconnect();
  mutations.observe(document.head, {childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ["href", "media", "disabled"]});
  mutations.observe(document.documentElement, {attributes: true, attributeFilter: ATTRIBUTES, attributeOldValue: true});
  mutations.observe(document.body, {attributes: true, attributeFilter: ATTRIBUTES, attributeOldValue: true});
  // Not `.roam-main`'s style: the splitter rewrites its grid columns every drag frame.
  if (main) mutations.observe(main, {childList: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true});
  if (app) mutations.observe(app, {attributes: true, attributeFilter: ATTRIBUTES, attributeOldValue: true});
  if (body) mutations.observe(body, {childList: true, attributes: true, attributeFilter: ATTRIBUTES, attributeOldValue: true});
  if (wrapper) mutations.observe(wrapper, {childList: true, attributes: true, attributeFilter: ATTRIBUTES, attributeOldValue: true});
  if (article) mutations.observe(article, {attributes: true, attributeFilter: ATTRIBUTES, attributeOldValue: true});
  resizes.disconnect();
  if (body) resizes.observe(body);
  wrapper?.addEventListener("transitionend", onTransition);
  wrapper?.addEventListener("transitioncancel", onTransition);
  return native;
}

function measure({body, wrapper, article}: Native): Plan | undefined {
  const parent = wrapper?.parentElement;
  // Hidden, missing (e.g. graph overview) or animating: keep the last good plan.
  if (!body || !wrapper || !parent || !wrapper.offsetWidth || settling(wrapper) || (article && settling(article))) return;
  const bodyStyle = getComputedStyle(body);
  const parentStyle = parent === body ? bodyStyle : getComputedStyle(parent);
  const wrapperStyle = getComputedStyle(wrapper);
  // Every spacing class, not only the page width: Roam also marks an open sidebar
  // (`rm-spacing--left-sidebar-open`), which collapses each block's 116px trailing
  // separator. Without it an embedded pane wraps text that much earlier than the native one.
  const classes = Array.from(wrapper.classList).filter(name => name.startsWith(SPACING)).sort();
  const sizes = classes.map(name => name.slice(SPACING.length)).filter(size => WIDTH_SIZES.has(size));
  // `100%` in the wrapper's padding is its containing block: the parent's content box.
  const basis = parent.clientWidth - px(parentStyle.paddingLeft) - px(parentStyle.paddingRight);
  const left = px(wrapperStyle.paddingLeft);
  const right = px(wrapperStyle.paddingRight);
  const symmetric = Math.abs(left - right) <= 1;
  const centered = !sizes.includes("full") && (sizes.some(size => MEASURED.has(size)) || (symmetric && left >= 48));
  const wrapperPlan: Styles = {"padding-top": wrapperStyle.paddingTop, "padding-bottom": wrapperStyle.paddingBottom};
  if (centered) {
    const key = sizes.join(" ");
    if (symmetric && left >= 0.5 && basis > left + right) {
      columns.set(key, Math.max(columns.get(key) || 0, round(basis - left - right)));
    }
    // Same column as the native pane, centered in each pane, shrinking to the pane's
    // own width when narrower. Unknown column (native clamped since the last config
    // change): leave the mirrored class to Roam's own rule.
    const column = columns.get(key);
    if (column) wrapperPlan["padding-left"] = wrapperPlan["padding-right"] = `max(0px, (100% - ${column}px) / 2)`;
  } else {
    // Full width: fixed edge insets, identical in every pane.
    wrapperPlan["padding-left"] = wrapperStyle.paddingLeft;
    wrapperPlan["padding-right"] = wrapperStyle.paddingRight;
  }
  // Scrollbar presence changes the content width, so match it too.
  if (SCROLLING.has(wrapperStyle.overflowY)) wrapperPlan["overflow-y"] = wrapperStyle.overflowY;
  for (const prop of ["scrollbar-width", "scrollbar-gutter"]) {
    const value = wrapperStyle.getPropertyValue(prop);
    if (value) wrapperPlan[prop] = value;
  }
  let articlePlan = plan?.article || {};
  if (article) {
    const style = getComputedStyle(article);
    articlePlan = {"padding-top": style.paddingTop, "padding-right": style.paddingRight,
      "padding-bottom": style.paddingBottom, "padding-left": style.paddingLeft};
    // A theme may cap the column on the article instead; computed max-width keeps its
    // unit (px or %), so it resolves per pane like the original rule.
    if (style.maxWidth !== "none") {
      // Equal margins mean a centered column; otherwise keep the pinned side's margin.
      const skew = px(style.marginLeft) - px(style.marginRight);
      articlePlan["max-width"] = style.maxWidth;
      articlePlan["margin-left"] = skew >= -1 ? "auto" : style.marginLeft;
      articlePlan["margin-right"] = skew <= 1 ? "auto" : style.marginRight;
    }
  }
  return {
    classes,
    pane: {"padding-top": bodyStyle.paddingTop, "padding-right": bodyStyle.paddingRight,
      "padding-bottom": bodyStyle.paddingBottom, "padding-left": bodyStyle.paddingLeft},
    wrapper: wrapperPlan,
    article: articlePlan,
  };
}

function write(el: HTMLElement, next: Styles, previous: Styles) {
  for (const prop of Object.keys(previous)) if (!(prop in next)) el.style.removeProperty(prop);
  for (const [prop, value] of Object.entries(next)) {
    if (previous[prop] !== value) el.style.setProperty(prop, value, "important");
  }
}

function apply(surface: Surface) {
  const next = plan || EMPTY;
  const previous = surface.applied;
  if (next === previous) return;
  for (const name of previous.classes) if (!next.classes.includes(name)) surface.wrapper.classList.remove(name);
  for (const name of next.classes) surface.wrapper.classList.add(name);
  write(surface.pane, next.pane, previous.pane);
  write(surface.wrapper, next.wrapper, previous.wrapper);
  write(surface.article, next.article, previous.article);
  surface.applied = next;
}

function sync() {
  cancelAnimationFrame(frame);
  frame = 0;
  if (!surfaces.size) return;
  // Embedded padding is a formula of each pane's own width, so a live splitter drag
  // needs no JS; re-measuring then would only add style reads to every drag frame.
  if (isSplitResizing()) { deferred = true; return; }
  const next = measure(bind());
  if (!next || (plan && JSON.stringify(next) === JSON.stringify(plan))) return;
  plan = next;
  surfaces.forEach(apply);
}

function schedule() {
  if (isSplitResizing()) { deferred = true; return; }
  if (!frame && surfaces.size) frame = requestAnimationFrame(sync);
}

function start() {
  mutations = new MutationObserver(onMutations);
  resizes = new ResizeObserver(() => schedule());
  stopResizeEnd = onSplitResizeEnd(() => {
    if (!deferred) return;
    deferred = false;
    schedule();
  });
}

function stop() {
  cancelAnimationFrame(frame);
  frame = 0;
  deferred = false;
  mutations?.disconnect();
  mutations = null;
  resizes?.disconnect();
  resizes = null;
  stopResizeEnd();
  stopResizeEnd = () => {};
  native.wrapper?.removeEventListener("transitionend", onTransition);
  native.wrapper?.removeEventListener("transitioncancel", onTransition);
  native = {};
  plan = undefined;
  columns.clear();
}

/** Keep an embedded pane's reading column in step with the native pane's page width. */
export function trackPaneWidth(pane: HTMLElement, wrapper: HTMLElement, article: HTMLElement) {
  const surface: Surface = {pane, wrapper, article, applied: EMPTY};
  surfaces.add(surface);
  if (!mutations) start();
  // The first pane measures inside React's layout phase so it never paints unstyled;
  // later panes reuse the current plan.
  if (!plan) sync();
  apply(surface);
  return () => {
    surfaces.delete(surface);
    if (!surfaces.size) stop();
  };
}
