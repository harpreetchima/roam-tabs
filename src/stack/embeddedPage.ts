export type EmbeddedView = { uid: string; page: boolean };
export type EmbeddedPage = {
  show: (view: EmbeddedView | null) => void;
  /** Re-check a suspension that was deferred because the view was protected. */
  retry: () => void;
  dispose: () => Promise<void>;
};

const controllers = new Set<EmbeddedPage>();
let mountQueue: Promise<unknown> = Promise.resolve();

// Yield between native page mounts so restoring several tabs does not put all
// their Roam rendering work into one JavaScript task.
function scheduleMount(work: () => Promise<boolean>): Promise<boolean> {
  const next = mountQueue.catch(() => {}).then(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    return work();
  });
  mountQueue = next;
  return next;
}

export function createEmbeddedPage(
  element: HTMLDivElement,
  isProtected: () => boolean,
  onMounted: () => void,
  owner = controllers,
  isGestureActive = () => false,
  // The element that scrolls the view; split panes render inside a padded scroller.
  scroller: HTMLElement = element,
): EmbeddedPage {
  let desired: EmbeddedView | null = null;
  let mounted: EmbeddedView | null = null;
  let revision = 0;
  let dirty = false;
  let disposed = false;
  let running: Promise<void> | null = null;
  let restoreFrame = 0;
  let restoreCleanup = () => {};
  let restorationActive = false;
  // A suspension skipped for focus/pointer/IME protection stays pending here and is
  // retried when protection ends (PageCard calls retry) or, as a fallback for an
  // editor removed without focusout, by a slow bounded poll.
  let deferred = false;
  let deferTimer: ReturnType<typeof setInterval> | undefined;
  const stopDeferring = () => {
    deferred = false;
    if (deferTimer !== undefined) clearInterval(deferTimer);
    deferTimer = undefined;
  };
  const positions = new Map<string, { top: number; left: number }>();
  const key = (view: EmbeddedView | null) => view ? `${view.page ? "page" : "block"}:${view.uid}` : "";
  const stopRestoring = () => {
    cancelAnimationFrame(restoreFrame);
    restoreFrame = 0;
    restorationActive = false;
    restoreCleanup();
    restoreCleanup = () => {};
  };

  const reconcile = (): Promise<void> => {
    if (running) return running;
    running = (async () => {
      while (dirty) {
        dirty = false;
        const version = revision;
        const target = desired;
        if (key(mounted) === key(target)) { stopDeferring(); continue; }
        // The user may have started selecting or editing after React scheduled
        // suspension. Check the live DOM immediately before any destructive work.
        if (!disposed && ((!target && isProtected()) || (mounted && isGestureActive()))) {
          deferred = true;
          if (deferTimer === undefined) deferTimer = setInterval(() => controller.retry(), 500);
          continue;
        }
        stopDeferring();
        const wasRestoring = restorationActive;
        stopRestoring();
        if (mounted) {
          if (!wasRestoring) positions.set(key(mounted), { top: scroller.scrollTop, left: scroller.scrollLeft });
          await Promise.resolve(window.roamAlphaAPI.ui.components.unmountNode({ el: element }));
          mounted = null;
        }
        if (!target || disposed || version !== revision) continue;
        const rendered = await scheduleMount(async () => {
          if (disposed || version !== revision || !element.isConnected) return false;
          // Track even a partially failed native render so disposal can unmount it.
          mounted = target;
          if (target.page) {
            await Promise.resolve(window.roamAlphaAPI.ui.components.renderPage({ el: element, uid: target.uid }));
          } else {
            await Promise.resolve(window.roamAlphaAPI.ui.components.renderBlock({ el: element, uid: target.uid, "zoom-path?": true }));
          }
          return true;
        });
        if (!rendered) continue;
        mounted = target;
        if (disposed || version !== revision) {
          dirty = true;
          continue;
        }
        const position = positions.get(key(target)) || { top: 0, left: 0 };
        restorationActive = true;
        let stillRestoring = true;
        let restoreTimer: ReturnType<typeof setTimeout>;
        let mutationObserver: MutationObserver | null = null;
        let resizeObserver: ResizeObserver | null = null;
        let observedChild: Element | null = null;
        const cancelForInteraction = () => stopRestoring();
        restoreCleanup = () => {
          stillRestoring = false;
          clearTimeout(restoreTimer);
          mutationObserver?.disconnect();
          resizeObserver?.disconnect();
          scroller.removeEventListener("pointerdown", cancelForInteraction, true);
          scroller.removeEventListener("wheel", cancelForInteraction, true);
          scroller.removeEventListener("keydown", cancelForInteraction, true);
        };
        const restorePosition = () => {
          if (!stillRestoring) return;
          if (disposed || version !== revision || !element.isConnected) { stopRestoring(); return; }
          scroller.scrollTop = position.top;
          scroller.scrollLeft = position.left;
          onMounted();
          if (Math.abs(scroller.scrollTop - position.top) < 1 && Math.abs(scroller.scrollLeft - position.left) < 1) {
            stopRestoring();
          } else if (element.firstElementChild && observedChild !== element.firstElementChild) {
            observedChild = element.firstElementChild;
            resizeObserver?.disconnect();
            resizeObserver?.observe(observedChild);
          }
        };
        scroller.addEventListener("pointerdown", cancelForInteraction, true);
        scroller.addEventListener("wheel", cancelForInteraction, true);
        scroller.addEventListener("keydown", cancelForInteraction, true);
        restoreFrame = requestAnimationFrame(() => {
          restoreFrame = 0;
          // Native rendering can commit after its API call resolves. Observe only
          // this mount's immediate root until the saved position can be restored.
          mutationObserver = new MutationObserver(restorePosition);
          resizeObserver = new ResizeObserver(restorePosition);
          mutationObserver.observe(element, { childList: true });
          restoreTimer = setTimeout(() => { restorePosition(); stopRestoring(); }, 1000);
          restorePosition();
        });
      }
    })().catch((error) => {
      console.error("Roam Tabs: could not update an embedded page", error);
    }).finally(() => {
      running = null;
      // A newer request may have arrived while an API operation was pending.
      if (dirty) void reconcile();
    });
    return running;
  };

  const controller: EmbeddedPage = {
    show(view) {
      if (disposed || (key(desired) === key(view) && key(mounted) === key(view))) return;
      desired = view;
      revision += 1;
      dirty = true;
      void reconcile();
    },
    retry() {
      if (disposed || !deferred || (desired ? isGestureActive() : isProtected())) return;
      stopDeferring();
      dirty = true;
      void reconcile();
    },
    async dispose() {
      if (!disposed) {
        disposed = true;
        desired = null;
        revision += 1;
        dirty = true;
        stopRestoring();
        stopDeferring();
      }
      await reconcile();
      // A change during an in-flight mount must finish its follow-up unmount.
      while (running || dirty) await (running || reconcile());
      owner.delete(controller);
    },
  };
  owner.add(controller);
  return controller;
}

export async function disposeEmbeddedPages(): Promise<void> {
  await Promise.all(Array.from(controllers, (controller) => controller.dispose()));
}
