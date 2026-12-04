const CLASS_NAME = "roam-stack-last-edited-block";
const QUERY_SELECTOR = `.${CLASS_NAME}`;
// How long a restore may wait for Roam to render the returning block.
const RESTORE_TIMEOUT_MS = 3000;

export type LastEditedBlockHandle = {
  /** Find the remembered block and mark it, waiting (bounded) for it to render. */
  restore: () => void;
  dispose: () => void;
};

function findBlock(section: Element, id: string): Element | null {
  if (!id) return null;
  // Roam prefixes editor ids with a per-view id; the block uid is the stable suffix.
  return section.querySelector(`#${CSS.escape(id)}`) ||
    section.querySelector(`[id$="${id.slice(-9).replace(/["\\]/g, "\\$&")}"]`);
}

export function observeLastEditedBlock(
  section: HTMLElement | null,
  onBlockChange: (block: HTMLElement) => void,
  initialId = ""
): LastEditedBlockHandle {
  if (!section) return { restore: () => {}, dispose: () => {} };

  let disposed = false;
  let lastBlockId = initialId;
  let highlighted: Element | null = null;
  let restoreTimer: ReturnType<typeof setTimeout> | undefined;
  let restoreObserver: MutationObserver | null = null;
  const blockObserver = new MutationObserver(() => {
    if (highlighted && !section.contains(highlighted)) restore();
  });

  const stopRestore = () => {
    clearTimeout(restoreTimer);
    restoreTimer = undefined;
    restoreObserver?.disconnect();
    restoreObserver = null;
  };

  const clearHighlight = () => {
    blockObserver.disconnect();
    highlighted?.classList.remove(CLASS_NAME);
    section.querySelectorAll(QUERY_SELECTOR).forEach((element) => {
      element.classList.remove(CLASS_NAME);
    });
    highlighted = null;
  };

  const highlight = (element: Element) => {
    const block = element.closest(".rm-block-main");
    if (!block || !section.contains(block)) return false;
    if (block !== highlighted) {
      clearHighlight();
      highlighted = block;
      // Cheap watch for the common case: React replacing the block in place.
      // Ancestor/route replacement is handled by restore() triggers.
      if (block.parentElement) blockObserver.observe(block.parentElement, { childList: true });
    }
    block.classList.add(CLASS_NAME);
    return true;
  };

  const tryRestore = () => {
    if (disposed || !section.isConnected) { stopRestore(); return true; }
    if (highlighted && section.contains(highlighted)) { stopRestore(); return true; }
    const block = findBlock(section, lastBlockId);
    if (block && highlight(block)) { stopRestore(); return true; }
    return false;
  };

  function restore() {
    if (disposed || !lastBlockId || restoreObserver) return;
    if (tryRestore()) return;
    // Watch only this section, only until the block renders or the timeout passes.
    // MutationObserver already batches a render burst into one callback; avoid rAF,
    // which stalls in background tabs.
    restoreObserver = new MutationObserver(() => { tryRestore(); });
    restoreObserver.observe(section, { childList: true, subtree: true });
    restoreTimer = setTimeout(stopRestore, RESTORE_TIMEOUT_MS);
  }

  const remember = (target: EventTarget | null) => {
    if (!(target instanceof HTMLTextAreaElement)) return;
    if (!section.contains(target) || !highlight(target)) return;
    lastBlockId = target.id;
    onBlockChange(target);
  };

  const onFocusIn = (event: FocusEvent) => remember(event.target);
  const onFocusOut = (event: FocusEvent) => {
    // Roam replaces the editor with a rendered block after blur.
    if (event.target instanceof HTMLTextAreaElement) {
      highlighted = null;
      restore();
    }
  };

  clearHighlight();
  section.addEventListener("focusin", onFocusIn);
  section.addEventListener("focusout", onFocusOut);
  remember(document.activeElement);
  if (lastBlockId && !highlighted) restore();

  return {
    restore,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      stopRestore();
      section.removeEventListener("focusin", onFocusIn);
      section.removeEventListener("focusout", onFocusOut);
      clearHighlight();
    },
  };
}

let unsubscribe = () => {};

export function watchAllRoamSections(): () => void {
  unsubscribe();
  type Watched = { element: HTMLElement; handle: LastEditedBlockHandle; lastId: string };
  const sections = new Map<string, Watched>();

  const attach = (key: string, section: HTMLElement) => {
    const existing = sections.get(key);
    if (existing?.element === section) return existing;
    existing?.handle.dispose();
    const watched: Watched = { element: section, lastId: existing?.lastId || "", handle: undefined! };
    watched.handle = observeLastEditedBlock(section, (block) => { watched.lastId = block.id; }, watched.lastId);
    sections.set(key, watched);
    return watched;
  };

  const ensureSection = (target: EventTarget | null) => {
    if (!(target instanceof HTMLTextAreaElement)) return;
    // Each stack card owns its own last-edited mark and lifecycle.
    if (target.closest(".roam-stack-card")) return;
    const sidebar = target.closest<HTMLElement>("#right-sidebar");
    const section = sidebar || target.closest<HTMLElement>(".roam-body-main");
    if (!section) return;
    attach(sidebar ? "sidebar" : "main", section);
  };

  // A route change can replace the page (or the whole main section) without any
  // focus event. Re-resolve the section and keep the remembered block.
  const onRoute = () => {
    const main = sections.get("main");
    if (!main) return;
    const section = document.querySelector<HTMLElement>(".roam-body-main");
    if (!section) return;
    attach("main", section).handle.restore();
  };

  const onFocusIn = (event: FocusEvent) => ensureSection(event.target);
  // Delegation also covers a sidebar opened after this setting is enabled.
  // This is a focus listener, not a document-wide mutation observer.
  document.addEventListener("focusin", onFocusIn);
  window.addEventListener("hashchange", onRoute);
  window.addEventListener("popstate", onRoute);
  ensureSection(document.activeElement);

  let disposed = false;
  unsubscribe = () => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener("focusin", onFocusIn);
    window.removeEventListener("hashchange", onRoute);
    window.removeEventListener("popstate", onRoute);
    sections.forEach(({ handle }) => handle.dispose());
    sections.clear();
    document.querySelectorAll(QUERY_SELECTOR).forEach((element) => {
      element.classList.remove(CLASS_NAME);
    });
  };
  return unsubscribe;
}

export function unwatchAllRoamSections() {
  unsubscribe();
  unsubscribe = () => {};
}
