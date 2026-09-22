import React from "react";
import { ClientConfig } from "./ClientConfig";
import type { CacheTab, Tab } from "./type";
import type { RoamExtensionAPI } from "roam-types";
import { renderApp } from "./stack";
import { renderHorizontalApp } from "./extension";
import { globalSwitchCommandOperator, renderSwitchCommand } from "./SwitchCommand";
import { unwatchAllRoamSections, watchAllRoamSections } from "./hooks/useRememberLastEditedBlock";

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
let requestedUid: string | undefined;
let navigationPending = false;
let openRequest = 0;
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
  saveTimer = setTimeout(() => { saveTimer = undefined; void flushTabs().catch(report); }, 150);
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
  preferences[key] = value;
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
  routeUid = requestedUid = undefined;
  navigationPending = false;
  preferences = {};
  for (const key of Object.values(Keys)) preferences[key] = API.settings.get(key);
  const user = (window.roamAlphaAPI as any).user;
  const uid = user?.uid?.() || "";
  const admin = user?.isAdmin?.() ?? false;
  identity = { uid, admin, key: `${admin ? Keys.Tabs : Keys.ClientConfig}-${uid}` };
  state = readSavedState();
  lastSaved = JSON.stringify(state);
  pendingSave = undefined;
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
  add("Roam Tabs: Close to the right", () => {
    const index = state.tabs.findIndex(tab => tab.uid === state.activeTab?.uid);
    if (index >= 0) removeToTheRightTabs(index);
  });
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
      setState: (next: CacheTab) => { navigationVersion++; commit(next); },
      setPreference, flush: flushTabs,
    };
  }
}

export function stopConfig() {
  alive = false;
  openRequest++;
  navigationVersion++;
  clearTimeout(renderTimer);
  renderTimer = undefined;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  document.querySelector(".roam-app")?.classList.remove("roam-app-stack");
  delete (window as any).__roamTabsDebug;
}

export async function disposeConfig() {
  stopConfig();
  await Promise.all([flushTabs(), ...settingWrites.values()]);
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

function openTarget(uid?: string) {
  if (!alive || (uid === routeUid && !navigationPending) || (navigationPending && requestedUid === uid)) return;
  requestedUid = uid;
  navigationPending = true;
  const requestId = ++openRequest;
  metrics.navigations++;
  Promise.resolve().then(async () => {
    if (!alive || requestId !== openRequest) return;
    if (uid) await window.roamAlphaAPI.ui.mainWindow.openBlock({block: {uid}});
    else await window.roamAlphaAPI.ui.mainWindow.openDailyNotes();
  }).catch(error => {
    report(error);
  }).finally(() => {
    if (requestId === openRequest) {
      navigationPending = false;
      requestedUid = undefined;
    }
  });
}

export function focusTab(uid: string, options: {navigate?: boolean} = {}) {
  if (!alive) return;
  const tab = state.tabs.find(tab => tab.uid === uid);
  if (!tab) return;
  if (state.activeTab?.uid !== uid || (options.navigate !== false && (routeUid !== (tab.blockUid || uid) || navigationPending))) {
    navigationVersion++;
  }
  commit({...state, activeTab: tab});
  if (options.navigate !== false) openTarget(tab.blockUid || tab.uid);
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
export function removeToTheRightTabs(index: number) {
  if (index < 0 || index >= state.tabs.length) return;
  navigationVersion++;
  const tabs = state.tabs.filter((tab, i) => i <= index || tab.pin);
  const activeTab = tabs.find(tab => tab.uid === state.activeTab?.uid) || tabs[index];
  commit({...state, tabs, activeTab});
  openTarget(activeTab?.blockUid || activeTab?.uid);
}
export function toggleTabPin(uid: string) {
  const tabs = state.tabs.map(tab => tab.uid === uid ? {...tab, pin: !tab.pin} : tab);
  const ordered = [...tabs.filter(tab => tab.pin), ...tabs.filter(tab => !tab.pin)];
  commit({...state, tabs: ordered, activeTab: ordered.find(tab => tab.uid === state.activeTab?.uid)});
}

export async function handleNavigation(uid: string | undefined, newTab = false) {
  if (!alive) return;
  const version = ++navigationVersion;
  routeUid = uid;
  requestedUid = undefined;
  navigationPending = false;
  globalSwitchCommandOperator.close();
  if (!uid) { commit({...state, activeTab: undefined}); return; }
  try {
    metrics.lookups++;
    const entity = await (window.roamAlphaAPI.data.async as any).pull(
      "[:block/uid :node/title {:block/page [:block/uid :node/title]}]", [":block/uid", uid]
    );
    if (!alive || version !== navigationVersion) return;
    const page = entity?.[":node/title"] !== undefined ? entity : entity?.[":block/page"];
    const pageUid = page?.[":block/uid"];
    const title = page?.[":node/title"];
    if (!pageUid || typeof title !== "string") return;
    const existing = state.tabs.find(tab => tab.uid === pageUid);
    const next: Tab = {...existing, uid: pageUid, title, blockUid: uid, pin: existing?.pin || false};
    let tabs: Tab[];
    if (existing) tabs = state.tabs.map(tab => tab.uid === pageUid ? next : tab);
    else if (newTab || isAutoOpenNewTab() || state.activeTab?.pin || !state.activeTab) tabs = [...state.tabs, next];
    else tabs = state.tabs.map(tab => tab.uid === state.activeTab?.uid ? next : tab);
    commit({...state, tabs, activeTab: next});
  } catch (error) {
    if (alive && version === navigationVersion) report(error);
  }
}
