import React, { useState, useEffect, useRef } from "react";
import { MenuItem, Icon } from "@blueprintjs/core";
import { Omnibar } from "@blueprintjs/select";
import ReactDOM from "react-dom/client";
import type { Tab } from "./type";
import { focusTab, moveTab } from "./config";
import { insertionCaret, resolveTabMove, type Placement } from "./tabOrder";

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
    // Unmounting runs the drag effect's cleanup, which detaches its listeners.
    root?.unmount();
  } finally {
    root = null;
    el?.remove();
    el = null;
    globalSwitchCommandOperator.listeners = [];
  }
}

// Lists and acts on one pane's tabs: the focused pane while split columns are visible.
export function renderSwitchCommand(tabs: Tab[], currentTab: Tab | undefined, paneId: string) {
  if (el && !el.isConnected) disposeSwitchCommand();
  if (!el) {
    el = document.createElement("div");
    el.className = "roam-tabs-switch-el";
    document.body.appendChild(el);
    root = ReactDOM.createRoot(el);
  }
  root.render(<SwitchCommand tabs={tabs} currentTab={currentTab} paneId={paneId} />);
}

// A drag is keyed by UID and remembers the order it started from. It is only
// possible on the complete (unfiltered) list and is aborted, with its document
// listeners removed, when the query changes, the dialog closes, or the root unmounts.
type DragState = {
  uid: string;
  pointerId: number;
  paneId: string;
  order: string[];
  drop: { uid: string; placement: Placement } | null;
};

function SwitchCommand({ tabs, currentTab, paneId }: { tabs: Tab[]; currentTab?: Tab; paneId: string }) {
  const [open, setOpen] = useState(globalSwitchCommandOperator.isOpen);
  const [query, setQuery] = useState("");
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  dragRef.current = drag;
  const listRef = useRef<HTMLUListElement | null>(null);
  // The click that follows a drop must not also select the item under the pointer.
  const suppressClick = useRef(false);
  const endDrag = () => {
    suppressClick.current = true;
    setTimeout(() => { suppressClick.current = false; }, 0);
    setDrag(null);
  };
  const searching = query.length > 0;

  useEffect(() => {
    const unsubscribe = globalSwitchCommandOperator.listen(setOpen);
    setOpen(globalSwitchCommandOperator.isOpen);
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const timer = setTimeout(() => {
      document.querySelector<HTMLInputElement>(
        ".roam-tabs-switch-omnibar .bp3-omnibar input"
      )?.select();
    }, 0);
    return () => clearTimeout(timer);
  }, [open]);

  // Abort on filter, close or a pane change. Never carry a drag into a different item list.
  useEffect(() => {
    if (searching || !open) setDrag(null);
  }, [searching, open]);
  useEffect(() => { setDrag(null); }, [paneId]);

  const dragging = !!drag;
  useEffect(() => {
    if (!dragging) return;
    const locate = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      const hit = document.elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-switch-uid]");
      const targetUid = hit?.dataset.switchUid;
      let drop: DragState["drop"] = null;
      if (hit && targetUid && listRef.current?.contains(hit)) {
        const rect = hit.getBoundingClientRect();
        drop = { uid: targetUid, placement: event.clientY < rect.top + rect.height / 2 ? "before" : "after" };
      }
      if (drop?.uid !== current.drop?.uid || drop?.placement !== current.drop?.placement) {
        setDrag({ ...current, drop });
      }
    };
    const finish = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      endDrag();
      // moveTab re-checks the start order against the live tabs before committing.
      if (current.drop) moveTab(current.uid, current.drop.uid, current.drop.placement, current.order, current.paneId);
    };
    const cancel = () => endDrag();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // Escape ends the drag, not the dialog.
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    document.addEventListener("pointermove", locate, true);
    document.addEventListener("pointerup", finish, true);
    document.addEventListener("pointercancel", cancel, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", cancel);
    const previousCursor = document.body.style.cursor;
    document.body.style.cursor = "grabbing";
    return () => {
      document.removeEventListener("pointermove", locate, true);
      document.removeEventListener("pointerup", finish, true);
      document.removeEventListener("pointercancel", cancel, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", cancel);
      document.body.style.cursor = previousCursor;
    };
  }, [dragging]);

  const selectTab = (tab: Tab) => {
    focusTab(tab.uid, { paneId });
    globalSwitchCommandOperator.close();
  };

  // Preview exactly what a drop would commit (including the pinned-group rule).
  const caret = drag?.drop
    ? insertionCaret(resolveTabMove(tabs, drag.uid, drag.drop.uid, drag.drop.placement), drag.uid)
    : null;

  return (
    <Omnibar<Tab>
      isOpen={open}
      onClose={globalSwitchCommandOperator.close}
      overlayProps={{ className: "roam-tabs-switch-omnibar" }}
      items={tabs}
      query={query}
      onQueryChange={setQuery}
      itemPredicate={(itemQuery, item) => item.title.toLowerCase().includes(itemQuery.toLowerCase())}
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
        if (!items.length) return <MenuItem disabled text="No matching tabs" />;
        const canDrag = !listProps.query && items.length === tabs.length;
        return (
          <ul ref={listRef} className="bp3-menu roam-switch-command-list"
            style={{ overflowY: "auto", overflowX: "hidden", maxHeight: 500 }}>
            {items.map((value) => {
              const className = ["roam-switch-command-item",
                drag?.uid === value.uid && "roam-switch-command-item-dragged",
                caret?.uid === value.uid && `roam-switch-command-drop-${caret.edge}`,
              ].filter(Boolean).join(" ");
              return (
                <li key={value.uid} data-switch-uid={value.uid} className={className}>
                  <div
                    className={`bp3-menu-item${(listProps.activeItem as Tab)?.uid === value.uid ? " bp3-active" : ""}`}
                    style={{ display: "flex", alignItems: "center", justifyContent: "space-between",
                      width: "100%", padding: "10px 7px" }}
                    onClick={() => { if (!dragRef.current && !suppressClick.current) selectTab(value); }}
                  >
                    <span className="roam-switch-command-title">
                      {value.pin && <Icon icon="pin" size={12} style={{ marginRight: 6, opacity: 0.6 }} />}
                      {highlightText(value.title, listProps.query)}
                    </span>
                    {currentTab?.uid === value.uid && <Icon icon="tick" aria-label="Current tab" />}
                    {canDrag && (
                      <span
                        className="roam-switch-command-handle"
                        aria-hidden="true"
                        style={{ cursor: "grab", opacity: 0.5, marginLeft: 8, userSelect: "none", touchAction: "none" }}
                        onClick={(event) => event.stopPropagation()}
                        onPointerDown={(event) => {
                          if (event.button !== 0 || dragRef.current) return;
                          event.preventDefault();
                          event.stopPropagation();
                          setDrag({ uid: value.uid, pointerId: event.pointerId, paneId,
                            order: tabs.map((tab) => tab.uid), drop: null });
                        }}
                      >
                        <Icon icon="drag-handle-vertical" />
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        );
      }}
    />
  );
}
