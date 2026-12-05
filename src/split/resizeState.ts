let active = false;
const endListeners = new Set<() => void>();

export function isSplitResizing() {
  return active;
}

export function setSplitResizing(next: boolean) {
  if (active === next) return;
  active = next;
  if (!next) {
    for (const listener of endListeners) listener();
  }
}

export function onSplitResizeEnd(listener: () => void) {
  endListeners.add(listener);
  return () => {
    endListeners.delete(listener);
  };
}
