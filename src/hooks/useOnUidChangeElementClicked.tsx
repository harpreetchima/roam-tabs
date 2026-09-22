/** Observe committed Roam routes; subscription belongs to one extension load. */
export function initNavigationTracking(
  onNavigate: (uid: string | undefined, newTab: boolean) => void
): () => void {
  let disposed = false;
  let lastRoute: string | undefined;
  let modifiedClick = false;
  let intentTimer: ReturnType<typeof setTimeout> | undefined;

  const clearIntent = () => {
    modifiedClick = false;
    if (intentTimer !== undefined) clearTimeout(intentTimer);
    intentTimer = undefined;
  };

  const onClick = (event: MouseEvent) => {
    clearIntent();
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.button !== 0) return;
    const target = event.target instanceof Element ? event.target : null;
    // Intent from a menu or editor must not affect later navigation.
    if (!target?.closest("a[href], .rm-page-ref, .rm-block-ref, [data-link-title], [data-link-uid]")) return;
    modifiedClick = true;
    intentTimer = setTimeout(clearIntent, 750);
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (event.key !== "Control" && event.key !== "Meta") clearIntent();
  };

  const onRouteChange = () => {
    if (disposed) return;
    const hash = window.location.hash;
    if (hash === lastRoute) return;
    lastRoute = hash;
    const newTab = modifiedClick;
    clearIntent();
    const parts = hash.replace(/^#\/?/, "").split("/");
    let uid: string | undefined;
    try {
      const graph = decodeURIComponent(parts[1] || "");
      if (parts[0] === "app" && graph === window.roamAlphaAPI.graph.name && parts[2] === "page") {
        uid = decodeURIComponent((parts[3] || "").split("?")[0]) || undefined;
      }
    } catch {
      // An incomplete or malformed hash represents no active page.
    }
    onNavigate(uid, newTab);
  };

  document.addEventListener("click", onClick, true);
  document.addEventListener("pointerdown", clearIntent, true);
  document.addEventListener("keydown", onKeydown, true);
  window.addEventListener("blur", clearIntent);
  window.addEventListener("hashchange", onRouteChange);
  window.addEventListener("popstate", onRouteChange);
  // currententrychange also covers committed pushState/replaceState changes,
  // which do not dispatch hashchange. Older clients keep the hash fallback.
  const navigation = (window as Window & { navigation?: EventTarget }).navigation;
  navigation?.addEventListener("currententrychange", onRouteChange);
  onRouteChange();

  return () => {
    if (disposed) return;
    disposed = true;
    clearIntent();
    document.removeEventListener("click", onClick, true);
    document.removeEventListener("pointerdown", clearIntent, true);
    document.removeEventListener("keydown", onKeydown, true);
    window.removeEventListener("blur", clearIntent);
    window.removeEventListener("hashchange", onRouteChange);
    window.removeEventListener("popstate", onRouteChange);
    navigation?.removeEventListener("currententrychange", onRouteChange);
  };
}
