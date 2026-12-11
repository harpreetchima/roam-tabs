import type { CacheTab, Tab } from "../type";

export type PaneHistoryEntry = Pick<Tab, "uid" | "title" | "blockUid" | "pageUid"> & { isBlock: boolean };
export type Pane = {
  id: string;
  tabs: Tab[];
  activeUid?: string;
  fr: number;
  history: PaneHistoryEntry[];
  historyIndex: number;
};
export type Workspace = CacheTab & {
  version: 2;
  panes: Pane[];
  nativePaneId: string;
  focusedPaneId: string;
};
const HISTORY_LIMIT = 60;

export function activeTab(pane: Pane) { return pane.tabs.find(tab => tab.uid === pane.activeUid); }
export function paneById(state: Workspace, id = state.nativePaneId) { return state.panes.find(p => p.id === id); }

function cleanTab(raw: any): Tab | undefined {
  if (typeof raw?.uid !== "string" || !raw.uid) return;
  return {uid: raw.uid, blockUid: typeof raw.blockUid === "string" && raw.blockUid || raw.uid,
    pageUid: typeof raw.pageUid === "string" && raw.pageUid !== raw.uid && raw.pageUid || undefined,
    title: typeof raw.title === "string" ? raw.title : raw.uid, pin: raw.pin === true,
    ...(Number.isFinite(raw.scrollTop) ? {scrollTop: raw.scrollTop} : {})};
}

function entry(tab: Tab): PaneHistoryEntry {
  const {uid, blockUid, pageUid, title} = tab;
  return {uid, blockUid, pageUid, title, isBlock: !!pageUid || uid !== blockUid};
}

export function remember(pane: Pane): Pane {
  const tab = activeTab(pane);
  if (!tab) return pane;
  const last = pane.history[pane.historyIndex];
  if (last?.uid === tab.uid && last.blockUid === tab.blockUid) return pane;
  const history = [...pane.history.slice(0, pane.historyIndex + 1), entry(tab)].slice(-HISTORY_LIMIT);
  return {...pane, history, historyIndex: history.length - 1};
}

// The two legacy fields always refer to the native pane, including on Daily Notes.
export function mirror(panes: Pane[], focusedPaneId: string): Workspace {
  const native = panes[0];
  return {version: 2, panes, nativePaneId: native.id,
    focusedPaneId: panes.some(p => p.id === focusedPaneId) ? focusedPaneId : native.id,
    tabs: native.tabs, activeTab: activeTab(native)};
}

export function normalizeWorkspace(raw: any): Workspace {
  const sources: any[] = Array.isArray(raw?.panes) && raw.panes.length ? raw.panes : [
    {id: "native", tabs: raw?.tabs, activeUid: raw?.activeTab?.uid},
  ];
  const nativeId = raw?.nativePaneId && sources.some(s => s?.id === raw.nativePaneId) ? raw.nativePaneId : sources[0]?.id;
  const ids = new Set<string>();
  const panes = sources.map((source, index): Pane => {
    let id = typeof source?.id === "string" && source.id || `pane-${index}`;
    while (ids.has(id)) id += "-";
    ids.add(id);
    const tabs: Tab[] = [];
    const seen = new Set<string>();
    for (const item of Array.isArray(source?.tabs) ? source.tabs : []) {
      const tab = cleanTab(item);
      if (tab && !seen.has(tab.uid)) { tabs.push(tab); seen.add(tab.uid); }
    }
    const history: PaneHistoryEntry[] = [];
    const skipped = Math.max(0, (source?.history?.length || 0) - HISTORY_LIMIT);
    for (const item of Array.isArray(source?.history) ? source.history.slice(-HISTORY_LIMIT) : []) {
      const tab = cleanTab(item);
      if (tab) history.push(entry(tab));
    }
    const pane = {id, tabs, activeUid: seen.has(source?.activeUid) ? source.activeUid : id === nativeId ? undefined : tabs[0]?.uid,
      fr: Number.isFinite(source?.fr) && source.fr > 0 ? source.fr : 1, history,
      historyIndex: history.length ? Math.max(0, Math.min(history.length - 1,
        Number.isInteger(source?.historyIndex) ? source.historyIndex - skipped : history.length - 1)) : -1};
    return history.length ? pane : remember(pane);
  });
  // Older v2 layouts could have columns to the left of Roam's live native page.
  const nativeIndex = panes.findIndex(p => p.id === nativeId);
  if (nativeIndex > 0) panes.unshift(...panes.splice(nativeIndex, 1));
  return mirror(panes, raw?.focusedPaneId);
}

export function replacePane(state: Workspace, pane: Pane, focus = state.focusedPaneId) {
  return mirror(state.panes.map(p => p.id === pane.id ? pane : p), focus);
}

export type SplitSide = "left" | "right";

// A moved active tab yields to its right neighbor, or to its left neighbor at the end.
export function withoutTab(pane: Pane, index: number): Pane {
  const tabs = pane.tabs.filter((_, i) => i !== index);
  if (pane.activeUid !== pane.tabs[index].uid) return {...pane, tabs};
  return remember({...pane, tabs, activeUid: tabs[Math.min(index, tabs.length - 1)]?.uid});
}

export function splitPane(state: Workspace, targetPaneId: string, tab: Tab, side: SplitSide = "right"): Workspace {
  const target = paneById(state, targetPaneId);
  if (!target || (target === state.panes[0] && side === "left")) return state;
  const id = crypto.randomUUID();
  // An equal row gains another equal share. In a custom layout only the
  // target pane yields space, so its neighbors keep their proportions.
  const even = state.panes.every(p => p.fr === target.fr);
  const fr = even ? target.fr : target.fr / 2;
  const next = remember({id, tabs: [{...tab}], activeUid: tab.uid, fr, history: [], historyIndex: -1});
  const resized = {...target, fr};
  const pair = side === "left" ? [next, resized] : [resized, next];
  const panes = state.panes.flatMap(p => p === target ? pair : [p]);
  return mirror(panes, id);
}

export function withoutPane(state: Workspace, id: string): Workspace {
  const index = state.panes.findIndex(p => p.id === id);
  if (index < 0 || state.panes.length < 2) return state;
  const panes = state.panes.filter(p => p.id !== id);
  const adjacent = panes[Math.min(index, panes.length - 1)].id;
  return mirror(panes, adjacent);
}

// Restore the tab identity as well as its zoom. History can revisit a closed tab.
export function stepHistory(pane: Pane, delta: number): Pane {
  const historyIndex = pane.historyIndex + delta;
  const target = pane.history[historyIndex];
  if (!target) return pane;
  const {isBlock, ...saved} = target;
  const existing = pane.tabs.find(t => t.uid === saved.uid);
  const next = {...saved, pin: existing?.pin || false};
  const tabs = selectRouteTabs(pane, next, existing, false);
  return {...pane, tabs, activeUid: next.uid, historyIndex};
}

function selectRouteTabs(pane: Pane, next: Tab, existing: Tab | undefined, newTab: boolean) {
  if (existing) return pane.tabs.map(tab => tab.uid === existing.uid ? next : tab);
  const active = activeTab(pane);
  return newTab || !active || active.pin ? [...pane.tabs, next] : pane.tabs.map(t => t.uid === active.uid ? next : t);
}

export const ROUTE_FIELDS = "[:block/uid :node/title :block/string {:block/page [:block/uid :node/title]}]";

export type RouteOptions = {
  /** An explicit new-tab open: a block gets its own tab instead of zooming its page's tab. */
  newTab?: boolean;
  /** Auto Mode: an unpinned active tab is kept rather than replaced. */
  auto?: boolean;
  /** Select the target's existing tab without adding or changing tabs. */
  selectOnly?: boolean;
  /** False opens in the background: add a missing tab, leave selection and history alone. */
  focus?: boolean;
};

function routeTarget(uid: string, entity: any) {
  const isPage = typeof entity?.[":node/title"] === "string";
  const page = isPage ? entity : entity?.[":block/page"];
  const pageUid = page?.[":block/uid"];
  const title = page?.[":node/title"];
  if (!pageUid || typeof title !== "string") return;
  return {uid, isPage, pageUid: pageUid as string, title, text: entity[":block/string"]};
}

function freshTab(target: NonNullable<ReturnType<typeof routeTarget>>, dedicated: boolean): Tab {
  const {uid, pageUid, title, text} = target;
  return {uid: dedicated ? uid : pageUid, blockUid: uid, pageUid: dedicated ? pageUid : undefined,
    title: dedicated ? blockTabTitle(text, title) : title, pin: false};
}

/** The tab an explicit open creates for a route: blocks get a dedicated block tab. */
export function routeTab(uid: string, entity: any): Tab | undefined {
  const target = routeTarget(uid, entity);
  return target && freshTab(target, !target.isPage);
}

export function routedPane(pane: Pane, uid: string, entity: any,
  {newTab = false, auto = false, selectOnly = false, focus = true}: RouteOptions = {}): Pane {
  const target = routeTarget(uid, entity);
  if (!target) return pane;
  const exact = pane.tabs.find(t => t.uid === uid);
  const pageTab = pane.tabs.find(t => t.uid === target.pageUid);
  if (selectOnly) return {...pane, activeUid: (exact || pageTab)?.uid};
  const active = activeTab(pane);
  const dedicated = newTab && !target.isPage;
  const samePage = active && (active.pageUid || active.uid) === target.pageUid;
  const existing = exact || (!dedicated && ((!newTab && samePage && active) || pageTab)) || undefined;
  if (!focus) return existing ? pane : {...pane, tabs: [...pane.tabs, freshTab(target, dedicated)]};
  const next: Tab = existing
    ? {...existing, blockUid: uid, title: existing.pageUid ? existing.title : target.title}
    : freshTab(target, dedicated);
  return remember({...pane, tabs: selectRouteTabs(pane, next, existing, newTab || auto), activeUid: next.uid});
}

function blockTabTitle(text: unknown, pageTitle: string): string {
  const plain = typeof text === "string"
    ? text.replace(/\{\{\[\[(\w+)\]\]\}\}/g, "$1").replace(/\[\[|\]\]|\(\(|\)\)|\*\*|__|\^\^|~~/g, "").replace(/\s+/g, " ").trim()
    : "";
  if (!plain) return pageTitle;
  return plain.length > 60 ? `${plain.slice(0, 59)}…` : plain;
}
