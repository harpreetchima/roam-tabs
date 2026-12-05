// Pure tab-order rules shared by the horizontal strip and the switcher, so a drop
// preview and its commit always resolve to the same order.

export type Placement = "before" | "after";
export type OrderedTab = { uid: string; pin: boolean };

/**
 * Move `draggedUid` to the `placement` side of `targetUid`.
 * A tab keeps its pin state: pinned tabs stay grouped before unpinned tabs, so a
 * drop across the boundary clamps to the nearest slot in the tab's own group.
 * Returns null when the move is invalid or would not change the order.
 */
export function resolveTabMove<T extends OrderedTab>(
  tabs: readonly T[],
  draggedUid: string,
  targetUid: string,
  placement: Placement
): T[] | null {
  if (draggedUid === targetUid) return null;
  const moved = tabs.find((tab) => tab.uid === draggedUid);
  if (!moved || !tabs.some((tab) => tab.uid === targetUid)) return null;
  const rest = tabs.filter((tab) => tab.uid !== draggedUid);
  let insert = rest.findIndex((tab) => tab.uid === targetUid) + (placement === "after" ? 1 : 0);
  const pinnedCount = rest.filter((tab) => tab.pin).length;
  insert = moved.pin ? Math.min(insert, pinnedCount) : Math.max(insert, pinnedCount);
  rest.splice(insert, 0, moved);
  return rest.every((tab, index) => tab.uid === tabs[index].uid) ? null : rest;
}

/**
 * Insert an incoming tab (from another pane) into `tabs` at `placement` relative
 * to `targetUid`, or at the end of its pin group when `targetUid` is omitted.
 */
export function resolveTabInsert<T extends OrderedTab>(
  tabs: readonly T[],
  moved: T,
  targetUid?: string,
  placement: Placement = "after"
): T[] {
  const rest = tabs.filter((tab) => tab.uid !== moved.uid);
  const pinnedCount = rest.filter((tab) => tab.pin).length;
  let insert = targetUid ? rest.findIndex((tab) => tab.uid === targetUid) : -1;
  if (insert < 0) insert = moved.pin ? pinnedCount : rest.length;
  else if (placement === "after") insert += 1;
  insert = moved.pin ? Math.min(insert, pinnedCount) : Math.max(insert, pinnedCount);
  rest.splice(insert, 0, moved);
  return rest;
}

/** Where to draw the insertion caret for a resolved order: one tab edge. */
export function insertionCaret(
  order: readonly OrderedTab[] | null,
  draggedUid: string
): { uid: string; edge: Placement } | null {
  if (!order) return null;
  const index = order.findIndex((tab) => tab.uid === draggedUid);
  if (index < 0) return null;
  if (index + 1 < order.length) return { uid: order[index + 1].uid, edge: "before" };
  if (index > 0) return { uid: order[index - 1].uid, edge: "after" };
  return null;
}

export function sameOrder(a: readonly { uid: string }[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((tab, index) => tab.uid === b[index]);
}
