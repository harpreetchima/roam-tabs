import React, { createContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Tab } from "../type";
import { focusTab, toggleTabPin, removeOtherTabs, removeTabsToTheRightOf, setCollapsedUids } from "../config";
import { StackContextType, ScrollMetrics } from "./types";
import { CONSTANTS } from "./constants";
import { getBufferedPageIndexes, getStackGeometry } from "./geometry";
import { Layout } from "./components/Layout";

export const StackContext = createContext<StackContextType | undefined>(undefined);

export const StackApp = (props: {
  tabs: Tab[];
  currentTab?: Tab;
  pageWidth: number;
  collapsedUids?: string[];
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const minimapRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef(0);
  const revealRef = useRef<string | null>(null);
  const scrollToRef = useRef<(index: number) => void>(() => {});
  const enabled = !!props.currentTab;
  const stack = useMemo(() => props.tabs.map((tab) => ({
    id: tab.uid, title: tab.title, blockUid: tab.blockUid || tab.uid, pageUid: tab.pageUid, pin: tab.pin,
  })), [props.tabs]);
  const collapsedSet = useMemo(() => new Set(props.collapsedUids || []), [props.collapsedUids]);
  const pageWidth = Math.max(CONSTANTS.SPINE_WIDTH + 100, props.pageWidth || 650);
  const geometry = useMemo(() => getStackGeometry(stack.map((item) => item.id), collapsedSet, pageWidth), [stack, collapsedSet, pageWidth]);
  const focusedIndex = stack.findIndex((item) => item.id === props.currentTab?.uid);
  const [livePageIds, setLivePageIds] = useState<Set<string>>(() => new Set(props.currentTab ? [props.currentTab.uid] : []));
  const metricsRef = useRef<ScrollMetrics>({ scrollLeft: 0, maxScroll: 0, viewportWidth: 0, trackWidth: 0, scale: 0, thumbWidth: 0 });
  const updateRef = useRef<() => void>(() => {});
  const scheduleMetrics = useCallback(() => {
    if (frameRef.current) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = 0;
      updateRef.current();
    });
  }, []);

  updateRef.current = () => {
    const container = containerRef.current;
    if (!container) return;
    // Batch all geometry reads before the scroll UI writes.
    const viewportWidth = container.clientWidth;
    const contentWidth = Math.max(container.scrollWidth, viewportWidth);
    const scrollLeft = Math.max(0, container.scrollLeft);
    const trackWidth = Math.max(0, (minimapRef.current?.clientWidth || 0) - 12);
    const maxScroll = Math.max(0, contentWidth - viewportWidth);
    const scale = contentWidth > 0 ? trackWidth / contentWidth : 0;
    const thumbWidth = viewportWidth * scale;
    metricsRef.current = { scrollLeft, maxScroll, viewportWidth, trackWidth, scale, thumbWidth };
    container.style.setProperty("--scroll-x", String(scrollLeft));
    const showMinimap = enabled && maxScroll > 1;
    if (minimapRef.current) {
      minimapRef.current.style.visibility = showMinimap ? "visible" : "hidden";
      minimapRef.current.style.pointerEvents = showMinimap ? "" : "none";
      minimapRef.current.setAttribute("aria-hidden", String(!showMinimap));
    }
    if (thumbRef.current) {
      thumbRef.current.style.width = `${thumbWidth}px`;
      thumbRef.current.style.transform = `translateX(${scrollLeft * scale}px)`;
      thumbRef.current.setAttribute("aria-valuenow", String(Math.round(maxScroll ? scrollLeft / maxScroll * 100 : 0)));
    }
    const next = new Set(enabled
      ? getBufferedPageIndexes(geometry, scrollLeft, viewportWidth).map((index) => stack[index].id)
      : []);
    if (enabled && props.currentTab) next.add(props.currentTab.uid);
    setLivePageIds((previous) => previous.size === next.size && Array.from(next).every((id) => previous.has(id)) ? previous : next);
  };

  const scrollToPage = (index: number) => {
    const container = containerRef.current;
    if (!container || index < 0 || index >= stack.length) return;
    const node = container.children[index] as HTMLElement | undefined;
    if (node) {
      const bounds = container.getBoundingClientRect();
      const card = node.getBoundingClientRect();
      const next = node.nextElementSibling?.getBoundingClientRect();
      if (card.left >= bounds.left - 1 && card.right <= bounds.right + 1 && (!next || next.left >= card.right - 1)) return;
    }
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    container.scrollTo({ left: Math.max(0, geometry.foldOffsets[index]), behavior: reducedMotion ? "instant" as ScrollBehavior : "smooth" });
    scheduleMetrics();
  };

  scrollToRef.current = scrollToPage;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(scheduleMetrics);
    observer.observe(container);
    if (minimapRef.current) observer.observe(minimapRef.current);
    // Width transitions change scrollable content without resizing its container.
    const onTransitionEnd = (event: TransitionEvent) => {
      if (event.propertyName === "width" && revealRef.current) {
        const index = Array.from(container.children).findIndex((card) => card.getAttribute("data-tab-uid") === revealRef.current);
        scrollToRef.current(index);
        revealRef.current = null;
      }
      scheduleMetrics();
    };
    container.addEventListener("transitionend", onTransitionEnd);
    scheduleMetrics();
    return () => {
      observer.disconnect();
      container.removeEventListener("transitionend", onTransitionEnd);
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
    };
  }, [scheduleMetrics]);

  useEffect(() => {
    scheduleMetrics();
    if (revealRef.current && !collapsedSet.has(revealRef.current)) {
      scrollToPage(stack.findIndex((item) => item.id === revealRef.current));
    }
  }, [geometry, enabled, props.currentTab?.uid, scheduleMetrics]);
  useEffect(() => {
    if (enabled) scrollToPage(focusedIndex);
  }, [focusedIndex, enabled, pageWidth]);

  const focusPage = (index: number) => {
    const item = stack[index];
    if (!item) return;
    focusTab(item.id);
    scrollToPage(index);
  };
  const toggleCollapsed = (uid: string) => {
    const next = new Set(collapsedSet);
    if (next.has(uid)) { next.delete(uid); revealRef.current = uid; }
    else next.add(uid);
    setCollapsedUids(Array.from(next));
  };

  return <StackContext.Provider value={{
    stack, enabled, livePageIds, geometry, metricsRef, minimapRef, thumbRef,
    scheduleMetrics, containerRef, handleScroll: scheduleMetrics, focusedIndex, pageWidth,
    focusPage,
    togglePin: toggleTabPin, removeOtherTabs, removeTabsToTheRightOf,
    openInSidebar: (uid) => window.roamAlphaAPI.ui.rightSidebar.addWindow({ window: { "block-uid": uid, type: "outline" } }),
    isCollapsed: (uid) => collapsedSet.has(uid), toggleCollapsed,
    foldAll: () => setCollapsedUids(stack.map((item) => item.id)),
    unfoldAll: () => setCollapsedUids([]),
  }}><Layout /></StackContext.Provider>;
};
