# Local Roam Tabs

This folder is the local developer extension loaded in Phaia's web client. Keep the Roam Depot marketplace copy disabled when using it.

## Build and reload

From this folder:

```sh
npm ci
npm run build
```

In Phaia, open **Settings → Roam Depot → Developer Extensions** and click the reload icon beside **roam-tabs**. Reloading this one extension loads the newly built `extension.js` and `extension.css`.

For an editing session, use `npm run dev` to rebuild on source changes, then click the same reload icon after each successful build. Stop the watcher with Ctrl+C when finished. `npm run build:dev` makes a single development build; `npm run typecheck` checks types without rebuilding.

Roam does not automatically enable a local-folder extension after a full browser refresh. Reload it from Developer Extensions again. Developer extensions are enabled separately in each client; a Desktop reload does not reload the browser copy.

## Performance behavior

Horizontal tabs share one state and navigation controller. Repeated clicks on the active tab do not reopen its page. Extension-initiated opens run one at a time and coalesce to the newest target; a route committed by an older open does not replace the newer selection. Collaborator tab state is written to localStorage synchronously; admin settings writes coalesce, serialize, and flush on pagehide and at the start of unload. Each extension view retains one React root and disposes its listeners, timers, and native Roam views on unload.

Stack mode mounts exposed pages and an adjacent buffer, plus the active page and any page with an active editor or pointer interaction. Covered/offscreen pages keep their tab shells but release their Roam view. Returning remounts the saved page or block zoom and restores its vertical position. A collapsed page or a hidden stack releases its view once editing protection no longer applies.

Development builds expose `window.__roamTabsDebug.snapshot()` for render/write/navigation/lookup counters. They also expose state and preference helpers for controlled testing; changing those helpers changes saved extension settings. Production builds omit this interface.

## Browser checks after changes

Use the named `agent-browser` session attached to Phaia. Bring its bound tab forward before frame-dependent checks; background Chrome tabs can delay rendering.

- Switch between two horizontal tabs; repeat clicks on the active tab.
- Open the switcher, filter, select with Enter, and close with Escape. Filtered dragging must stay disabled and preserve all tabs.
- Reorder, pin/unpin, close tabs, and verify saved state survives developer reload.
- In stack mode, scroll far enough to cover earlier page bodies; check they unmount, then return and verify scroll and block zoom.
- Keep an existing block editor focused while scrolling away; it must remain mounted until focus/pointer interaction ends. Avoid changing graph content during diagnostics.
- Switch to Daily Notes and between layouts; hidden views should release after editing ends.
- Reload the developer extension repeatedly. There should be one horizontal or stack root, one switcher root, and no detached Blueprint overlays owned by this extension.

References: [Roam developer extension API](https://roamdocs.fyi/developer-documentation/roam-depot-extension-api.md), [Roam Alpha API](https://roamdocs.fyi/developer-documentation/roam-alpha-api.md), [Roam documentation index](https://roamdocs.fyi/llms.txt).
