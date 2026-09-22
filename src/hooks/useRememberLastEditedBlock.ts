const CLASS_NAME = "roam-stack-last-edited-block";
const QUERY_SELECTOR = `.${CLASS_NAME}`;

export function observeLastEditedBlock(
  section: HTMLElement | null,
  onBlockChange: (block: HTMLElement) => void,
  querySelector = QUERY_SELECTOR
): () => void {
  if (!section) return () => {};

  let disposed = false;
  let restoreFrame = 0;
  let lastBlockId = "";
  let highlighted: Element | null = null;
  const blockObserver = new MutationObserver(() => {
    if (highlighted && !section.contains(highlighted)) scheduleRestore();
  });

  const clearHighlight = () => {
    blockObserver.disconnect();
    highlighted?.classList.remove(CLASS_NAME);
    section.querySelectorAll(querySelector).forEach((element) => {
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
      // Only watch this block's immediate parent. React can replace a focused
      // block without firing blur; unrelated edits elsewhere need no work.
      if (block.parentElement) {
        blockObserver.observe(block.parentElement, { childList: true });
      }
    }
    block.classList.add(CLASS_NAME);
    return true;
  };

  const remember = (target: EventTarget | null) => {
    if (!(target instanceof HTMLTextAreaElement)) return;
    if (!section.contains(target) || !highlight(target)) return;
    lastBlockId = target.id;
    onBlockChange(target);
  };

  const scheduleRestore = () => {
    if (disposed || !lastBlockId || restoreFrame) return;
    // Roam replaces the editor with a rendered block after blur. One local
    // lookup restores its mark without observing every DOM mutation in Roam.
    restoreFrame = requestAnimationFrame(() => {
      restoreFrame = 0;
      if (disposed || !section.isConnected) return;
      const block =
        section.querySelector(`#${CSS.escape(lastBlockId)}`) ||
        section.querySelector(`[id$="${CSS.escape(lastBlockId.slice(-9))}"]`);
      if (block) highlight(block);
    });
  };

  const onFocusIn = (event: FocusEvent) => remember(event.target);
  const onFocusOut = (event: FocusEvent) => {
    if (event.target instanceof HTMLTextAreaElement) scheduleRestore();
  };

  clearHighlight();
  section.addEventListener("focusin", onFocusIn);
  section.addEventListener("focusout", onFocusOut);
  remember(document.activeElement);

  return () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(restoreFrame);
    section.removeEventListener("focusin", onFocusIn);
    section.removeEventListener("focusout", onFocusOut);
    clearHighlight();
  };
}

let unsubscribe = () => {};

export function watchAllRoamSections(): () => void {
  unsubscribe();
  const sections = new Map<
    string,
    { element: HTMLElement; dispose: () => void }
  >();

  const ensureSection = (target: EventTarget | null) => {
    if (!(target instanceof HTMLTextAreaElement)) return;
    // Each stack card owns its own last-edited mark and lifecycle.
    if (target.closest(".roam-stack-card")) return;
    const sidebar = target.closest<HTMLElement>("#right-sidebar");
    const section = sidebar || target.closest<HTMLElement>(".roam-body-main");
    if (!section) return;

    const key = sidebar ? "sidebar" : "main";
    const existing = sections.get(key);
    if (existing?.element === section) return;
    existing?.dispose();
    sections.set(key, {
      element: section,
      dispose: observeLastEditedBlock(section, () => {}),
    });
  };

  const onFocusIn = (event: FocusEvent) => ensureSection(event.target);
  // Delegation also covers a sidebar opened after this setting is enabled.
  // This is a focus listener, not a document-wide mutation observer.
  document.addEventListener("focusin", onFocusIn);
  ensureSection(document.activeElement);

  let disposed = false;
  unsubscribe = () => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener("focusin", onFocusIn);
    sections.forEach(({ dispose }) => dispose());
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
