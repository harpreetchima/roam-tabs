import React, { useRef, useState } from "react";
import ReactDOM from "react-dom/client";
import "./style.less";
import { Button, Icon, MenuItem, Menu, ContextMenu, MenuDivider } from "@blueprintjs/core";
import { copyToClipboard } from "./helper";
import {
  isStackMode,
  saveAndRefreshTabs,
  removeTab,
  removeOtherTabs,
  removeToTheRightTabs,
  toggleTabPin,
  focusTab,
  loadTabsFromSettings,
} from "./config";
import type { Tab } from "./type";

let root: ReactDOM.Root | null = null;
let el: HTMLElement | null = null;
let contextMenuOpen = false;

function closeOwnedContextMenu() {
  if (contextMenuOpen) ContextMenu.hide();
  contextMenuOpen = false;
}

export function disposeHorizontalApp() {
  closeOwnedContextMenu();
  try {
    root?.unmount();
  } finally {
    root = null;
    el?.remove();
    el = null;
  }
}

export function renderHorizontalApp(tabs: Tab[], currentTab?: Tab) {
  if (isStackMode()) {
    disposeHorizontalApp();
    return;
  }
  const roamMain = document.querySelector(".roam-main");
  if (!roamMain) return;
  if (el && el.parentElement !== roamMain) disposeHorizontalApp();
  if (!el) {
    el = document.createElement("div");
    el.className = "roam-tabs";
    roamMain.insertBefore(el, roamMain.querySelector(".roam-body-main"));
    root = ReactDOM.createRoot(el);
  }
  root.render(<App tabs={tabs} currentTab={currentTab} />);
}

function openInSidebar(uid: string) {
  Promise.resolve().then(() => window.roamAlphaAPI.ui.rightSidebar.addWindow({
    window: { "block-uid": uid, type: "outline" },
  })).catch((error) => console.error("Roam Tabs could not open the sidebar:", error));
}

function reorderTab(draggedUid: string, targetUid: string) {
  const current = loadTabsFromSettings();
  if (!current || draggedUid === targetUid) return;
  const from = current.tabs.findIndex((tab) => tab.uid === draggedUid);
  const to = current.tabs.findIndex((tab) => tab.uid === targetUid);
  if (from < 0 || to < 0) return;
  const tabs = [...current.tabs];
  const moved = { ...tabs[from], pin: tabs[to].pin };
  tabs.splice(from, 1);
  tabs.splice(to, 0, moved);
  saveAndRefreshTabs(tabs, current.activeTab);
}

function App({ tabs, currentTab }: { tabs: Tab[]; currentTab?: Tab }) {
  const draggedUid = useRef<string | undefined>();
  const [dropTarget, setDropTarget] = useState<string | undefined>();
  const finishDrag = () => {
    draggedUid.current = undefined;
    setDropTarget(undefined);
  };

  return (
    <div className="roam-tabs-container" aria-label="Open pages">
      {tabs.map((tab, index) => {
        const active = tab.uid === currentTab?.uid;
        return (
          <span
            key={tab.uid}
            style={{ display: "inline-flex", alignItems: "center", marginRight: 4,
              boxShadow: dropTarget === tab.uid ? "inset 2px 0 currentColor" : undefined }}
            draggable
            onDragStart={(event) => {
              draggedUid.current = tab.uid;
              event.dataTransfer.effectAllowed = "move";
              event.dataTransfer.setData("text/plain", tab.uid);
              event.stopPropagation();
            }}
            onDragOver={(event) => {
              if (!draggedUid.current) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropTarget(tab.uid);
            }}
            onDrop={(event) => {
              if (!draggedUid.current) return;
              event.preventDefault();
              event.stopPropagation();
              reorderTab(draggedUid.current, tab.uid);
              finishDrag();
            }}
            onDragEnd={finishDrag}
            onContextMenu={(event) => {
              event.preventDefault();
              event.stopPropagation();
              contextMenuOpen = true;
              ContextMenu.show(
                <Menu>
                  <MenuItem text="Close" onClick={() => removeTab(tab.uid)} disabled={tab.pin} />
                  <MenuItem text="Close Others" onClick={() => removeOtherTabs(tab.uid)} disabled={tabs.length === 1} />
                  <MenuItem text="Close to the Right" onClick={() => removeToTheRightTabs(index)} disabled={index + 1 >= tabs.length} />
                  <MenuDivider />
                  <MenuItem text="Copy Page Reference" onClick={() => copyToClipboard(`[[${tab.title}]]`)} />
                  <MenuItem text="Open in Sidebar" onClick={() => openInSidebar(tab.uid)} />
                  <MenuDivider />
                  <MenuItem text={tab.pin ? "Unpin" : "Pin"} onClick={() => toggleTabPin(tab.uid)} />
                </Menu>,
                { left: event.clientX, top: event.clientY },
                () => { contextMenuOpen = false; }
              );
            }}
          >
            <Button
              className={`roam-tab${active ? " roam-tab-active" : ""}`}
              intent={active ? "primary" : "none"}
              outlined
              small
              style={{ marginRight: 0 }}
              title={tab.title}
              aria-pressed={active}
              onClick={(event) => {
                closeOwnedContextMenu();
                if (event.shiftKey) openInSidebar(tab.uid);
                else focusTab(tab.uid);
              }}
              text={<span style={{ display: "inline-block", whiteSpace: "nowrap", overflow: "hidden",
                textOverflow: "ellipsis", minWidth: 100, maxWidth: 200 }}>{tab.title}</span>}
            />
            <Button
              minimal
              small
              icon={<Icon icon={tab.pin ? "pin" : "small-cross"} />}
              aria-label={`${tab.pin ? "Unpin" : "Close"} ${tab.title}`}
              title={tab.pin ? "Unpin tab" : "Close tab"}
              onClick={(event) => {
                event.stopPropagation();
                if (tab.pin) toggleTabPin(tab.uid);
                else removeTab(tab.uid);
              }}
            />
          </span>
        );
      })}
    </div>
  );
}
