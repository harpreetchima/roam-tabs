import React from "react";
import { StackGeometry } from "./geometry";

export type PageItem = {
  id: string;
  title: string;
  blockUid: string;
  /** The page a block tab belongs to; undefined for page tabs. */
  pageUid?: string;
  pin: boolean;
};

export type ScrollMetrics = {
  scrollLeft: number;
  maxScroll: number;
  viewportWidth: number;
  trackWidth: number;
  scale: number;
  thumbWidth: number;
};

export type StackContextType = {
  stack: PageItem[];
  enabled: boolean;
  livePageIds: Set<string>;
  geometry: StackGeometry;
  metricsRef: React.MutableRefObject<ScrollMetrics>;
  minimapRef: React.RefObject<HTMLDivElement>;
  thumbRef: React.RefObject<HTMLDivElement>;
  scheduleMetrics: () => void;
  focusPage: (index: number) => void;
  containerRef: React.RefObject<HTMLDivElement>;
  handleScroll: () => void;
  focusedIndex: number;
  pageWidth: number;
  togglePin: (uid: string) => void;
  removeOtherTabs: (uid: string) => void;
  removeTabsToTheRightOf: (uid: string) => void;
  openInSidebar: (uid: string) => void;
  isCollapsed: (uid: string) => boolean;
  toggleCollapsed: (uid: string) => void;
  foldAll: () => void;
  unfoldAll: () => void;
};
