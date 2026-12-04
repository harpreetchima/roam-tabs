import React, { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  Icon,
  Popover,
  PopoverInteractionKind,
  Position,
} from "@blueprintjs/core";
import { StackContext } from "../Context";
import { PageItem } from "../types";
import { CONSTANTS } from "../constants";
import { focusOnPageTab, focusTab, isRememberLastEditedBlockInStackMode, removeTab } from "../../config";
import { StackPageMenu } from "./StackPageMenu";
import { observeLastEditedBlock, LastEditedBlockHandle } from "../../hooks/useRememberLastEditedBlock";
import { createEmbeddedPage, EmbeddedPage } from "../embeddedPage";
import { showTabContextMenu } from "../../contextMenu";
import { setInertWhenIdle } from "../../inert";

type PageCardProps = {
  item: PageItem;
  index: number;
  total: number;
};

export const PageCard = ({ item, index, total }: PageCardProps) => {
  const context = useContext(StackContext);
  if (!context) {
    throw new Error("PageCard must be used within StackProvider");
  }

  const {
    focusPage,
    focusedIndex,
    pageWidth,
    isCollapsed,
    toggleCollapsed,
  } = context;
  const isObstructed = index < total - 1;
  const isFocused = focusedIndex === index;

  const contentRef = useRef<HTMLDivElement>(null);
  const divRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<EmbeddedPage | null>(null);
  const lastEditedBlockIdRef = useRef("");
  const lastEditedRef = useRef<LastEditedBlockHandle | null>(null);
  const mainRef = useRef<HTMLDivElement>(null);
  const interactionRef = useRef({ pointer: false, composing: false });
  const [interactionProtected, setInteractionProtected] = useState(false);
  const collapsed = isCollapsed(item.id);
  const remember = isRememberLastEditedBlockInStackMode();
  const rememberRef = useRef(remember);
  rememberRef.current = remember;
  const cardWidth = collapsed ? CONSTANTS.SPINE_WIDTH : pageWidth;
  const foldStart = context.geometry.foldOffsets[index];
  const titleTriggerPoint = foldStart + cardWidth - CONSTANTS.TITLE_SHOW_AT;
  const overlapStart = context.geometry.foldOffsets[Math.max(index - 1, 0)];
  const isInteractionProtected = () => interactionRef.current.pointer || interactionRef.current.composing ||
    !!contentRef.current?.contains(document.activeElement);
  const shouldMount = !collapsed && (interactionProtected || (context.enabled && context.livePageIds.has(item.id)));

  useEffect(() => {
    if (!remember) {
      lastEditedBlockIdRef.current = "";
      return;
    }
    const handle = observeLastEditedBlock(divRef.current, (element) => {
      lastEditedBlockIdRef.current = element.id;
    }, lastEditedBlockIdRef.current);
    lastEditedRef.current = handle;
    return () => {
      lastEditedRef.current = null;
      handle.dispose();
    };
  }, [remember]);

  // A folded card's header and body stay in the DOM at zero width; keep them out
  // of the tab order and pointer hit-testing (after any active edit finishes).
  useLayoutEffect(() => {
    const main = mainRef.current;
    if (!main) return;
    return setInertWhenIdle(main, collapsed);
  }, [collapsed]);

  useLayoutEffect(() => {
    const element = contentRef.current;
    if (!element) return;
    const controller = createEmbeddedPage(element, isInteractionProtected, () => {
      // Native mount progressed: wait (bounded) for the remembered block to render.
      if (rememberRef.current) lastEditedRef.current?.restore();
    });
    rendererRef.current = controller;
    return () => {
      rendererRef.current = null;
      void controller.dispose();
    };
  }, []);

  useLayoutEffect(() => {
    // A block tab's id is a block UID, so only its page (not its id) renders as a page.
    const pageUid = item.pageUid || item.id;
    rendererRef.current?.show(shouldMount ? { uid: item.blockUid || pageUid, page: !item.blockUid || item.blockUid === pageUid } : null);
  }, [shouldMount, item.id, item.pageUid, item.blockUid]);

  // Keep a card alive throughout text selection, focus, and IME composition.
  // Document pointer listeners exist only for an interaction begun in this card.
  useEffect(() => {
    const element = contentRef.current;
    if (!element) return;
    let disposed = false;
    const pointers = new Set<number>();
    const update = () => {
      if (disposed) return;
      const isProtected = isInteractionProtected();
      setInteractionProtected(isProtected);
      // A suspension deferred while protected must run now that editing ended,
      // even though shouldMount did not change (e.g. the card was folded).
      if (!isProtected) rendererRef.current?.retry();
    };
    const focusOut = () => queueMicrotask(update);
    const finishPointer = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      interactionRef.current.pointer = pointers.size > 0;
      if (!pointers.size) {
        document.removeEventListener("pointerup", finishPointer, true);
        document.removeEventListener("pointercancel", finishPointer, true);
      }
      update();
    };
    const startPointer = (event: PointerEvent) => {
      pointers.add(event.pointerId);
      interactionRef.current.pointer = true;
      document.addEventListener("pointerup", finishPointer, true);
      document.addEventListener("pointercancel", finishPointer, true);
      update();
    };
    const startComposition = () => { interactionRef.current.composing = true; update(); };
    const endComposition = () => { interactionRef.current.composing = false; update(); };
    const releasePointer = () => {
      pointers.clear();
      interactionRef.current.pointer = false;
      document.removeEventListener("pointerup", finishPointer, true);
      document.removeEventListener("pointercancel", finishPointer, true);
      update();
    };
    element.addEventListener("focusin", update, true);
    element.addEventListener("focusout", focusOut, true);
    element.addEventListener("pointerdown", startPointer, true);
    element.addEventListener("compositionstart", startComposition);
    element.addEventListener("compositionend", endComposition);
    window.addEventListener("blur", releasePointer);
    update();
    return () => {
      disposed = true;
      element.removeEventListener("focusin", update, true);
      element.removeEventListener("focusout", focusOut, true);
      element.removeEventListener("pointerdown", startPointer, true);
      element.removeEventListener("compositionstart", startComposition);
      element.removeEventListener("compositionend", endComposition);
      window.removeEventListener("blur", releasePointer);
      releasePointer();
    };
  }, []);

  return (
    <div
      ref={divRef}
      data-tab-uid={item.id}
      onClick={(e) => {
        const target = e.target as HTMLElement;
        const zoomsClass = ["rm-zoom-item", "rm-zoom-item-content"];
        if (zoomsClass.some((cls) => target.classList.contains(cls))) {
          const zoomItem = target.closest(".rm-zoom-item");
          if (zoomItem) {
            const children = zoomItem.parentElement.children;
            const index = Array.from(children).indexOf(zoomItem);
            if (index === 0) {
              focusOnPageTab(item.id);
              return;
            }
          }
        }
        if (target.closest(".roam-stack-card-spine")) focusPage(index);
      }}
      className={`roam-stack-card ${collapsed ? "roam-stack-card-collapsed" : ""
        }`}
      style={
        {
          // 传递给 CSS
          "--title-trigger": `${titleTriggerPoint}`,
          "--overlap-start": `${overlapStart}`,
          // --- 核心 A: 标题透明度 ---
          // 范围：从 (可见宽度100px) 到 (可见宽度50px/完全折叠)
          // 距离差是 50px (SPINE_WIDTH ~ 100px)
          // 计算：(当前滚动 - 触发点) / 50
          //   "--title-opacity": `clamp(0, (var(--scroll-x) - var(--title-trigger)) / 50, 1)`,
          // --- 核心 B: 阴影透明度 ---
          // 一旦开始重叠，30px 内阴影显现
          "--shadow-opacity":
            index === 0
              ? "0"
              : `clamp(0, (var(--scroll-x) - var(--overlap-start)) / 30, 1)`,
          width: `${cardWidth}px`,
          // 你的老朋友 sticky left
          left: `${index * CONSTANTS.SPINE_WIDTH}px`,
          //   zIndex: index,
          cursor: isObstructed ? "pointer" : "default",
          // 左侧外阴影 (覆盖在前一页上的阴影)
          boxShadow: collapsed
            ? "none"
            : `
          -10px 0 20px -5px rgba(0,0,0, calc(0.3 * var(--shadow-opacity))),
          -30px 0 50px -10px rgba(0,0,0, calc(0.1 * var(--shadow-opacity)))
        `,
        } as React.CSSProperties & {
          "--title-trigger": string;
          "--overlap-start": string;
          "--title-opacity": string;
          "--shadow-opacity": string;
        }
      }
    >
      <div
        className={`roam-stack-card-content ${isFocused ? "roam-stack-card-focused" : ""
          }`}
      >
        {/* 垂直脊 */}
        <div
          className="roam-stack-card-spine"
          style={{
            width: `${CONSTANTS.SPINE_WIDTH}px`,
            lineHeight: `${CONSTANTS.SPINE_WIDTH}px`,
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            toggleCollapsed(item.id);
          }}
        >
          {/* 关闭按钮和 Pin 按钮 - 始终可见 */}
          <div
            className="roam-stack-card-spine-buttons"
          >
            {item.pin ? (
              <Button
                minimal
                aria-label={`Unpin ${item.title}`}
                intent={item.pin ? "primary" : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  const { togglePin } = context;
                  togglePin(item.id);
                }}
              >
                <Icon icon="pin" color={item.pin ? undefined : "#ABB3BF"} />
              </Button>
            ) : (
              <Button
                icon="cross"
                aria-label={`Close ${item.title}`}
                minimal
                onClick={(e) => {
                  e.stopPropagation();
                  removeTab(item.id);
                }}
              ></Button>
            )}
          </div>

          <div
            className="roam-stack-card-title"
          role="button"
          tabIndex={0}
          aria-label={`${item.title}${collapsed ? ", folded" : ""}`}
          aria-current={isFocused ? "page" : undefined}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget || !["Enter", " "].includes(event.key)) return;
            event.preventDefault();
            focusPage(index);
          }}
            onContextMenu={(e) => {
              if (e.button === 2) {
                e.preventDefault();
                e.stopPropagation();
                showTabContextMenu(
                  "stack",
                  item.id,
                  <StackPageMenu
                    item={item}
                    total={total}
                    context={context}
                    isCollapsed={collapsed}
                  />,
                  { left: e.clientX, top: e.clientY }
                );
              }
            }}
          >
            {item.title}
          </div>
          {collapsed && (
            <Popover
              content={<div className="roam-stack-popover-content">Unfold tab</div>}
              interactionKind={PopoverInteractionKind.HOVER}
              position={Position.RIGHT}
              target={
                <Button
                  minimal
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleCollapsed(item.id);
                  }}
                  aria-label={`Unfold ${item.title}`}
                  className="roam-stack-expand-btn"
                >
                  <Icon icon={"menu-open"} />
                </Button>
              }
            />
          )}
        </div>

        {/* 内容 */}
        <div
          ref={mainRef}
          className="roam-stack-card-main"
          aria-hidden={collapsed || undefined}
          style={{
            display: "flex",
            width: collapsed ? 0 : Math.max(cardWidth - CONSTANTS.SPINE_WIDTH, 0),
          }}
        >
          <div
            className="roam-stack-card-header"
            style={
              collapsed ? {
                opacity: 0
              } : null}
          >
            <Popover
              content={<div className="roam-stack-popover-content">Fold tab</div>}
              interactionKind={PopoverInteractionKind.HOVER}
              position={Position.BOTTOM}
              target={
                <Button
                  minimal
                  icon="menu-closed"
                  aria-label={`Fold ${item.title}`}
                  small
                  onClick={() => toggleCollapsed(item.id)}
                />
              }
            />
            <Popover
              autoFocus={false}
              content={
                <StackPageMenu
                  item={item}
                  total={total}
                  context={context}
                  isCollapsed={collapsed}
                />
              }
              position={Position.BOTTOM_RIGHT}
              target={<Button minimal icon="more" small aria-label={`Options for ${item.title}`} />}
            />
          </div>
          <div
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const target = e.target as HTMLElement;
              if (target.closest(".rm-page-ref")) return;
              focusTab(item.id, { navigate: false });
            }}
            className="roam-stack-card-body"
            ref={contentRef}
          ></div>
        </div>
      </div>
    </div>
  );
};
