import React from "react";
import { ClientConfig } from "./ClientConfig";
import type { CacheTab, Tab } from "./type";
import type { RoamExtensionAPI } from "roam-types";
import { renderApp } from "./stack";
import { renderHorizontalApp } from "./extension";
import { globalSwitchCommandOperator, renderSwitchCommand } from "./SwitchCommand";
import { unwatchAllRoamSections, watchAllRoamSections } from "./hooks/useRememberLastEditedBlock";
import { resolveTabMove, sameOrder, type Placement } from "./tabOrder";
import { syncTabContextMenu } from "./contextMenu";

const Keys = {
  Auto: "Auto", Tabs: "Tabs", ClientConfig: "ClientConfig",
  ClientCanSaveConfig: "ClientCanSaveConfig", TabMode: "TabMode",
  StackPageWidth: "StackPageWidth", StackRememberLastEditedBlock: "StackRememberLastEditedBlock",
};

let API: RoamExtensionAPI;
let alive = false;
let state: CacheTab = { tabs: [], collapsedUids: [] };
let preferences: Record<string, any> = {};
let renderTimer: ReturnType<typeof setTimeout> | undefined;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let pendingSave: CacheTab | undefined;
let saveInFlight: Promise<void> | undefined;
const settingWrites = new Map<string, Promise<void>>();
let lastSaved = "";
let navigationVersion = 0;
let routeUid: string | undefined;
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
let identity = { uid: "", admin: false, key: "" };
const metrics = { renders: 0, writes: 0, navigations: 0, lookups: 0 };

function report(error: unknown) {
  console.error("[Roam Tabs]", error);
}

function writeSetting(key: string, value: any) {
  const api = API;
  const previous = settingWrites.get(key) || Promise.resolve();
  const write = previous.then(async () => { await api.settings.set(key, value); }).catch(report);
  settingWrites.set(key, write);
  void write.then(() => { if (settingWrites.get(key) === write) settingWrites.delete(key); });
}

function normalize(value: any): CacheTab {
  const seen = new Set<string>();
  const tabs: Tab[] = (Array.isArray(value?.tabs) ? value.tabs : [])
    .filter((tab: any) => {
      if (!tab || typeof tab.uid !== "string" || !tab.uid || seen.has(tab.uid)) return false;
      seen.add(tab.uid);
      return true;
    })
    .map((tab: Tab) => ({
      ...tab,
      title: typeof tab.title === "string" ? tab.title : tab.uid,
      blockUid: typeof tab.blockUid === "string" && tab.blockUid ? tab.blockUid : tab.uid,
      pageUid: typeof tab.pageUid === "string" && tab.pageUid && tab.pageUid !== tab.uid ? tab.pageUid : undefined,
      pin: tab.pin === true,
    }));
  const activeTab = tabs.find(tab => tab.uid === value?.activeTab?.uid);
  const collapsedUids = Array.from(new Set<string>(
    (Array.isArray(value?.collapsedUids) ? value.collapsedUids : [])
      .filter((uid: any) => typeof uid === "string" && seen.has(uid))
  ));
  return { tabs, ...(activeTab ? { activeTab } : {}), collapsedUids };
}

function readSavedState(): CacheTab {
  if (identity.admin) {
    return normalize(API.settings.get(identity.key) || API.settings.get(Keys.Tabs));
  }
  if (identity.uid && preferences[Keys.ClientCanSaveConfig]) {
    try {
      const saved = localStorage.getItem(identity.key);
      if (saved) return normalize(JSON.parse(saved));
    } catch (error) { report(error); }
  }
  return normalize(API.settings.get(Keys.ClientConfig));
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
    const { tabs, activeTab, collapsedUids } = state;
    const mode = getTabMode();
    document.querySelector(".roam-app")?.classList.toggle("roam-app-stack", mode === "stack");
    syncTabContextMenu(mode, tabs.map(tab => tab.uid));
    renderHorizontalApp(tabs, activeTab);
    renderApp(mode, tabs, activeTab, getStackPageWidth(), collapsedUids || []);
    renderSwitchCommand(tabs, activeTab);
    metrics.renders++;
  }, 0);
}

function commit(next: CacheTab) {
  if (!alive) return;
  const normalized = normalize(next);
  if (JSON.stringify(normalized) === JSON.stringify(state)) return;
  state = normalized;
  scheduleSave();
  renderAppForConfig();
}

function setPreference(key: string, value: any) {
  if (!alive || preferences[key] === value) return;
  const wasStack = isStackMode();
  preferences[key] = value;
  if (key === Keys.TabMode && wasStack && !isStackMode()) {
    // Stack cards select tabs without moving Roam's main window. Horizontal mode
    // shows the main window under the selected tab, so bring them back together.
    const tab = state.activeTab;
    navigationVersion++;
    openTarget(tab ? tab.blockUid || tab.uid : undefined);
  }
  writeSetting(key, value);
  if (key === Keys.StackRememberLastEditedBlock) {
    if (value) watchAllRoamSections();
    else unwatchAllRoamSections();
  }
  renderAppForConfig();
}

export function initConfig(extensionAPI: RoamExtensionAPI) {
  API = extensionAPI;
  alive = true;
  navigationVersion++;
  routeUid = undefined;
  resetNavigationQueue();
  preferences = {};
  for (const key of Object.values(Keys)) preferences[key] = API.settings.get(key);
  const user = (window.roamAlphaAPI as any).user;
  const uid = user?.uid?.() || "";
  const admin = user?.isAdmin?.() ?? false;
  identity = { uid, admin, key: `${admin ? Keys.Tabs : Keys.ClientConfig}-${uid}` };
  state = readSavedState();
  lastSaved = JSON.stringify(state);
  pendingSave = undefined;
  flushOnStop = undefined;
  window.addEventListener("pagehide", flushOnPageHide);
  window.addEventListener("beforeunload", flushOnPageHide);
  for (const key of Object.keys(metrics) as (keyof typeof metrics)[]) metrics[key] = 0;

  const add = (label: string, callback: () => void) => API.ui.commandPalette.addCommand({
    label, callback: () => { if (alive) callback(); },
  });
  add("Tabs: Change to Horizontal Mode", () => setPreference(Keys.TabMode, "horizontal"));
  add("Roam Tabs: Change to Stack Mode", () => setPreference(Keys.TabMode, "stack"));
  add("Roam Tabs: Toggle Auto Mode", () => setPreference(Keys.Auto, !isAutoOpenNewTab()));
  add("Roam Tabs: Switch Tab...", () => globalSwitchCommandOperator.open());
  add("Roam Tabs: Close Current Tab", () => { if (state.activeTab) removeTab(state.activeTab.uid); });
  add("Roam Tabs: Close Other Tabs", () => { if (state.activeTab) removeOtherTabs(state.activeTab.uid); });
  add("Roam Tabs: Close to the right", () => { if (state.activeTab) removeTabsToTheRightOf(state.activeTab.uid); });
  add("Roam Tabs: Pin", () => { if (state.activeTab) toggleTabPin(state.activeTab.uid); });

  API.settings.panel.create({
    tabTitle: "Tabs",
    settings: [
      { id: Keys.Auto, name: "Auto Mode", description: "Automatically open links in new tabs",
        action: { type: "switch", onChange: (event: {target: {checked: boolean}}) => setPreference(Keys.Auto, event.target.checked) } },
      { id: Keys.TabMode, name: "Tab Display Mode", description: "Horizontal tabs or stacked pages",
        action: { type: "select", items: ["horizontal", "stack"], onChange: (mode: string) => setPreference(Keys.TabMode, mode) } },
      { id: Keys.StackPageWidth, name: "Stack Page Width", description: "Width of an expanded stack page in pixels (default 650).",
        action: { type: "input", placeholder: "650", onChange: (event: {target: {value: string}}) => {
          const width = Number(event.target.value);
          if (Number.isFinite(width) && width >= 240 && width <= 5000) setPreference(Keys.StackPageWidth, width);
        } } },
      { id: Keys.StackRememberLastEditedBlock, name: "Remember Last Edited Block", description: "Highlight the last edited block when returning to a page.",
        action: { type: "switch", onChange: (event: {target: {checked: boolean}}) => setPreference(Keys.StackRememberLastEditedBlock, event.target.checked) } },
      ...(admin ? [
        { id: "Client", name: "Initial Tabs for Visitors", description: "Set initial tabs for collaborators and visitors",
          action: { type: "reactComponent" as const, component: () => <ClientConfig
            selected={normalize(API.settings.get(Keys.ClientConfig)).tabs.map(tab => ({value: tab.uid, label: tab.title}))}
            onSave={pages => {
              const tabs = pages.map(page => ({uid: page.value, blockUid: page.value, title: page.label, pin: false}));
              writeSetting(Keys.ClientConfig, {tabs});
            }} /> } },
        { id: Keys.ClientCanSaveConfig, name: "Collaborator Tabs", description: "Allow collaborators to keep their tabs in this browser.",
          action: { type: "switch" as const, onChange: (event: {target: {checked: boolean}}) => setPreference(Keys.ClientCanSaveConfig, event.target.checked) } },
      ] : []),
    ],
  });
  if (isRememberLastEditedBlockInStackMode()) watchAllRoamSections();
  renderAppForConfig();
  if (process.env.NODE_ENV === "development") {
    (window as any).__roamTabsDebug = {
      snapshot: () => ({...metrics, tabs: state.tabs.length, active: !!state.activeTab, mode: getTabMode(), pendingSave: !!pendingSave}),
      getState: () => JSON.parse(JSON.stringify(state)),
      getPreferences: () => ({...preferences}),
      navigation: () => ({route: routeUid, intent: intent && {...intent}, queued: !!queued, running: !!openLoop}),
      setState: (next: CacheTab) => { navigationVersion++; commit(next); },
      setPreference, flush: flushTabs,
    };
  }
}

function resetNavigationQueue() {
  intent = undefined;
  queued = undefined;
  issued.clear();
}

export function stopConfig() {
  const wasAlive = alive;
  alive = false;
  navigationVersion++;
  resetNavigationQueue();
  clearTimeout(renderTimer);
  renderTimer = undefined;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  window.removeEventListener("pagehide", flushOnPageHide);
  window.removeEventListener("beforeunload", flushOnPageHide);
  // Start the settings write now, before later disposers await native view teardown.
  if (wasAlive) flushOnStop = flushTabs().catch(report);
  document.querySelector(".roam-app")?.classList.remove("roam-app-stack");
  delete (window as any).__roamTabsDebug;
}

export async function disposeConfig() {
  stopConfig();
  await Promise.all([flushOnStop, flushTabs(), ...settingWrites.values()]);
}

export function loadTabsFromSettings(): CacheTab { return state; }
export function isAutoOpenNewTab(): boolean { return preferences[Keys.Auto] === true; }
export function isClientCanSaveConfig(): boolean { return !!preferences[Keys.ClientCanSaveConfig]; }
export function getTabMode(): "horizontal" | "stack" { return preferences[Keys.TabMode] === "stack" ? "stack" : "horizontal"; }
export function isStackMode(): boolean { return getTabMode() === "stack"; }
export function isRememberLastEditedBlockInStackMode(): boolean { return preferences[Keys.StackRememberLastEditedBlock] === true; }
export function getStackPageWidth(): number {
  const width = Number(preferences[Keys.StackPageWidth]);
  return Number.isFinite(width) && width >= 240 && width <= 5000 ? width : 650;
}

export function saveAndRefreshTabs(tabs: Tab[], activeTab?: Tab) {
  commit({tabs, activeTab, collapsedUids: state.collapsedUids});
}
export function saveTabsToSettings(tabs: Tab[], activeTab?: Tab) { saveAndRefreshTabs(tabs, activeTab); }
export function getCollapsedUids(): string[] { return state.collapsedUids || []; }
export function setCollapsedUids(collapsedUids: string[]) { commit({...state, collapsedUids}); }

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

export function focusTab(uid: string, options: {navigate?: boolean} = {}) {
  if (!alive) return;
  const tab = state.tabs.find(tab => tab.uid === uid);
  if (!tab) return;
  const target = tab.blockUid || uid;
  if (state.activeTab?.uid !== uid || (options.navigate !== false && (routeUid !== target || !!intent))) {
    navigationVersion++;
  }
  commit({...state, activeTab: tab});
  if (options.navigate !== false) openTarget(target);
}
export function focusOnPageTab(uid: string) {
  const tabs = state.tabs.map(tab => tab.uid === uid ? {...tab, blockUid: uid} : tab);
  const activeTab = tabs.find(tab => tab.uid === uid);
  if (!activeTab) return;
  navigationVersion++;
  commit({...state, tabs, activeTab});
}
export function removeTab(uid: string) {
  const index = state.tabs.findIndex(tab => tab.uid === uid);
  if (index < 0 || state.tabs[index].pin) return;
  const wasActive = state.activeTab?.uid === uid;
  if (wasActive) navigationVersion++;
  const tabs = state.tabs.filter(tab => tab.uid !== uid);
  const activeTab = wasActive ? tabs[Math.min(index, tabs.length - 1)] : state.activeTab;
  commit({...state, tabs, activeTab});
  if (wasActive) openTarget(activeTab?.blockUid || activeTab?.uid);
}
export function removeOtherTabs(uid: string) {
  const activeTab = state.tabs.find(tab => tab.uid === uid);
  if (!activeTab) return;
  navigationVersion++;
  commit({...state, tabs: state.tabs.filter(tab => tab.pin || tab.uid === uid), activeTab});
  openTarget(activeTab.blockUid || activeTab.uid);
}
/** Close unpinned tabs after `uid`, resolved against the current order when invoked. */
export function removeTabsToTheRightOf(uid: string) {
  const index = state.tabs.findIndex(tab => tab.uid === uid);
  if (index < 0 || index + 1 >= state.tabs.length) return;
  navigationVersion++;
  const tabs = state.tabs.filter((tab, i) => i <= index || tab.pin);
  const activeTab = tabs.find(tab => tab.uid === state.activeTab?.uid) || tabs[index];
  commit({...state, tabs, activeTab});
  openTarget(activeTab?.blockUid || activeTab?.uid);
}
export function hasTabsToTheRightOf(uid: string): boolean {
  const index = state.tabs.findIndex(tab => tab.uid === uid);
  return index >= 0 && index + 1 < state.tabs.length;
}
export function toggleTabPin(uid: string) {
  const tabs = state.tabs.map(tab => tab.uid === uid ? {...tab, pin: !tab.pin} : tab);
  const ordered = [...tabs.filter(tab => tab.pin), ...tabs.filter(tab => !tab.pin)];
  commit({...state, tabs: ordered, activeTab: ordered.find(tab => tab.uid === state.activeTab?.uid)});
}
/**
 * Reorder by UID. `expectedOrder` is the order the drag started from; a drop is
 * ignored when the tabs changed underneath it.
 */
export function moveTab(draggedUid: string, targetUid: string, placement: Placement, expectedOrder?: readonly string[]): boolean {
  if (!alive || (expectedOrder && !sameOrder(state.tabs, expectedOrder))) return false;
  const tabs = resolveTabMove(state.tabs, draggedUid, targetUid, placement);
  if (!tabs) return false;
  commit({...state, tabs});
  return true;
}

export async function handleNavigation(uid: string | undefined, newTab = false) {
  if (!alive) return;
  routeUid = uid;
  const key = keyOf(uid);
  if (intent) {
    if (intent.key === key) {
      resetNavigationQueue();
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
  globalSwitchCommandOperator.close();
  await adoptRoute(uid, {newTab, selectOnly: false});
}

/** Label for a block tab: the block's text with Roam markup reduced, else its page title. */
function blockTabTitle(text: unknown, pageTitle: string): string {
  const plain = typeof text === "string"
    ? text.replace(/\{\{\[\[(\w+)\]\]\}\}/g, "$1").replace(/\[\[|\]\]|\(\(|\)\)|\*\*|__|\^\^|~~/g, "").replace(/\s+/g, " ").trim()
    : "";
  if (!plain) return pageTitle;
  return plain.length > 60 ? `${plain.slice(0, 59)}…` : plain;
}

async function adoptRoute(uid: string | undefined, options: {newTab: boolean; selectOnly: boolean}) {
  if (!alive) return;
  const version = ++navigationVersion;
  if (!uid) { commit({...state, activeTab: undefined}); return; }
  try {
    metrics.lookups++;
    const entity = await (window.roamAlphaAPI.data.async as any).pull(
      "[:block/uid :node/title :block/string {:block/page [:block/uid :node/title]}]", [":block/uid", uid]
    );
    if (!alive || version !== navigationVersion) return;
    const isPage = entity?.[":node/title"] !== undefined;
    const page = isPage ? entity : entity?.[":block/page"];
    const pageUid = page?.[":block/uid"];
    const title = page?.[":node/title"];
    if (!pageUid || typeof title !== "string") return;
    const pageOf = (tab: Tab) => tab.pageUid || tab.uid;
    const active = state.tabs.find(tab => tab.uid === state.activeTab?.uid);
    // A tab whose identity is this exact route (a block tab, or the page tab).
    const exact = state.tabs.find(tab => tab.uid === uid);
    if (options.selectOnly) {
      commit({...state, activeTab: exact || state.tabs.find(tab => tab.uid === pageUid)});
      return;
    }
    if (exact) {
      const next: Tab = {...exact, blockUid: uid, ...(isPage ? {title} : {})};
      commit({...state, tabs: state.tabs.map(tab => tab === exact ? next : tab), activeTab: next});
      return;
    }
    if (options.newTab && !isPage) {
      // Ctrl/Cmd+click on a block (bullet, block ref, zoom path): the block gets its
      // own tab even when its page already has one, keyed by the block UID.
      const next: Tab = {uid, pageUid, title: blockTabTitle(entity?.[":block/string"], title), blockUid: uid, pin: false};
      commit({...state, tabs: [...state.tabs, next], activeTab: next});
      return;
    }
    // Plain navigation within the active tab's page stays in that tab (so zooming
    // inside a block tab does not jump to the page's tab); otherwise reuse the page's tab.
    const existing = (!options.newTab && active && pageOf(active) === pageUid ? active : undefined)
      || state.tabs.find(tab => tab.uid === pageUid);
    const next: Tab = existing
      ? {...existing, blockUid: uid, ...(existing.pageUid ? {} : {title})}
      : {uid: pageUid, title, blockUid: uid, pin: false};
    let tabs: Tab[];
    if (existing) tabs = state.tabs.map(tab => tab === existing ? next : tab);
    else if (options.newTab || isAutoOpenNewTab() || state.activeTab?.pin || !state.activeTab) tabs = [...state.tabs, next];
    else tabs = state.tabs.map(tab => tab.uid === state.activeTab?.uid ? next : tab);
    commit({...state, tabs, activeTab: next});
  } catch (error) {
    if (alive && version === navigationVersion) report(error);
  }
}
