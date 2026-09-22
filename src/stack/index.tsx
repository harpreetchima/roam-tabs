import ReactDOM from "react-dom/client";
import type { Tab } from "../type";
import { StackApp } from "./Context";
import { disposeEmbeddedPages } from "./embeddedPage";

const ElParent = "roam-main";
const El = "roam-stack-container";
let root: ReactDOM.Root | null = null;
let el: HTMLElement | null = null;

export async function disposeStackApp(): Promise<void> {
  root?.unmount();
  root = null;
  el?.remove();
  el = null;
  await disposeEmbeddedPages();
}

export const resetStackModeShowingState = async (currentTab?: Tab) => {
  el?.classList.toggle("roam-stack-container-hide", !currentTab);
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
  el.classList.toggle("roam-stack-container-hide", !currentTab);
  root.render(<StackApp pageWidth={pageWidth} tabs={tabs} currentTab={currentTab} collapsedUids={collapsedUids} />);
};
