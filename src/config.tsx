import React, { useEffect, useState } from "react";
import { Switch } from "@blueprintjs/core";
import { ClientConfig } from "./ClientConfig";
import type { CacheTab, Tab } from "./type";
import type { RoamExtensionAPI } from "roam-types";
import { renderHorizontalApp } from "./extension";
import { renderSplit, focusPaneElement, panesFit, splitVisible } from "./split/Layout";
import { activeTab as selected, paneById, mirror, normalizeWorkspace, relabel, remember, replacePane,
  ROUTE_FIELDS, routedPane, routeTab, splitPane, stepHistory, withoutPane, withoutTab, type Pane, type SplitSide, type Workspace } from "./split/model";
import type { LinkOpen } from "./links";
import { forgetPositions, nativeScrollTop, releaseForPromotion, restoreNative, restoreNativeScroll } from "./split/views";
import { cancelNewTabSearch, isSearchResultTarget, openNewTabSearch, trackSearchPicks, type SearchGesture } from "./split/search";
import { globalSwitchCommandOperator, renderSwitchCommand } from "./SwitchCommand";
import { resolveTabInsert, resolveTabMove, sameOrder, type Placement } from "./tabOrder";
import { syncTabContextMenu } from "./contextMenu";

const Keys = {
  Tabs: "Tabs", ClientConfig: "ClientConfig",
  ClientCanSaveConfig: "ClientCanSaveConfig",
  AutoFocusNewTab: "AutoFocusNewTab",
};

let API: RoamExtensionAPI;
let alive = false;
let state = normalizeWorkspace(null);
let preferences: Record<string, any> = {};
const preferenceListeners = new Set<() => void>();
let renderTimer: ReturnType<typeof setTimeout> | undefined;
let labelTimer: ReturnType<typeof setTimeout> | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let pendingSave: CacheTab | undefined;
let saveInFlight: Promise<void> | undefined;
const settingWrites = new Map<string, Promise<void>>();
let lastSaved = "";
let navigationVersion = 0;
let routeUid: string | undefined;
let initialRoute = true;
let pendingPaneFocus: string | undefined;
// Extension-initiated opens run one at a time. `queued` holds only the newest
// requested target (older unstarted requests are dropped), and `intent` keeps that
// target until Roam's committed route reaches it, so a route committed by an older
// open cannot replace the selection the user asked for last.
type Intent = { key: string; uid?: string; retried: boolean };
let intent: Intent | undefined;
let queued: { uid?: string } | undefined;
let openLoop: Promise<void> | undefined;
const issued = new Set<string>();
let flushOnStop: Promise<void> | undefined;
// A Search selection belongs to the pane focused when it was made. Roam still routes its
// native window first; a pick aimed at an embedded pane opens there instead, and the
// native window is put back on the route it showed (`restoring` swallows that return).
type SearchPick = { paneId: string; route?: string; hash: string; entry?: string; scrollTop?: number; modified: boolean; explicit: boolean; time: number };
type Restore = {
  pick: SearchPick; key: string; hash: string; redirected: string; until: number;
  /** A return has been issued, and whether its route has been reported since. */
  sent: boolean; returned: boolean;
  /** Returns issued so far, and whether the next must open the route through Roam's API. */
  attempts: number; direct: boolean;
  /** The user pressed or typed since the pick: a later redirected route is theirs. */
  acted: boolean;
  timer?: ReturnType<typeof setTimeout>;
};
const SEARCH_PICK_MS = 2500;
const SAME_ROUTE_MS = 350;
const RESTORE_MS = 2000;
const RETURN_CHECK_MS = 600;
const VERIFY_MS = 250;
const MAX_RETURNS = 3;
const FOCUS_HOLD_MS = 1500;
// Leaves room for Roam's own blur handling to save the block before labels are read.
const RELABEL_MS = 100;
let searchPick: SearchPick | undefined;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let restoring: Restore | undefined;
let focusHold: { paneId: string; until: number } | undefined;
let stopSearchPicks = () => {};
let identity = { uid: "", admin: false, key: "" };
const metrics = { renders: 0, writes: 0, navigations: 0, lookups: 0 };

function report(error: unknown) {
  console.error("[Tabs and Panels]", error);
}

function writeSetting(key: string, value: any) {
  const api = API;
  const previous = settingWrites.get(key) || Promise.resolve();
  const write = previous.then(async () => { await api.settings.set(key, value); }).catch(report);
  settingWrites.set(key, write);
  void write.then(() => { if (settingWrites.get(key) === write) settingWrites.delete(key); });
}

function readSavedState() {
  if (identity.admin) {
    return API.settings.get(identity.key) || API.settings.get(Keys.Tabs);
  }
  if (identity.uid && preferences[Keys.ClientCanSaveConfig]) {
    try {
      const saved = localStorage.getItem(identity.key);
      if (saved) return JSON.parse(saved);
    } catch (error) { report(error); }
  }
  return API.settings.get(Keys.ClientConfig);
}

function canPersist(): boolean {
  return !!identity.uid && (identity.admin || !!preferences[Keys.ClientCanSaveConfig]);
}

function scheduleSave() {
  if (!canPersist()) return;
  pendingSave = state;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  // localStorage is synchronous and cheap; write collaborator state immediately so a
  // fast refresh or tab close cannot drop it. Admin settings sync through Roam, so
  // those coalesce and are also flushed on pagehide and unload.
  if (!identity.admin) { writeLocalSnapshot(); return; }
  saveTimer = setTimeout(() => { saveTimer = undefined; void flushTabs().catch(report); }, 150);
}

function writeLocalSnapshot() {
  const snapshot = pendingSave;
  if (!snapshot || identity.admin) return;
  pendingSave = undefined;
  const serialized = JSON.stringify(snapshot);
  if (serialized === lastSaved) return;
  try {
    localStorage.setItem(identity.key, serialized);
    lastSaved = serialized;
    metrics.writes++;
  } catch (error) {
    if (!pendingSave) pendingSave = snapshot;
    report(error);
  }
}

function flushOnPageHide() {
  if (pendingSave) void flushTabs().catch(report);
}

export function flushTabs(): Promise<void> {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (saveInFlight) return saveInFlight;
  const api = API;
  const target = { ...identity };
  saveInFlight = (async () => {
    while (pendingSave) {
      const snapshot = pendingSave;
      pendingSave = undefined;
      const serialized = JSON.stringify(snapshot);
      if (serialized === lastSaved) continue;
      try {
        if (target.admin) await api.settings.set(target.key, snapshot);
        else localStorage.setItem(target.key, serialized);
        lastSaved = serialized;
        metrics.writes++;
      } catch (error) {
        // Keep the newest unsaved state for the next user action or orderly unload.
        if (!pendingSave) pendingSave = snapshot;
        throw error;
      }
    }
  })().finally(() => { saveInFlight = undefined; });
  return saveInFlight;
}

function renderAppForConfig() {
  if (!alive || renderTimer !== undefined) return;
  renderTimer = setTimeout(() => {
    renderTimer = undefined;
    if (!alive) return;
    syncTabContextMenu(state.panes.flatMap(p => p.tabs.map(t => JSON.stringify([p.id, t.uid]))));
    renderSplit(state);
    renderHorizontalApp(state.tabs, state.activeTab, state.nativePaneId);
    // After renderSplit, so the switcher follows the pane palette commands act on.
    const pane = commandPane();
    renderSwitchCommand(pane.tabs, selected(pane), pane.id);
    if (pendingPaneFocus === state.focusedPaneId) focusPaneElement(pendingPaneFocus);
    pendingPaneFocus = undefined;
    metrics.renders++;
  }, 0);
}

function commit(next: Workspace) {
  if (!alive) return;
  if (next === state) return;
  if (next.focusedPaneId !== state.focusedPaneId) cancelNewTabSearch();
  state = next;
  scheduleSave();
  renderAppForConfig();
}

// Tab labels catch up with edits whenever a block editor is left, not keystroke by
// keystroke. Every tab is read again, so edits made in the sidebar or another pane
// (or a page rename) are picked up too.
function onEditorLeft(event: FocusEvent) {
  if (!alive || !(event.target instanceof HTMLTextAreaElement)) return;
  clearTimeout(labelTimer);
  labelTimer = setTimeout(refreshLabels, RELABEL_MS);
}

function refreshLabels() {
  labelTimer = undefined;
  if (!alive) return;
  const panes = state.panes.map(pane => relabel(pane, pullRoute));
  if (panes.some((pane, index) => pane !== state.panes[index])) commit(mirror(panes, state.focusedPaneId));
}

function setPreference(key: string, value: any) {
  if (!alive || preferences[key] === value) return;
  preferences[key] = value;
  writeSetting(key, value);
  preferenceListeners.forEach(listener => listener());
  renderAppForConfig();
}

// Roam's built-in switch shows an unset setting as off. This one shows the effective
// value (on until turned off) for admins and collaborators alike, and follows the
// palette toggle while the settings panel is open.
function AutoFocusSwitch() {
  const [checked, setChecked] = useState(isAutoFocusNewTab);
  useEffect(() => {
    const sync = () => setChecked(isAutoFocusNewTab());
    preferenceListeners.add(sync);
    return () => { preferenceListeners.delete(sync); };
  }, []);
  return <Switch checked={checked} aria-label="Auto-Focus New Tabs"
    onChange={event => setPreference(Keys.AutoFocusNewTab, event.currentTarget.checked)} />;
}

export function initConfig(extensionAPI: RoamExtensionAPI) {
  API = extensionAPI;
  alive = true;
  navigationVersion++;
  routeUid = undefined;
  initialRoute = true;
  resetNavigationQueue();
  resetSearchRouting();
  stopSearchPicks();
  stopSearchPicks = trackSearchPicks(onSearchPick, onSearchOther);
  preferences = {};
  for (const key of Object.values(Keys)) preferences[key] = API.settings.get(key);
  const user = (window.roamAlphaAPI as any).user;
  const uid = user?.uid?.() || "";
  const admin = user?.isAdmin?.() ?? false;
  identity = { uid, admin, key: `${admin ? Keys.Tabs : Keys.ClientConfig}-${uid}` };
  const saved = readSavedState();
  state = normalizeWorkspace(saved);
  lastSaved = JSON.stringify(saved);
  pendingSave = undefined;
  flushOnStop = undefined;
  if (saved && (saved.version !== 2 || saved.panes?.[0]?.id !== state.nativePaneId)) scheduleSave();
  window.addEventListener("pagehide", flushOnPageHide);
  window.addEventListener("beforeunload", flushOnPageHide);
  document.addEventListener("focusout", onEditorLeft, true);
  for (const key of Object.keys(metrics) as (keyof typeof metrics)[]) metrics[key] = 0;

  const add = (label: string, callback: () => void) => API.ui.commandPalette.addCommand({
    label, callback: () => { if (alive) callback(); },
  });
  add("Tabs and Panels: Toggle Auto-Focus New Tabs", () => setPreference(Keys.AutoFocusNewTab, !isAutoFocusNewTab()));
  add("Tabs and Panels: Switch Tab...", () => globalSwitchCommandOperator.open());
  add("Tabs and Panels: Split Right", () => splitRight(commandPane().id));
  add("Tabs and Panels: Close Current Panel", () => closePane(commandPane().id));
  add("Tabs and Panels: Focus Next Panel", () => cyclePane(1));
  add("Tabs and Panels: Focus Previous Panel", () => cyclePane(-1));
  add("Tabs and Panels: Close Current Tab", () => { const p = commandPane(); if (p.activeUid) removeTab(p.activeUid, p.id); });
  add("Tabs and Panels: Close Other Tabs", () => { const p = commandPane(); if (p.activeUid) removeOtherTabs(p.activeUid, p.id); });
  add("Tabs and Panels: Close to the Right", () => { const p = commandPane(); if (p.activeUid) removeTabsToTheRightOf(p.activeUid, p.id); });
  add("Tabs and Panels: Pin", () => { const p = commandPane(); if (p.activeUid) toggleTabPin(p.activeUid, p.id); });

  API.settings.panel.create({
    tabTitle: "Tabs and Panels",
    settings: [
      { id: Keys.AutoFocusNewTab, name: "Auto-Focus New Tabs",
        description: "Switch to a tab opened with Ctrl/Cmd+click or middle-click. Turn off to open it in the background.",
        action: { type: "reactComponent", component: AutoFocusSwitch } },
      ...(admin ? [
        { id: "Client", name: "Initial Tabs for Visitors", description: "Set initial tabs for collaborators and visitors",
          action: { type: "reactComponent" as const, component: () => <ClientConfig
            selected={normalizeWorkspace(API.settings.get(Keys.ClientConfig)).tabs.map(tab => ({value: tab.uid, label: tab.title}))}
            onSave={pages => {
              const tabs = pages.map(page => ({uid: page.value, blockUid: page.value, title: page.label, pin: false}));
              writeSetting(Keys.ClientConfig, normalizeWorkspace({tabs}));
            }} /> } },
        { id: Keys.ClientCanSaveConfig, name: "Collaborator Tabs", description: "Allow collaborators to keep their tabs in this browser.",
          action: { type: "switch" as const, onChange: (event: {target: {checked: boolean}}) => setPreference(Keys.ClientCanSaveConfig, event.target.checked) } },
      ] : []),
    ],
  });
  renderAppForConfig();
  if (process.env.NODE_ENV === "development") {
    (window as any).__roamTabsDebug = {
      snapshot: () => ({...metrics, tabs: state.tabs.length, active: !!state.activeTab, pendingSave: !!pendingSave}),
      getState: () => JSON.parse(JSON.stringify(state)),
      getPreferences: () => ({...preferences}),
      navigation: () => ({route: routeUid, intent: intent && {...intent}, queued: !!queued, running: !!openLoop}),
      setState: (next: CacheTab) => { navigationVersion++; commit(normalizeWorkspace(next)); },
      setPreference, flush: flushTabs,
    };
  }
}

function resetNavigationQueue() {
  intent = undefined;
  queued = undefined;
  issued.clear();
}

function resetSearchRouting() {
  clearSearchPick();
  endRestore();
  focusHold = undefined;
}

export function stopConfig() {
  const wasAlive = alive;
  alive = false;
  navigationVersion++;
  resetNavigationQueue();
  stopSearchPicks();
  stopSearchPicks = () => {};
  resetSearchRouting();
  pendingPaneFocus = undefined;
  preferenceListeners.clear();
  clearTimeout(renderTimer);
  renderTimer = undefined;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  window.removeEventListener("pagehide", flushOnPageHide);
  window.removeEventListener("beforeunload", flushOnPageHide);
  document.removeEventListener("focusout", onEditorLeft, true);
  clearTimeout(labelTimer);
  labelTimer = undefined;
  // Start the settings write now, before later disposers await native view teardown.
  if (wasAlive) flushOnStop = flushTabs().catch(report);
  delete (window as any).__roamTabsDebug;
}

export async function disposeConfig() {
  stopConfig();
  await Promise.all([flushOnStop, flushTabs(), ...settingWrites.values()]);
}

export function loadTabsFromSettings(): Workspace { return state; }
/** Explicit new-tab opens select the new tab unless this is turned off. Default on. */
export function isAutoFocusNewTab(): boolean { return preferences[Keys.AutoFocusNewTab] !== false; }
export function isClientCanSaveConfig(): boolean { return !!preferences[Keys.ClientCanSaveConfig]; }

export function saveAndRefreshTabs(tabs: Tab[], activeTab?: Tab) {
  const native = paneById(state);
  commit(replacePane(state, remember({...native, tabs: normalizeWorkspace({tabs}).tabs, activeUid: activeTab?.uid})));
}
export function saveTabsToSettings(tabs: Tab[], activeTab?: Tab) { saveAndRefreshTabs(tabs, activeTab); }

const keyOf = (uid?: string) => uid ?? "";

function openTarget(uid?: string) {
  if (!alive) return;
  const key = keyOf(uid);
  if (openLoop) {
    if (intent?.key === key) return;
  } else if (keyOf(routeUid) === key) {
    // Roam already shows it; any older intent is now obsolete.
    resetNavigationQueue();
    return;
  }
  intent = {key, uid, retried: false};
  queued = {uid};
  metrics.navigations++;
  runOpenQueue();
}

function runOpenQueue() {
  if (openLoop) return;
  openLoop = (async () => {
    while (alive && queued) {
      const {uid} = queued;
      queued = undefined;
      const key = keyOf(uid);
      issued.add(key);
      try {
        if (uid) await window.roamAlphaAPI.ui.mainWindow.openBlock({block: {uid}});
        else await window.roamAlphaAPI.ui.mainWindow.openDailyNotes();
      } catch (error) {
        report(error);
        if (alive && !queued && intent?.key === key) {
          // The optimistic selection never reached Roam; show what Roam shows.
          resetNavigationQueue();
          void adoptRoute(routeUid, {newTab: false, selectOnly: true});
        }
      }
    }
  })().finally(() => { openLoop = undefined; });
}

function commandPane() {
  return paneById(state, splitVisible() ? state.focusedPaneId : state.nativePaneId);
}

export function markPane(id: string, fromFocus = false) {
  if (focusHold) {
    // Roam may focus an editor in its native window while that window still shows a
    // route that Search sent to another pane. Only a press or command moves focus then.
    if (fromFocus && id !== focusHold.paneId && performance.now() < focusHold.until) return;
    if (!fromFocus) focusHold = undefined;
  }
  if (state.focusedPaneId !== id && paneById(state, id)) commit({...state, focusedPaneId: id});
}
export function newTabInPane(id: string) {
  markPane(id);
  onSearchOther();
  openNewTabSearch(id);
}
export function paneIsFocused(id: string) { return alive && state.focusedPaneId === id; }

function cyclePane(direction: number) {
  if (!splitVisible()) return;
  const i = state.panes.findIndex(p => p.id === state.focusedPaneId);
  const pane = state.panes[(i + state.panes.length + direction) % state.panes.length];
  markPane(pane.id);
  focusPaneElement(pane.id);
}

export function splitRight(id = state.nativePaneId, uid?: string) {
  const source = paneById(state, id);
  if (!source) return;
  let tab = uid ? source.tabs.find(t => t.uid === uid) : selected(source);
  if (!tab && !uid) {
    // Daily Notes is a log in the native window. Only embed today's page if it exists.
    const daily = window.roamAlphaAPI.util.dateToPageUid(new Date());
    const title = window.roamAlphaAPI.data.pull("[:node/title]", [":block/uid", daily])?.[":node/title"];
    if (typeof title === "string") tab = {uid: daily, blockUid: daily, title, pin: false};
  }
  if (tab) openPane(source, tab);
}

function openPane(source: Pane, tab: Tab) {
  const next = splitPane(state, source.id, tab);
  pendingPaneFocus = next.focusedPaneId;
  commit(next);
}

export function canSplitAtEdge() {
  return alive && panesFit(state.panes.length + 1);
}

export function splitTabAtEdge(fromPaneId: string, uid: string, targetPaneId: string, side: SplitSide) {
  const source = paneById(state, fromPaneId);
  const index = source?.tabs.findIndex(t => t.uid === uid) ?? -1;
  if (index < 0 || !canSplitAtEdge()) return;
  // Keep the source pane alive when tearing off its only tab. Pin and zoom travel with the tab.
  const base = source.tabs.length === 1 ? state : replacePane(state, withoutTab(source, index));
  const next = splitPane(base, targetPaneId, source.tabs[index], side);
  if (next === base) return;
  const navigate = next.activeTab?.uid !== state.activeTab?.uid;
  if (navigate) navigationVersion++;
  pendingPaneFocus = next.focusedPaneId;
  commit(next);
  if (navigate) openTarget(next.activeTab?.blockUid);
}

export function closePane(id: string) {
  if (!alive || state.panes.length < 2 || !paneById(state, id)) return;
  finishPaneRemoval(withoutPane(state, id));
}

function finishPaneRemoval(next: Workspace, navigate = false) {
  const promotion = next.nativePaneId !== state.nativePaneId;
  const target = next.activeTab;
  const transfer = promotion ? releaseForPromotion(next.nativePaneId, target?.blockUid) : undefined;
  if (promotion || navigate) navigationVersion++;
  const version = navigationVersion;
  pendingPaneFocus = next.focusedPaneId;
  commit(next);
  forgetPositions(next.panes.map(p => p.id));
  if (promotion) {
    // Do not navigate while the same Roam editor is still mounted in its old window.
    void Promise.resolve(transfer.released).then(() => {
      if (!alive || navigationVersion !== version || state.nativePaneId !== next.nativePaneId) return;
      openTarget(target?.blockUid);
      restoreNative(transfer.position, target, () => paneIsFocused(next.nativePaneId));
    }).catch(report);
  } else if (navigate) openTarget(target?.blockUid);
}

export function setPaneWidths(ids: string[], widths: number[]) {
  if (state.panes.length !== ids.length || state.panes.some((p, i) => p.id !== ids[i])) return;
  commit(mirror(state.panes.map((p, i) => ({...p, fr: widths[i]})), state.focusedPaneId));
}

export function navigateEmbedded(id: string, uid: string, how: LinkOpen) {
  if (id !== state.nativePaneId) openLink(id, uid, how, true);
}

/**
 * A link opened outside embedded panes belongs to the native pane, except Search
 * results and left-sidebar links, which target the currently focused pane.
 */
export function openNativeLink(uid: string, how: LinkOpen, target?: Element) {
  const fromSearch = !!target && isSearchResultTarget(target);
  const fromSidebar = !!target && !!target.closest(".roam-sidebar-container");
  const paneId = (fromSearch || fromSidebar) ? commandPane().id : state.nativePaneId;
  const handled = openLink(paneId, uid, how, false);
  // Dismiss the search box when we intercepted a Search result directly.
  if (handled && fromSearch && (how !== "tab" || isAutoFocusNewTab()) && document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  return handled;
}

/**
 * Opens a link clicked in pane `id`: in its current tab, in a new tab (selected
 * only with Auto-Focus New Tabs on), or in a new pane to its right. Without room
 * for another pane, the link opens in a focused new tab. Returns false when Roam
 * handles a plain native click or the target cannot be resolved.
 */
function openLink(id: string, uid: string, how: LinkOpen, swallowOnMiss: boolean): boolean {
  const pane = paneById(state, id);
  const native = id === state.nativePaneId;
  if (!alive || !pane || (native && how === "current")) return false;
  let entity: any;
  try {
    entity = window.roamAlphaAPI.data.pull(ROUTE_FIELDS, [":block/uid", uid]);
  } catch (error) {
    report(error);
    return swallowOnMiss;
  }
  const tab = routeTab(uid, entity);
  if (!tab) return swallowOnMiss;
  clearSearchPick();
  let forceFocus = false;
  if (how === "panel") {
    if (panesFit(state.panes.length + 1)) { openPane(pane, tab); return true; }
    how = "tab";
    forceFocus = true;
  }
  const focus = how === "current" || forceFocus || isAutoFocusNewTab();
  const next = routedPane(pane, uid, entity, {newTab: how === "tab", focus});
  if (native && focus) {
    navigationVersion++;
    commit(replacePane(state, next, id));
    openTarget(selected(next)?.blockUid);
  } else if (next !== pane) {
    // Background tabs leave Roam's main window and the pane's view where they are.
    commit(replacePane(state, next, focus ? id : state.focusedPaneId));
  }
  return true;
}

export function paneHistory(id: string, delta: number) {
  const p = paneById(state, id);
  if (!alive || !p || id === state.nativePaneId) return;
  const stepped = stepHistory(p, delta);
  const next = stepped === p ? p : relabel(stepped, pullRoute);
  // At either end of its history the pane stays put, but the press still focuses it.
  if (next !== p || state.focusedPaneId !== id) commit(replacePane(state, next, id));
}

/**
 * The embedded pane a mouse Back/Forward press steps: `pointed` (the pane under the
 * pointer), else the focused pane. Undefined leaves the press to the browser, which
 * moves Roam's native window.
 */
export function paneHistoryTarget(pointed = state.focusedPaneId) {
  if (!alive || !splitVisible()) return;
  return pointed !== state.nativePaneId && paneById(state, pointed) ? pointed : undefined;
}

function selectPane(pane: Pane, navigate = true) {
  const native = pane.id === state.nativePaneId;
  if (native && (navigate || state.activeTab?.uid !== pane.activeUid)) navigationVersion++;
  commit(replacePane(state, remember(pane), pane.id));
  if (native && navigate) openTarget(selected(pane)?.blockUid);
}

export function focusTab(uid: string, options: {paneId?: string} = {}) {
  const pane = paneById(state, options.paneId);
  const tab = pane?.tabs.find(t => t.uid === uid);
  if (!alive || !tab) return;
  if (pane.activeUid === uid && (pane.id !== state.nativePaneId ||
      (!intent && routeUid === tab.blockUid))) { markPane(pane.id); return; }
  selectPane({...pane, activeUid: uid});
}
export function removeTab(uid: string, id = state.nativePaneId) {
  const pane = paneById(state, id);
  const index = pane?.tabs.findIndex(t => t.uid === uid) ?? -1;
  if (index < 0 || pane.tabs[index].pin) return;
  if (pane.tabs.length === 1 && state.panes.length > 1) { closePane(id); return; }
  const tabs = pane.tabs.filter(t => t.uid !== uid);
  const activeUid = pane.activeUid === uid ? tabs[Math.min(index, tabs.length - 1)]?.uid : pane.activeUid;
  selectPane({...pane, tabs, activeUid}, pane.activeUid === uid);
}
export function removeOtherTabs(uid: string, id = state.nativePaneId) {
  const pane = paneById(state, id);
  if (pane?.tabs.some(t => t.uid === uid)) selectPane({...pane, tabs: pane.tabs.filter(t => t.pin || t.uid === uid), activeUid: uid});
}
export function removeTabsToTheRightOf(uid: string, id = state.nativePaneId) {
  const pane = paneById(state, id);
  const index = pane?.tabs.findIndex(t => t.uid === uid) ?? -1;
  if (index < 0 || index + 1 >= pane.tabs.length) return;
  const tabs = pane.tabs.filter((t, i) => i <= index || t.pin);
  selectPane({...pane, tabs, activeUid: tabs.some(t => t.uid === pane.activeUid) ? pane.activeUid : uid});
}
export function hasTabsToTheRightOf(uid: string, id = state.nativePaneId) {
  const tabs = paneById(state, id)?.tabs || [];
  const index = tabs.findIndex(t => t.uid === uid);
  return index >= 0 && index + 1 < tabs.length;
}
export function toggleTabPin(uid: string, id = state.nativePaneId) {
  const pane = paneById(state, id);
  if (!pane) return;
  const tabs = pane.tabs.map(t => t.uid === uid ? {...t, pin: !t.pin} : t);
  commit(replacePane(state, {...pane, tabs: [...tabs.filter(t => t.pin), ...tabs.filter(t => !t.pin)]}));
}
export function moveTab(draggedUid: string, targetUid: string, placement: Placement, expectedOrder?: readonly string[], id = state.nativePaneId): boolean {
  const pane = paneById(state, id);
  if (!alive || !pane || (expectedOrder && !sameOrder(pane.tabs, expectedOrder))) return false;
  const tabs = resolveTabMove(pane.tabs, draggedUid, targetUid, placement);
  if (!tabs) return false;
  commit(replacePane(state, {...pane, tabs}));
  return true;
}
export function transferTab(fromPaneId: string, draggedUid: string, toPaneId: string, targetUid?: string, placement: Placement = "after"): boolean {
  if (fromPaneId === toPaneId) return targetUid ? moveTab(draggedUid, targetUid, placement, undefined, toPaneId) : false;
  const source = paneById(state, fromPaneId);
  const dest = paneById(state, toPaneId);
  const sourceIndex = source?.tabs.findIndex(t => t.uid === draggedUid) ?? -1;
  if (!alive || !source || !dest || sourceIndex < 0) return false;
  const moved = source.tabs[sourceIndex];
  const existing = dest.tabs.find(t => t.uid === draggedUid);
  const merged: Tab = existing ? {...existing, ...moved, pin: existing.pin || moved.pin} : {...moved};
  const nextDest = remember({...dest, tabs: resolveTabInsert(dest.tabs, merged, targetUid, placement), activeUid: merged.uid});
  const destIsNative = toPaneId === state.nativePaneId;
  if (source.tabs.length === 1) {
    const next = replacePane(withoutPane(state, fromPaneId), nextDest, toPaneId);
    finishPaneRemoval(next, destIsNative);
    return true;
  }
  const sourceActiveChanged = source.activeUid === draggedUid;
  const nextSource = withoutTab(source, sourceIndex);
  const sourceIsNative = fromPaneId === state.nativePaneId;
  const panes = state.panes.map(p => p.id === fromPaneId ? nextSource : p.id === toPaneId ? nextDest : p);
  const next = mirror(panes, toPaneId);
  if (destIsNative || (sourceIsNative && sourceActiveChanged)) navigationVersion++;
  commit(next);
  if (destIsNative) openTarget(merged.blockUid);
  else if (sourceIsNative && sourceActiveChanged) openTarget(selected(nextSource)?.blockUid);
  return true;
}

export async function handleNavigation(uid: string | undefined, newTab = false) {
  if (!alive) return;
  const restoredRoute = initialRoute && uid === state.activeTab?.blockUid;
  initialRoute = false;
  routeUid = uid;
  const key = keyOf(uid);
  if (restoring) {
    const restore = restoring;
    if (performance.now() < restore.until) {
      // The native window is back where it was before Search; its pane never changed.
      // Stay armed for the rest of the window: Roam can still report the Search route
      // again (a new page settling), and its view is checked against the URL.
      if (key === restore.key) { returned(restore); return; }
      if (key === restore.redirected) {
        // Roam repeating its own route before the return lands changes nothing. After
        // it lands, the same route without a user gesture is a late follow-up from
        // the Search handler: send the native window back again.
        if (!restore.returned) return;
        if (!restore.acted) { restore.returned = false; scheduleReturn(restore, 0); return; }
      }
    }
    endRestore();
  }
  if (intent) {
    if (intent.key === key) {
      resetNavigationQueue();
      if ((state.activeTab?.blockUid || undefined) === uid) return;
    } else if (issued.has(key) && (openLoop || queued || !intent.retried)) {
      // An older extension open committed after a newer request. Keep the newer
      // selection; if nothing is still running toward it, request it once more.
      // (After that one retry, the route Roam actually shows wins.)
      if (!openLoop && !queued) {
        intent.retried = true;
        queued = {uid: intent.uid};
        runOpenQueue();
      }
      return;
    } else {
      // A navigation the extension did not request (link, back button) wins.
      resetNavigationQueue();
    }
  }
  cancelNewTabSearch();
  const pick = takeSearchPick();
  const modified = newTab || !!pick?.modified;
  if (pick && uid && (pick.explicit || pick.paneId !== state.nativePaneId || (modified && !isAutoFocusNewTab()))) {
    return routeSearch(pick, uid, pick.explicit || modified);
  }
  return adoptNative(uid, modified, restoredRoute);
}

async function adoptNative(uid: string | undefined, newTab: boolean, restoredRoute = false) {
  if (!restoredRoute) markPane(state.nativePaneId);
  globalSwitchCommandOperator.close();
  await adoptRoute(uid, {newTab, selectOnly: false});
}

function canRouteToPane(id: string) {
  return alive && splitVisible() && id !== state.nativePaneId && !!paneById(state, id);
}

function pullRoute(uid: string) {
  try {
    return window.roamAlphaAPI.data.pull(ROUTE_FIELDS, [":block/uid", uid]);
  } catch (error) { report(error); }
}

function clearSearchPick() {
  searchPick = undefined;
  clearTimeout(searchTimer);
  searchTimer = undefined;
}

function takeSearchPick() {
  const pick = searchPick;
  clearSearchPick();
  return pick && performance.now() - pick.time < SEARCH_PICK_MS ? pick : undefined;
}

// Any other press or key: a stale pick cannot claim a later route, and a route that
// follows the user's own input is never undone as a Search follow-up.
function onSearchOther() {
  clearSearchPick();
  if (restoring) restoring.acted = true;
}

function onSearchPick({modified, texts, newTabPane, blockUid}: SearchGesture) {
  clearSearchPick();
  if (restoring) restoring.acted = true;
  if (!alive) return;
  // Capture the target now: Roam can focus an editor in its native window before the
  // route event arrives.
  const paneId = newTabPane ?? (canRouteToPane(state.focusedPaneId) ? state.focusedPaneId : state.nativePaneId);
  const embedded = paneId !== state.nativePaneId;
  const keepNative = embedded || (modified && !isAutoFocusNewTab());
  const pick: SearchPick = {paneId, route: routeUid, hash: location.hash, entry: navigationApi()?.currentEntry?.key,
    modified, explicit: !!newTabPane, time: performance.now(), scrollTop: keepNative ? nativeScrollTop() : undefined};
  searchPick = pick;
  // Choosing the page Roam already shows natively changes no route, so no route event
  // will claim the pick. Recognize that result by its title and route it here instead.
  const route = pick.route;
  if ((!embedded && !newTabPane) || !route || intent) return;
  const title = pullRoute(route)?.[":node/title"];
  if (blockUid !== route && (typeof title !== "string" || !texts.includes(title))) return;
  searchTimer = setTimeout(() => {
    searchTimer = undefined;
    if (searchPick !== pick || intent || routeUid !== route) return;
    clearSearchPick();
    void routeSearch(pick, route, pick.explicit || modified).catch(report);
  }, SAME_ROUTE_MS);
}

async function routeSearch(pick: SearchPick, uid: string, newTab: boolean) {
  // Roam can focus an editor in its native window (a new page's first block) while the
  // graph catches up below; that must not take focus from the pane Search targets.
  if (pick.paneId !== state.nativePaneId) holdFocus(pick.paneId);
  const load = () => {
    const entity = pullRoute(uid);
    return routeTab(uid, entity) ? entity : undefined;
  };
  let entity = load();
  // A page created from Search can reach the route just before the graph has it.
  for (let tries = 0; !entity && tries < 10; tries++) {
    await new Promise(resolve => setTimeout(resolve, 100));
    if (!alive || routeUid !== uid) return;
    entity = load();
  }
  const pane = paneById(state, pick.paneId);
  const native = pick.paneId === state.nativePaneId;
  if (!entity || !pane || (!native && !canRouteToPane(pane.id))) return adoptNative(uid, newTab);
  const focus = pick.explicit || !newTab || isAutoFocusNewTab();
  const next = routedPane(pane, uid, entity, {newTab, focus});
  globalSwitchCommandOperator.close();
  if (next !== pane) commit(replacePane(state, next, pane.id));
  else markPane(pane.id);
  if (!native) holdFocus(pane.id);
  if (!native || !focus) restoreNativeRoute(pick, uid);
}

function holdFocus(paneId: string) {
  focusHold = {paneId, until: performance.now() + FOCUS_HOLD_MS};
}

function endRestore() {
  clearTimeout(restoring?.timer);
  restoring = undefined;
}

function hashOf(url: string | null | undefined) {
  const at = url ? url.indexOf("#") : -1;
  return at < 0 ? "" : url.slice(at);
}
const DAILY_NOTES_HASH = /^#\/app\/[^/?]+\/?$/;

// Return Roam's native window to the exact route it showed before the Search pick
// (Daily Notes, All Pages or a page). Rewriting the URL is not enough: after a
// `location.replace` the URL named the old route while Roam's window kept showing the
// Search result. The return is a history traversal, as with the Back button (which
// also keeps the result out of the native Back stack), or Roam's mainWindow API when
// the previous entry is not the old route or the traversal does not take.
function restoreNativeRoute(pick: SearchPick, redirected: string) {
  endRestore();
  // A pick of the page the native window shows left that window where it was.
  if (keyOf(redirected) === keyOf(pick.route) || location.hash === pick.hash) return;
  if (!pick.hash) {
    // Replacing with a fragment-less URL would reload the app (Roam always has a route).
    navigationVersion++;
    openTarget(pick.route);
    return;
  }
  const restore: Restore = {pick, key: keyOf(pick.route), hash: pick.hash, redirected: keyOf(redirected),
    until: performance.now() + RESTORE_MS, sent: false, returned: false, attempts: 0, direct: false, acted: false};
  restoring = restore;
  // The route event can fire inside Roam's own pushState and its Search handler may
  // still be running; return only after both finish.
  scheduleReturn(restore, 0);
}

function scheduleReturn(restore: Restore, delay: number) {
  clearTimeout(restore.timer);
  restore.timer = setTimeout(() => {
    restore.timer = undefined;
    sendReturn(restore);
  }, delay);
}

function sendReturn(restore: Restore) {
  if (!alive || restoring !== restore) return;
  if (location.hash === restore.hash && !restore.direct) { returned(restore); return; }
  if (restore.attempts >= MAX_RETURNS) { endRestore(); return; }
  restore.attempts++;
  restore.sent = true;
  restore.returned = false;
  restore.until = performance.now() + RESTORE_MS;
  const {pick} = restore;
  if (!restore.acted && state.focusedPaneId === pick.paneId && pick.paneId !== state.nativePaneId) holdFocus(pick.paneId);
  try {
    if (!restore.direct && backReturns(restore)) history.back();
    else void openNative(restore).catch(error => { if (restoring === restore) endRestore(); report(error); });
  } catch (error) {
    endRestore();
    report(error);
    return;
  }
  const tab = state.activeTab;
  if (pick.scrollTop !== undefined) {
    if (pick.route && tab?.blockUid === pick.route) restoreNative({top: pick.scrollTop}, tab, () => false);
    else restoreNativeScroll(pick.scrollTop, restore.hash);
  }
  // A traversal that does not reach the old route (or no route event at all) falls
  // back to opening it through Roam's API.
  restore.timer = setTimeout(() => {
    restore.timer = undefined;
    if (!alive || restoring !== restore || restore.returned) return;
    if (location.hash === restore.hash) { returned(restore); return; }
    restore.direct = true;
    sendReturn(restore);
  }, RETURN_CHECK_MS);
}

function navigationApi(): {currentEntry?: any; entries?: () => any[]} | undefined {
  return (window as Window & {navigation?: any}).navigation;
}

// Whether Back lands, within this document, on the very entry the native window showed
// at the pick. Without the Navigation API that entry is unknown, so Back is not used.
function backReturns({pick}: Restore) {
  const navigation = navigationApi();
  const current = navigation?.currentEntry;
  if (!pick.entry || !current || !(current.index > 0) || typeof navigation.entries !== "function") return false;
  const previous = navigation.entries()[current.index - 1];
  return previous?.key === pick.entry && previous.sameDocument !== false &&
    hashOf(previous.url) === pick.hash && hashOf(current.url) === location.hash;
}

async function openNative(restore: Restore) {
  const {pick} = restore;
  const main = window.roamAlphaAPI.ui.mainWindow;
  if (pick.route) await main.openBlock({block: {uid: pick.route}});
  else if (DAILY_NOTES_HASH.test(restore.hash)) await main.openDailyNotes();
  // Other global routes (All Pages, Graph Overview) have no API; the URL is all there is.
  else location.replace(location.href.split("#")[0] + restore.hash);
}

// The URL is back on the old route. Confirm Roam's window followed it; if Roam still
// reports the Search result there, open the old route through its API.
function returned(restore: Restore) {
  restore.returned = true;
  clearTimeout(restore.timer);
  restore.timer = setTimeout(() => {
    restore.timer = undefined;
    if (!alive || restoring !== restore || !restore.returned) return;
    void Promise.resolve(window.roamAlphaAPI.ui.mainWindow.getOpenPageOrBlockUid?.()).then(shown => {
      if (!alive || restoring !== restore || !restore.returned || keyOf(routeUid) !== restore.key) return;
      if (shown !== restore.redirected) return;
      restore.direct = true;
      sendReturn(restore);
    }).catch(report);
  }, VERIFY_MS);
}

async function adoptRoute(uid: string | undefined, options: {newTab: boolean; selectOnly: boolean}) {
  if (!alive) return;
  const version = ++navigationVersion;
  const id = state.nativePaneId;
  if (!uid) {
    const native = paneById(state);
    if (native.activeUid) commit(replacePane(state, {...native, activeUid: undefined}));
    return;
  }
  try {
    metrics.lookups++;
    const entity = await (window.roamAlphaAPI.data.async as any).pull(ROUTE_FIELDS, [":block/uid", uid]);
    if (!alive || version !== navigationVersion || state.nativePaneId !== id) return;
    const pane = paneById(state);
    commit(replacePane(state, routedPane(pane, uid, entity,
      {newTab: options.newTab, selectOnly: options.selectOnly})));
  } catch (error) {
    if (alive && version === navigationVersion) report(error);
  }
}
