import { ContextMenu } from "@blueprintjs/core";

// Blueprint's static ContextMenu mounts its own root under document.body, outside
// the horizontal/stack React roots. Track which tab view opened it so it can be
// closed when that tab disappears, the layout changes, or the extension unloads.
export type MenuScope = "horizontal" | "stack";
let owner: { scope: MenuScope; uid: string } | null = null;

export function showTabContextMenu(
  scope: MenuScope,
  uid: string,
  menu: JSX.Element,
  offset: { left: number; top: number }
) {
  owner = { scope, uid };
  const opened = owner;
  ContextMenu.show(menu, offset, () => {
    if (owner === opened) owner = null;
  });
}

export function closeTabContextMenu(scope?: MenuScope) {
  if (!owner || (scope && owner.scope !== scope)) return;
  owner = null;
  ContextMenu.hide();
}

/** Close a menu whose tab or layout no longer exists. */
export function syncTabContextMenu(mode: MenuScope, uids: readonly string[]) {
  if (owner && (owner.scope !== mode || !uids.includes(owner.uid))) closeTabContextMenu();
}
