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

Development builds expose `window.__roamTabsDebug.snapshot()` for render/write/navigation/lookup counters. They also expose state and preference helpers for controlled testing; changing those helpers changes saved extension settings. Production builds omit this interface.

## Split panes

Choose **Split Right** from a tab menu or run **Roam Tabs: Split Right**. Each column has its own tabs, shown in Roam's topbar row above that column: the first column's tabs start after Roam's left controls and the last column's tabs stop before the right icons (both measured live, so sidebar toggles and a growing search box move them). When an edge column is too narrow beside those controls, the tabs move to their own row below the topbar. The leftmost column is always the original Roam window. It keeps Daily Notes, Graph Overview and other global routes. Additional panes render live Roam pages and blocks, and mirror Roam's page width setting (`small` / `medium` / `large` / `full`) centered to each pane's own width.

Choose a page or block in topbar Search to open it in the focused pane. Ctrl/Cmd-click or middle-click a result to add it to that pane. With **Auto-Focus New Tabs** off, both the active tab and pane focus stay in place. Auto Mode also gives plain selections their own tabs. Search also opens a result in the focused pane when the native column already shows that page. When Roam follows an embedded pane’s Search selection in its native window, the extension restores the previous native route and scroll. It steps back in browser history so Back skips the result, or reopens the old route through `roamAlphaAPI.ui.mainWindow` when the previous history entry differs or Roam’s view lags behind its URL. Rewriting the URL alone with `location.replace` left Roam rendering the result.

From the Daily Notes log, Split Right opens today's existing page. On an embedded page, a plain link changes the current tab, Ctrl/Cmd-click or middle-click opens a tab in that column, Ctrl/Cmd+Alt-click opens a new column to its right, and Shift-click keeps Roam's sidebar behavior. The same modified and middle clicks work in the original Roam window; with **Auto-Focus New Tabs** off, they add the tab without moving either view. The arrow buttons revisit that pane's history, as do the mouse's Back/Forward side buttons over that pane (or anywhere outside the panes while it is focused); over the native column they stay browser Back/Forward. Ctrl/Cmd+O follows a supported reference at the editor caret.

The first drag-to-split target is the right reading margin outside the article. It needs at least 32 px of available margin and is disabled at full page width. Once two panes are visible, the right edge of every pane and the left edge of every secondary pane accept a tab. Each edge uses the available reading margin if it is at least 32 px. At full width, on a route without a reading column, or when the margin is smaller, the target extends inward by 15% of the usable pane width, capped at 64 px. At least 70% of a pane with two such bands stays clear. The targets exclude headers, sidebars and scrollbar gutters. All targets turn off if another pane cannot fit.

Both sides of an interior boundary highlight the same 6 px divider. In an evenly sized row the new pane receives an equal share. In a manually resized row the pane under the pointer shares its weight with the new pane. Dropping directly on a divider splits the pane immediately to its left. An edge drop moves the tab with its pin and block zoom, or copies it if it is the only tab in its pane.

Drag a divider to resize, double-click it to equalize, or use its Left/Right arrow keys. The palette also has **Focus Next Pane**, **Focus Previous Pane** and **Close Current Pane**. Closing the native pane or moving its last tab to another strip promotes the new leftmost pane. A strip drop keeps focus on the receiving strip. Narrow windows retain saved columns. The original topbar strip returns below 640 px viewport width or when the main area has less than 240 px per pane plus 6 px per divider. Version 2 settings mirror the first column into the legacy tab fields. Loading an older split layout moves its saved native pane to the front and preserves the order of the other panes.

## Browser checks after changes

Use the named `agent-browser` session attached to Phaia. Bring its bound tab forward before frame-dependent checks; background Chrome tabs can delay rendering.

- Switch between two horizontal tabs; repeat clicks on the active tab.
- Open the switcher, filter, select with Enter, and close with Escape. Filtered dragging must stay disabled and preserve all tabs. With an embedded column focused, the switcher lists and acts on that column's tabs.
- Reorder, pin/unpin, close tabs, and verify saved state survives developer reload.
- Open a tab (Ctrl/Cmd-click a link) and close tabs with the ×, a middle-click, Delete and Close Others: the new tab grows into the track, closed ones collapse, the + follows and the active tab stays in view. With reduced motion requested by the system, both happen at once. Fill the strip, then focus Find or Create so it widens: the active tab stays in view and the strip returns on blur.
- In an embedded pane, switch between a page and a zoomed block. Return to each tab and check its scroll position.
- Split a page, follow an embedded link and a modified bullet click, then try Back/Forward, with the arrow buttons and with the mouse's side buttons over each column: each press steps only the column under the pointer, once. Middle-click a ref and Ctrl/Cmd+Alt-click a ref in both the native and an embedded column; repeat Ctrl/Cmd-click and middle-click with Auto-Focus New Tabs off and check neither view moves. Middle-click blank space still autoscrolls.
- Click the trailing + in each strip with Auto Mode and Auto-Focus New Tabs off. Choose a page, a block and a new page by click and Enter. Re-select an open result, then dismiss a fresh search with Escape or blur and make an ordinary selection. Repeat with the search collapsed to a magnifier. Check that the + stays visible while the tab list scrolls and the empty space after it still accepts drops.
- With an embedded column focused, open an existing page, create a new page, and choose the page the native column already shows from Search, by click and by Enter; each must open in the focused column while the native column keeps its page (or Daily Notes) and scroll, both in its tab strip and in what Roam renders, and the focused column stays focused. Browser Back in the native column must not revisit the result. With the native column focused, Search still opens there.
- Start with one pane. Drop on the left margin, article, then right margin. Only the right margin should split. With two and three panes, try every edge and divider at normal and wide viewport widths. Check the insertion slot, seam highlight, inert center and leftmost edge, and the minimum width for one more pane. Move an active native tab and check the route it leaves behind. Repeat after resizing and check the weights of the adjacent and untouched panes.
- Move the native pane’s last tab to the third strip. Verify the second pane becomes native, its embedded editor is released before native navigation, and the receiving strip stays focused. Try trailing strip reorders and invalid drops over the topbar and article. Check for Import dialogs. Unload during a highlighted drag and check that the highlight disappears.
- Switch Roam's page width (`small`, `medium`, `large`, `full`) with split panes open; verify all panes adopt the centered column width and keep smooth live divider dragging. Drag and double-click a divider.
- With two and three panes, check the tabs share the topbar row with Roam's arrows and icons. Toggle the left and right sidebars and open search (Ctrl/Cmd+U): every topbar control stays visible and clickable. Narrow the last column until its tabs drop to their own row, where the headers form one band in the track color under the bar, then widen it again.
- Focus an embedded block without editing its text, close the native pane, and check the promoted page, scroll and selection. Narrow and widen the window and verify the saved columns return.
- Reload the developer extension repeatedly. Verify one topbar strip and one switcher root. A multi-pane workspace also owns one split root. Unloading must remove all of them and any tab menu.

References: [Roam developer extension API](https://roamdocs.fyi/developer-documentation/roam-depot-extension-api.md), [Roam Alpha API](https://roamdocs.fyi/developer-documentation/roam-alpha-api.md), [Roam documentation index](https://roamdocs.fyi/llms.txt).
