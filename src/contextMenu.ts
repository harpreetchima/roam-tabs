import { ContextMenu } from "@blueprintjs/core";

// Blueprint's static ContextMenu mounts its own root under document.body, outside
// the tab strip's React root. Track which pane and tab opened it so it can be
// closed when that tab disappears, the layout changes, or the extension unloads.
let owner: { tabKey: string } | null = null;

export function showTabContextMenu(
  tabKey: string,
  menu: JSX.Element,
  offset: { left: number; top: number }
) {
  const opened = { tabKey };
  owner = opened;
  ContextMenu.show(menu, offset, () => {
    if (owner === opened) owner = null;
  });
}

export function closeTabContextMenu() {
  if (!owner) return;
  owner = null;
  ContextMenu.hide();
}

/** Close a menu whose tab or layout no longer exists. */
export function syncTabContextMenu(tabKeys: readonly string[]) {
  if (owner && !tabKeys.includes(owner.tabKey)) closeTabContextMenu();
}
