import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import "./style.less";
import { Icon, MenuItem, Menu, MenuDivider } from "@blueprintjs/core";
import { copyToClipboard } from "./helper";
import {
  removeTab,
  removeOtherTabs,
  removeTabsToTheRightOf,
  hasTabsToTheRightOf,
  toggleTabPin,
  focusTab,
  moveTab,
  transferTab,
  splitRight,
  newTabInPane,
} from "./config";
import type { Tab } from "./type";
import { TabIcon, type TabIconResolver } from "./TabIcon";
import { closeTabContextMenu, showTabContextMenu } from "./contextMenu";
import { insertionCaret, resolveTabInsert, resolveTabMove, type Placement } from "./tabOrder";
import { isSplitResizing, onSplitResizeEnd } from "./split/resizeState";
import { activeTabDrag, endTabDrag, registerStripDropHandler, startTabDrag } from "./split/edgeDrop";
import { closeTab, openTab } from "./tabMotion";

let root: ReactDOM.Root | null = null;
let el: HTMLElement | null = null;
let themeObserver: MutationObserver | null = null;
let themeQuery: MediaQueryList | null = null;
let themeFrame = 0;

// The strip borrows Roam's own surfaces so its track reads as part of the topbar and
// the active tab takes the page's color. Themes (RoamStudio included) resolve these through
// light-dark() and theme-specific rules, so the used colors are read back from the DOM.
// CSS fallbacks in style.less apply whenever a value cannot be read.
function surfaceColor(element: Element | null): string | undefined {
  for (let current = element; current; current = current.parentElement) {
    const color = getComputedStyle(current).backgroundColor;
    const alpha = Number(color.match(/(?:^rgba\(.*,|\/)\s*([\d.]+)\)$/)?.[1] ?? 1);
    if (color === "transparent" || alpha === 0) continue;
    if (alpha < 1) {
      // Reuse the composite color so a translucent canvas cannot show the track through the active tab.
      const backing = surfaceColor(current.parentElement) ?? "Canvas";
      return `color-mix(in srgb, rgb(from ${color} r g b / 1) ${alpha * 100}%, ${backing})`;
    }
    return color;
  }
}

// Roam paints topbar icons in an icon color of its own (Blueprint's icon gray, or a
// theme's icon-button rule such as Quattro's and Things'), not in the bar's text color.
// Read it from an idle native control, preferring the ::before carriers Back/Forward,
// More and Help use, so the strip's icon buttons follow any theme and icon set.
function topbarIconColor(topbar: Element | null): string | undefined {
  if (!topbar) return;
  const idle = ".bp3-button.bp3-minimal:not(:disabled, .bp3-disabled, .bp3-active, [class*='bp3-intent-'], :hover)";
  const native = (el: Element) => !el.closest(".roam-tabs");
  const carrier = Array.from(topbar.querySelectorAll(`${idle}[class*='bp3-icon-']`)).find(native);
  if (carrier) return getComputedStyle(carrier, "::before").color || undefined;
  const icon = Array.from(topbar.querySelectorAll(`${idle} > .bp3-icon`)).find(native);
  return icon ? getComputedStyle(icon).color || undefined : undefined;
}

let arrowHost: HTMLElement | null = null;

function clearBackMask() {
  arrowHost?.removeAttribute("data-rt-mirror-back");
  arrowHost?.style.removeProperty("--roam-tabs-back-mask");
  arrowHost = null;
}

// Studio 2.8.2 supplies only the Forward mask. Use that actual theme asset
// for both Back buttons until a theme provides its own left-arrow mapping.
function syncBackMask(topbar: Element | null) {
  const main = topbar?.closest<HTMLElement>(".roam-main");
  if (main !== arrowHost) clearBackMask();
  const controls = topbar?.querySelector(".rm-electron-nav-forward-btn")?.parentElement ?? main?.querySelector(".rt-history");
  const forward = controls?.querySelector(".rm-topbar__arrow-button.bp3-icon-arrow-right");
  const back = controls?.querySelector(".rm-topbar__arrow-button.bp3-icon-arrow-left");
  const mask = forward && getComputedStyle(forward, "::before").maskImage;
  if (!mask || mask === "none" || !back || getComputedStyle(back).getPropertyValue("--rs-x-icon") ||
      !getComputedStyle(forward).getPropertyValue("--rs-x-icon")) {
    clearBackMask();
    return;
  }
  arrowHost = main;
  main.style.setProperty("--roam-tabs-back-mask", mask);
  main.toggleAttribute("data-rt-mirror-back", true);
}

function syncThemeTokens() {
  themeFrame = 0;
  if (!el) return;
  const topbar = document.querySelector(".rm-topbar");
  syncBackMask(topbar);
  const canvas = document.querySelector(".roam-body-main");
  const strip = surfaceColor(topbar);
  const page = surfaceColor(canvas);
  const split = document.querySelector<HTMLElement>(".rt-split-root");
  const canvasStyle = canvas && getComputedStyle(canvas);
  const article = canvas?.querySelector(".roam-article");
  const icon = topbarIconColor(topbar);
  // Tab labels are topbar chrome, so they take the UI font of Find or Create (which
  // themes style apart from the page font), not the inherited body/editor font.
  const search = document.querySelector<HTMLElement>("#find-or-create-input, .rm-find-or-create-wrapper .bp3-input");
  const ui = search ? getComputedStyle(search) : undefined;
  const tokens: [string, string | undefined][] = [
    ["--roam-tabs-strip-bg", strip], ["--roam-tabs-canvas-bg", page], ["--roam-tabs-icon-color", icon],
    ["--roam-tabs-font", ui?.fontFamily], ["--roam-tabs-font-size", ui?.fontSize],
    ["--roam-tabs-font-weight", ui?.fontWeight], ["--roam-tabs-letter-spacing", ui?.letterSpacing],
  ];
  for (const host of [el, split]) {
    if (!host) continue;
    for (const [token, value] of tokens) {
      if (value) host.style.setProperty(token, value);
      else host.style.removeProperty(token);
    }
  }
  if (split && canvasStyle) {
    split.style.setProperty("--rt-font-size", canvasStyle.fontSize);
    split.style.setProperty("--rt-text", canvasStyle.color);
    split.style.setProperty("--rt-font", article ? getComputedStyle(article).fontFamily : canvasStyle.fontFamily);
  }
}

function scheduleThemeSync() {
  if (!themeFrame) themeFrame = requestAnimationFrame(syncThemeTokens);
}

// Roam animates `.roam-main` and its wrapper with `transition: all 200ms` (Roam Studio
// too), so the frame after a theme switch reads a background still fading between the
// two palettes. Sample again once a color transition on the bar, the page or any of
// their ancestors settles. Hover fades on the bar's own buttons do not contain the strip.
function onThemeTransition(event: TransitionEvent) {
  const target = event.target;
  if (!el || !(target instanceof Element) || !event.propertyName.endsWith("color")) return;
  if (target.contains(el) || target.matches(".roam-body-main")) scheduleThemeSync();
}

function watchTheme() {
  if (themeObserver) return;
  // Theme switches arrive as stylesheet swaps (RoamStudio) or class/style changes
  // (Roam dark mode); both are rare, and the sync is coalesced to one frame.
  themeObserver = new MutationObserver(scheduleThemeSync);
  themeObserver.observe(document.head, { childList: true, subtree: true, characterData: true });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
  themeObserver.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  themeQuery = window.matchMedia("(prefers-color-scheme: dark)");
  themeQuery.addEventListener("change", scheduleThemeSync);
  document.addEventListener("transitionend", onThemeTransition, true);
  document.addEventListener("transitioncancel", onThemeTransition, true);
}

function unwatchTheme() {
  themeObserver?.disconnect();
  themeObserver = null;
  themeQuery?.removeEventListener("change", scheduleThemeSync);
  themeQuery = null;
  document.removeEventListener("transitionend", onThemeTransition, true);
  document.removeEventListener("transitioncancel", onThemeTransition, true);
  if (themeFrame) cancelAnimationFrame(themeFrame);
  themeFrame = 0;
}

// The strip lives inside Roam's topbar, between the left controls and the right
// icons. Roam renders the topbar with React, so we only add one sibling node and
// never touch its own children. If Roam remounts the topbar, the observer moves the
// same node (and its React root) into the new one.
let topbarObserver: MutationObserver | null = null;
let observedMain: Element | null = null;
let observedDropzone: Element | null = null;

function mountIntoTopbar() {
  if (!el) return false;
  const topbar = document.querySelector(".roam-main .rm-topbar");
  if (!topbar) return false;
  if (el.parentElement === topbar) return true;
  const spacer = topbar.querySelector(":scope > .rm-topbar__left-spacer");
  // Take the spacer's place in the flow; fall back to just before the first right icon.
  const anchor = spacer?.nextSibling ?? topbar.querySelector(":scope > .rm-topbar__sync");
  topbar.insertBefore(el, anchor ?? null);
  watchTopbar();
  return true;
}

function watchTopbar() {
  const main = document.querySelector(".roam-main");
  const dropzone = el?.parentElement?.parentElement ?? null;
  if (topbarObserver && main === observedMain && dropzone === observedDropzone) return;
  topbarObserver?.disconnect();
  topbarObserver = new MutationObserver(() => {
    if (el && !el.isConnected) mountIntoTopbar();
  });
  // Shallow observers only: the topbar or its wrapper being replaced, not editor churn.
  if (main) topbarObserver.observe(main, { childList: true });
  if (dropzone && dropzone !== main) topbarObserver.observe(dropzone, { childList: true });
  observedMain = main;
  observedDropzone = dropzone;
}

function unwatchTopbar() {
  topbarObserver?.disconnect();
  topbarObserver = null;
  observedMain = null;
  observedDropzone = null;
}

export function disposeHorizontalApp() {
  endTabDrag();
  closeTabContextMenu();
  unwatchTheme();
  clearBackMask();
  unwatchTopbar();
  try {
    root?.unmount();
  } finally {
    root = null;
    el?.remove();
    el = null;
  }
}

export function renderHorizontalApp(tabs: Tab[], currentTab: Tab | undefined, paneId: string) {
  if (!el) {
    el = document.createElement("div");
    el.className = "roam-tabs";
    if (!mountIntoTopbar()) {
      el = null;
      return;
    }
    root = ReactDOM.createRoot(el);
    watchTheme();
  } else if (!mountIntoTopbar()) {
    return;
  }
  scheduleThemeSync();
  root!.render(<TabStrip tabs={tabs} currentTab={currentTab} paneId={paneId} />);
}

function openInSidebar(uid: string) {
  Promise.resolve().then(() => window.roamAlphaAPI.ui.rightSidebar.addWindow({
    window: { "block-uid": uid, type: "outline" },
  })).catch((error) => console.error("Tabs and Panels: could not open the sidebar:", error));
}

type DropIndicator = { target?: string; placement: Placement; caret?: { uid: string; edge: Placement } };

// A tab refers to what it shows: a block when it has a pageUid, else a page.
function tabReference(tab: Tab) {
  if (tab.pageUid) return { label: "Copy Block Reference", text: `((${tab.uid}))` };
  // Read the live title: a saved label can predate a rename.
  const title = window.roamAlphaAPI.data.pull("[:node/title]", [":block/uid", tab.uid])?.[":node/title"];
  return { label: "Copy Page Reference", text: `[[${typeof title === "string" ? title : tab.title}]]` };
}

function TabContextMenu({ tab, count, paneId }: { tab: Tab; count: number; paneId: string }) {
  const reference = tabReference(tab);
  return (
    <Menu>
      <MenuItem text="Split Right" onClick={() => splitRight(paneId, tab.uid)} />
      <MenuDivider />
      <MenuItem text="Close" onClick={() => removeTab(tab.uid, paneId)} disabled={tab.pin} />
      <MenuItem text="Close Others" onClick={() => removeOtherTabs(tab.uid, paneId)} disabled={count === 1} />
      {/* Resolved from the UID when chosen, never from a captured position. */}
      <MenuItem text="Close to the Right" onClick={() => removeTabsToTheRightOf(tab.uid, paneId)} disabled={!hasTabsToTheRightOf(tab.uid, paneId)} />
      <MenuDivider />
      <MenuItem text={reference.label} onClick={() => copyToClipboard(reference.text)} />
      <MenuItem text="Open in Sidebar" onClick={() => openInSidebar(tab.uid)} />
      <MenuDivider />
      <MenuItem text={tab.pin ? "Unpin" : "Pin"} onClick={() => toggleTabPin(tab.uid, paneId)} />
    </Menu>
  );
}

function openTabMenu(paneId: string, tab: Tab, count: number, left: number, top: number) {
  showTabContextMenu(JSON.stringify([paneId, tab.uid]), <TabContextMenu paneId={paneId} tab={tab} count={count} />, { left, top });
}

export function TabStrip({ tabs, currentTab, paneId, resolveIcon }: {
  tabs: Tab[];
  currentTab?: Tab;
  paneId: string;
  resolveIcon?: TabIconResolver;
}) {
  const container = useRef<HTMLDivElement>(null);
  const dropArea = useRef<HTMLDivElement>(null);
  const [drop, setDrop] = useState<DropIndicator | undefined>();
  const activeUid = currentTab?.uid;
  // Roving tab stop: independent of selection, so the strip stays reachable with
  // Tab even when no tab is active (e.g. on Daily Notes).
  const [focusUid, setFocusUid] = useState<string | undefined>(activeUid);
  const rovingUid = tabs.some((tab) => tab.uid === focusUid) ? focusUid
    : tabs.some((tab) => tab.uid === activeUid) ? activeUid : tabs[0]?.uid;
  const pendingFocus = useRef<string | undefined>();
  const middlePress = useRef<AbortController>();
  const [overflow, setOverflow] = useState({ start: false, end: false });

  useEffect(() => { if (activeUid) setFocusUid(activeUid); }, [activeUid]);

  const clearDrop = useCallback(() => setDrop(undefined), []);

  useLayoutEffect(() => () => {
    middlePress.current?.abort();
    middlePress.current = undefined;
  }, [paneId]);

  const pressToClose = (event: React.MouseEvent<HTMLDivElement>, uid: string) => {
    if (event.button !== 1) return;
    // Cancel autoscroll and preserve focus even on a pinned tab or its action button.
    event.preventDefault();
    const pressed = event.currentTarget;
    middlePress.current?.abort();
    const controller = new AbortController();
    middlePress.current = controller;
    const {signal} = controller;
    const cancel = () => {
      controller.abort();
      middlePress.current = undefined;
    };
    const release = (up: MouseEvent) => {
      if (up.button !== 1) return;
      // Linux can paste the primary selection on mouseup even outside the strip.
      up.preventDefault();
      cancel();
      if (up.target instanceof Node && pressed.contains(up.target) && container.current?.contains(pressed)) {
        closeTabContextMenu();
        removeTab(uid, paneId);
      }
    };
    window.addEventListener("mouseup", release, {capture: true, signal});
    window.addEventListener("keydown", cancel, {capture: true, signal});
    window.addEventListener("blur", cancel, {signal});
  };

  const focusTabElement = (uid: string | undefined) => {
    if (!uid) return;
    setFocusUid(uid);
    container.current?.querySelector<HTMLElement>(`[data-tab-uid="${CSS.escape(uid)}"]`)?.focus();
  };

  // After a keyboard close, keep focus in the tablist on the neighboring tab.
  useLayoutEffect(() => {
    const uid = pendingFocus.current;
    if (!uid) return;
    pendingFocus.current = undefined;
    focusTabElement(uid);
  }, [tabs]);

  const updateOverflow = () => {
    const strip = container.current;
    if (!strip) return;
    const max = strip.scrollWidth - strip.clientWidth;
    const next = { start: strip.scrollLeft > 1, end: max - strip.scrollLeft > 1 };
    setOverflow((previous) => previous.start === next.start && previous.end === next.end ? previous : next);
  };

  // Keep the active tab visible when the strip overflows, without scrolling the page.
  const revealActive = () => {
    const strip = container.current;
    const active = strip?.querySelector<HTMLElement>(".roam-tab-active");
    if (strip && active) {
      const pad = 24;
      if (active.offsetLeft - pad < strip.scrollLeft) {
        strip.scrollLeft = Math.max(0, active.offsetLeft - pad);
      } else if (active.offsetLeft + active.offsetWidth + pad > strip.scrollLeft + strip.clientWidth) {
        strip.scrollLeft = active.offsetLeft + active.offsetWidth + pad - strip.clientWidth;
      }
    }
    updateOverflow();
  };

  useEffect(revealActive, [activeUid, tabs.length]);

  // Open/close motion. Tab nodes are compared with the previous commit's: one new node
  // in the same pane is an opened tab, and vanished nodes with nothing new are closed
  // tabs. A tab whose page changed swaps its node (new key) and a strip bound to
  // another pane swaps them all; neither is an open or a close, so neither moves.
  const settled = useRef<{ paneId: string; nodes: HTMLElement[] }>();
  const motions = useRef(new Set<Animation>());

  useLayoutEffect(() => {
    const strip = container.current;
    if (!strip) return;
    const nodes = Array.from(strip.querySelectorAll<HTMLElement>(":scope > [data-tab-uid]"));
    const before = settled.current;
    settled.current = { paneId, nodes };
    if (!before || before.paneId !== paneId) return;
    const opened = nodes.filter((node) => !before.nodes.includes(node));
    const closed = before.nodes.filter((node) => !nodes.includes(node));
    const run = (motion: Animation | undefined) => {
      if (!motion) return;
      motions.current.add(motion);
      const forget = () => { motions.current.delete(motion); };
      motion.finished.then(forget, forget);
    };
    if (opened.length === 1 && !closed.length) {
      run(openTab(opened[0], revealActive));
    } else if (closed.length && !opened.length) {
      for (const node of closed) {
        const next = before.nodes.slice(before.nodes.indexOf(node) + 1).find((later) => nodes.includes(later));
        run(closeTab(node, strip, next ?? null, updateOverflow));
      }
    }
  }, [tabs, paneId]);

  // Collapsing copies leave with the strip itself; this stops the per-frame follow.
  useLayoutEffect(() => () => {
    motions.current.forEach((motion) => motion.cancel());
    motions.current.clear();
  }, []);

  useEffect(() => {
    const strip = container.current;
    if (!strip) return;
    let deferredOverflow = false;
    // A strip that narrows (Find or Create growing on focus, a sidebar opening) is cut
    // from its end, so bring the active tab back into what is left of it.
    const onResize = () => {
      if (isSplitResizing()) {
        deferredOverflow = true;
        return;
      }
      revealActive();
    };
    const unsubscribeResizeEnd = onSplitResizeEnd(() => {
      if (!deferredOverflow) return;
      deferredOverflow = false;
      revealActive();
    });
    const observer = new ResizeObserver(onResize);
    observer.observe(strip);
    // React's wheel listener is passive. Translate only a plain vertical wheel into
    // horizontal strip scrolling; leave Ctrl/Cmd+wheel zoom and native horizontal
    // (trackpad/Shift) gestures to the browser.
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      if (strip.scrollWidth <= strip.clientWidth) return;
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * strip.clientWidth : event.deltaY;
      const before = strip.scrollLeft;
      strip.scrollLeft = before + delta;
      if (strip.scrollLeft !== before) event.preventDefault();
    };
    strip.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      unsubscribeResizeEnd();
      strip.removeEventListener("wheel", onWheel);
    };
  }, []);

  const indicate = (targetUid?: string, placement: Placement = "after") => {
    const dragged = activeTabDrag;
    if (!dragged) return;
    dragged.controller.signal.addEventListener("abort", clearDrop, {once: true});
    if (dragged.paneId === paneId) {
      if (!targetUid) {
        if (drop) setDrop(undefined);
        return;
      }
      // Preview the order a drop would commit, so caret and result always agree.
      const caret = insertionCaret(resolveTabMove(tabs, dragged.tab.uid, targetUid, placement), dragged.tab.uid);
      if (!caret) {
        if (drop) setDrop(undefined);
        return;
      }
      if (drop?.target !== targetUid || drop.placement !== placement || drop.caret?.uid !== caret.uid || drop.caret?.edge !== caret.edge) {
        setDrop({ target: targetUid, placement, caret });
      }
      return;
    }
    // Cross-pane drop: preview exact insertion slot in this pane (or highlight strip when empty).
    const order = resolveTabInsert(tabs, dragged.tab, targetUid, placement);
    const caret = insertionCaret(order, dragged.tab.uid) || undefined;
    if (!drop || drop.target !== targetUid || drop.placement !== placement || drop.caret?.uid !== caret?.uid || drop.caret?.edge !== caret?.edge) {
      setDrop({ target: targetUid, placement, caret });
    }
  };

  const commitDrop = (targetUid?: string, placement: Placement = "after") => {
    const dragged = activeTabDrag;
    if (!dragged) return;
    if (dragged.paneId === paneId) {
      if (targetUid) moveTab(dragged.tab.uid, targetUid, placement, undefined, paneId);
    } else {
      transferTab(dragged.paneId, dragged.tab.uid, paneId, targetUid, placement);
    }
  };

  useLayoutEffect(() => {
    const area = dropArea.current;
    if (!area) return;
    return registerStripDropHandler(area, (event, target) => {
      const dragged = activeTabDrag;
      if (!dragged) return;
      if (event.type === "dragleave") {
        if (!(event.relatedTarget instanceof Node) || !area.contains(event.relatedTarget)) clearDrop();
        return;
      }

      const tab = target.closest<HTMLElement>("[data-tab-uid]");
      const rect = tab?.getBoundingClientRect();
      // Empty space appends within the source tab's pin group or the incoming tab's group.
      const targetUid = tab?.dataset.tabUid ?? (dragged.paneId === paneId ? tabs[tabs.length - 1]?.uid : undefined);
      const placement = rect && event.clientX < rect.left + rect.width / 2 ? "before" : "after";
      if (event.type === "dragover") indicate(targetUid, placement);
      else commitDrop(targetUid, tab && drop && drop.target === targetUid ? drop.placement : placement);
    });
  });

  const className = ["roam-tabs-container",
    overflow.start && "roam-tabs-overflow-start",
    overflow.end && "roam-tabs-overflow-end",
    drop && activeTabDrag && activeTabDrag.paneId !== paneId && "roam-tabs-drop-pane"].filter(Boolean).join(" ");

  return (
    <div className="roam-tabs-strip" ref={dropArea}>
      <div
        ref={container}
        className={className}
        role="tablist"
        data-pane-id={paneId}
        aria-label="Open pages"
        onScroll={updateOverflow}
      >
        {tabs.map((tab, index) => {
          const active = tab.uid === activeUid;
          const icon = resolveIcon?.({ tab: { ...tab, isBlock: !!tab.pageUid }, active, paneId });
          const tabClassName = ["roam-tab",
            active && "roam-tab-active",
            tab.pin && "roam-tab-pinned",
            drop?.caret?.uid === tab.uid && `roam-tab-drop-${drop.caret.edge}`].filter(Boolean).join(" ");
          return (
            <div
              key={tab.uid}
              data-tab-uid={tab.uid}
              className={tabClassName}
              role="tab"
              tabIndex={tab.uid === rovingUid ? 0 : -1}
              aria-selected={active}
              aria-keyshortcuts={tab.pin ? "Shift+F10" : "Delete Shift+F10"}
              title={tab.title}
              draggable
              onFocus={(event) => { if (event.target === event.currentTarget) setFocusUid(tab.uid); }}
              onMouseDownCapture={(event) => pressToClose(event, tab.uid)}
              onClick={(event) => {
                closeTabContextMenu();
                if (event.shiftKey) openInSidebar(tab.uid);
                else focusTab(tab.uid, {paneId});
              }}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                const move = (to: number) => {
                  event.preventDefault();
                  focusTabElement(tabs[Math.max(0, Math.min(tabs.length - 1, to))]?.uid);
                };
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  focusTab(tab.uid, {paneId});
                } else if (event.key === "ArrowLeft") move(index - 1);
                else if (event.key === "ArrowRight") move(index + 1);
                else if (event.key === "Home") move(0);
                else if (event.key === "End") move(tabs.length - 1);
                else if ((event.key === "Delete" || event.key === "Backspace") && !tab.pin) {
                  event.preventDefault();
                  pendingFocus.current = (tabs[index + 1] || tabs[index - 1])?.uid;
                  removeTab(tab.uid, paneId);
                } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
                  // Keyboard path to every tab action (pin/unpin, close others, ...).
                  event.preventDefault();
                  const rect = event.currentTarget.getBoundingClientRect();
                  openTabMenu(paneId, tab, tabs.length, rect.left, rect.bottom);
                }
              }}
              onDragStart={(event) => {
                if (middlePress.current) { event.preventDefault(); return; }
                if (event.target !== event.currentTarget) return;
                startTabDrag(paneId, tab);
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("application/x-roam-tab", "tab");
                event.stopPropagation();
              }}
              onDragEnd={endTabDrag}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                openTabMenu(paneId, tab, tabs.length, event.clientX, event.clientY);
              }}
            >
              {icon && <TabIcon icon={icon} />}
              <span className="roam-tab-title">{tab.title}</span>
              <button
                type="button"
                className="roam-tab-action"
                tabIndex={-1}
                draggable={false}
                aria-label={`${tab.pin ? "Unpin" : "Close"} ${tab.title}`}
                title={tab.pin ? "Unpin tab" : "Close tab (Delete)"}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  if (tab.pin) toggleTabPin(tab.uid, paneId);
                  else removeTab(tab.uid, paneId);
                }}
              >
                <Icon icon={tab.pin ? "pin" : "small-cross"} size={tab.pin ? 12 : 14} />
              </button>
            </div>
          );
        })}
      </div>
      <button className="roam-tabs-new roam-tabs-icon-button" type="button" aria-label="New tab" title="New tab (Find or Create)"
        draggable={false} onClick={() => newTabInPane(paneId)}><Icon icon="plus" size={16} /></button>
    </div>
  );
}
