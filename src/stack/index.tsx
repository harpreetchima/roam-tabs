import ReactDOM from "react-dom/client";
import type { Tab } from "../type";
import { StackApp } from "./Context";
import { disposeEmbeddedPages } from "./embeddedPage";
import { closeTabContextMenu } from "../contextMenu";
import { setInertWhenIdle } from "../inert";

const ElParent = "roam-main";
const El = "roam-stack-container";
const HiddenClass = "roam-stack-container-hide";
let root: ReactDOM.Root | null = null;
let el: HTMLElement | null = null;
let hidden: boolean | undefined;
let cancelInert = () => {};
let topbarObserver: ResizeObserver | null = null;
let observedTopbar: Element | null = null;

// The stack sits in .roam-main directly below Roam's topbar. Themes size that bar
// differently (vanilla ~45px, roam-omarchy-theme 3rem), so measure it instead of
// hard-coding an offset; style.less keeps a fallback for the first frame.
function syncTopOffset() {
  if (!el) return;
  const parent = el.parentElement;
  const topbar = parent?.querySelector(":scope > .rm-topbar, :scope > * > .rm-topbar") ??
    document.querySelector(".roam-main .rm-topbar");
  if (!parent || !topbar) return;
  const top = topbar.getBoundingClientRect().bottom - parent.getBoundingClientRect().top;
  if (Number.isFinite(top) && top > 0) el.style.setProperty("--roam-stack-top", `${Math.round(top)}px`);
}

function watchTopbar() {
  const topbar = document.querySelector(".roam-main .rm-topbar");
  if (topbar === observedTopbar && topbarObserver) return;
  topbarObserver?.disconnect();
  observedTopbar = topbar;
  topbarObserver = topbar ? new ResizeObserver(syncTopOffset) : null;
  if (topbar) topbarObserver!.observe(topbar);
  syncTopOffset();
}

function setHidden(next: boolean) {
  if (!el || hidden === next) return;
  hidden = next;
  el.classList.toggle(HiddenClass, next);
  cancelInert();
  // Hidden: no clicks, no focus. Applied once any active editor has finished.
  cancelInert = setInertWhenIdle(el, next);
}

export async function disposeStackApp(): Promise<void> {
  closeTabContextMenu("stack");
  cancelInert();
  cancelInert = () => {};
  hidden = undefined;
  topbarObserver?.disconnect();
  topbarObserver = null;
  observedTopbar = null;
  root?.unmount();
  root = null;
  el?.remove();
  el = null;
  await disposeEmbeddedPages();
}

export const resetStackModeShowingState = async (currentTab?: Tab) => {
  setHidden(!currentTab);
};

export const renderApp = (
  mode: string,
  tabs: Tab[],
  currentTab: Tab | undefined,
  pageWidth: number,
  collapsedUids: string[] = [],
) => {
  if (mode !== "stack") {
    void disposeStackApp();
    return;
  }
  const parent = document.querySelector(`.${ElParent}`);
  if (!parent) return;
  if (el && (!el.isConnected || el.parentElement !== parent)) void disposeStackApp();
  if (!el) {
    el = document.createElement("div");
    el.className = El;
    parent.appendChild(el);
    root = ReactDOM.createRoot(el);
  }
  watchTopbar();
  setHidden(!currentTab);
  root.render(<StackApp pageWidth={pageWidth} tabs={tabs} currentTab={currentTab} collapsedUids={collapsedUids} />);
};
