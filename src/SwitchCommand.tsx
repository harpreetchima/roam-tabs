import React, { useState, useEffect } from "react";
import { MenuItem, Icon } from "@blueprintjs/core";
import { Omnibar } from "@blueprintjs/select";
import ReactDOM from "react-dom/client";
import { List, arrayMove } from "react-movable";
import type { Tab } from "./type";
import { focusTab, loadTabsFromSettings, saveAndRefreshTabs } from "./config";

export const globalSwitchCommandOperator = {
  listeners: [] as ((open: boolean) => void)[],
  isOpen: false,
  open: () => {
    globalSwitchCommandOperator.isOpen = true;
    globalSwitchCommandOperator.listeners.forEach((listener) => listener(true));
  },
  close: () => {
    globalSwitchCommandOperator.isOpen = false;
    globalSwitchCommandOperator.listeners.forEach((listener) => listener(false));
  },
  listen: (callback: (open: boolean) => void) => {
    globalSwitchCommandOperator.listeners.push(callback);
    return () => {
      globalSwitchCommandOperator.listeners =
        globalSwitchCommandOperator.listeners.filter((listener) => listener !== callback);
    };
  },
};

function highlightText(text: string, query: string) {
  const words = query.split(/\s+/).filter(Boolean)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return text;
  const expression = new RegExp(`(${words.join("|")})`, "gi");
  return text.split(expression).map((part, index) =>
    index % 2 ? <strong key={index}>{part}</strong> : part
  );
}

let root: ReactDOM.Root | null = null;
let el: HTMLElement | null = null;

export function disposeSwitchCommand() {
  globalSwitchCommandOperator.isOpen = false;
  try {
    root?.unmount();
  } finally {
    root = null;
    el?.remove();
    el = null;
    globalSwitchCommandOperator.listeners = [];
  }
}

export function renderSwitchCommand(tabs: Tab[], currentTab?: Tab) {
  if (el && !el.isConnected) disposeSwitchCommand();
  if (!el) {
    el = document.createElement("div");
    el.className = "roam-tabs-switch-el";
    document.body.appendChild(el);
    root = ReactDOM.createRoot(el);
  }
  root.render(<SwitchCommand tabs={tabs} currentTab={currentTab} container={el} />);
}

function SwitchCommand({ tabs, currentTab, container }: {
  tabs: Tab[];
  currentTab?: Tab;
  container: HTMLElement;
}) {
  const [open, setOpen] = useState(globalSwitchCommandOperator.isOpen);
  useEffect(() => {
    const unsubscribe = globalSwitchCommandOperator.listen(setOpen);
    setOpen(globalSwitchCommandOperator.isOpen);
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      document.querySelector<HTMLInputElement>(
        ".roam-tabs-switch-omnibar .bp3-omnibar input"
      )?.select();
    }, 0);
    return () => clearTimeout(timer);
  }, [open]);

  const selectTab = (tab: Tab) => {
    focusTab(tab.uid);
    globalSwitchCommandOperator.close();
  };

  return (
    <Omnibar<Tab>
      isOpen={open}
      onClose={globalSwitchCommandOperator.close}
      overlayProps={{ className: "roam-tabs-switch-omnibar" }}
      items={tabs}
      itemPredicate={(query, item) => item.title.toLowerCase().includes(query.toLowerCase())}
      itemRenderer={(item, itemProps) => (
        <MenuItem
          key={item.uid}
          onClick={itemProps.handleClick}
          {...itemProps.modifiers}
          text={highlightText(item.title, itemProps.query)}
        />
      )}
      onItemSelect={selectTab}
      itemListRenderer={(listProps) => {
        const items = listProps.filteredItems;
        const searching = listProps.query.length > 0;
        if (!items.length) return <MenuItem disabled text="No matching tabs" />;
        return (
          <List
            container={container}
            values={items}
            disabled={searching}
            beforeDrag={() => container.classList.add("show")}
            afterDrag={() => container.classList.remove("show")}
            onChange={({ oldIndex, newIndex }) => {
              if (searching || oldIndex === newIndex || newIndex < 0) return;
              const current = loadTabsFromSettings();
              // Only a complete, current list may replace saved tab order.
              if (!current || items.length !== current.tabs.length ||
                items.some((item, index) => item.uid !== current.tabs[index].uid)) return;
              saveAndRefreshTabs(arrayMove(current.tabs, oldIndex, newIndex), current.activeTab);
            }}
            renderList={({ children, props, isDragged }) => (
              <div
                {...props}
                className="bp3-menu"
                style={{ overflowY: "auto", overflowX: "hidden", maxHeight: 500,
                  cursor: isDragged ? "grabbing" : undefined }}
              >
                {children}
              </div>
            )}
            renderItem={({ value, props, isDragged }) => (
              <li
                {...props}
                key={value.uid}
                style={{ ...props.style, listStyle: "none",
                  opacity: isDragged ? 0.8 : 1, zIndex: isDragged ? 99 : undefined }}
              >
                <div
                  className={`bp3-menu-item${(listProps.activeItem as Tab)?.uid === value.uid ? " bp3-active" : ""}`}
                  style={{ display: "flex", alignItems: "center", justifyContent: "space-between",
                    width: "100%", padding: "10px 7px" }}
                  onClick={() => selectTab(value)}
                >
                  <span className="roam-switch-command-title">
                    {highlightText(value.title, listProps.query)}
                  </span>
                  {currentTab?.uid === value.uid && <Icon icon="tick" aria-label="Current tab" />}
                  {!searching && (
                    <Icon icon="drag-handle-vertical" data-movable-handle
                      style={{ cursor: "grab", opacity: 0.5, marginLeft: 8, userSelect: "none" }} />
                  )}
                </div>
              </li>
            )}
          />
        );
      }}
    />
  );
}
