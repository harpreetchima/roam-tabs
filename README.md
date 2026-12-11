# Roam Tabs for Roam Studio

Browser-style tabs and split panes for Roam Research, integrated directly into Roam's single topbar row and designed to adapt cleanly to [Roam Studio](https://github.com/rcvd/RoamStudio), Omarchy, and default Roam themes in both light and dark modes.

> Forked from [`dive2Pro/roam-tabs`](https://github.com/dive2Pro/roam-tabs) (MIT). If you previously installed the original **Roam Tabs** from Roam Depot, disable or uninstall it before enabling this extension so the two do not conflict.

## What's Different in This Fork

- **Single-Row Topbar Integration:** Tabs sit inline inside Roam's topbar between the left navigation controls (`← →` / sidebar toggle) and the right-side icons — no second toolbar row eating vertical space.
- **New tab (+)** opens Roam’s Find or Create in the chosen pane. Select a page or block to focus its tab there. This also works with Auto Mode and Auto-Focus New Tabs turned off.
- **Pill Tabs:** Tabs sit in a rounded track centered in the topbar, level with Find or Create and the icon buttons, with the `+` beside it. The selected tab is a raised pill in the page color. Opening a tab grows it into the track and closing one collapses it (skipped when your system asks for reduced motion). When split headers need their own row, that row becomes one band in the track color.
- **Automatic Theme Adaptation:** Reads live topbar and page surfaces alongside Roam Studio CSS variables and inherits your graph's typography, updating automatically across theme and light/dark switches (with clean fallbacks in default Roam). You can optionally override `--roam-tabs-track` in custom CSS to tint the tab track, or `--roam-tabs-hairline` to strengthen or soften the line under the bar.
- **Navigation and keyboard access**
  - Serialized tab navigation prevents rapid tab switches from landing on the wrong page.
  - Full listener, observer, context menu, and React root cleanup on extension unload/reload.
  - Reliable `Ctrl/Cmd + click` new-tab opening on Roam's `mousedown`-driven page/block links without leaking intent after editor/menu clicks.
  - Full keyboard access in the tab strip (`Tab`, `←`/`→`, `Home`/`End`, `Enter`/`Space`, `Delete`/`Backspace` to close unpinned tabs, `Shift+F10` for the tab menu).

## Features

### Horizontal Tabs

- **Open in New Tab:** Hold `Ctrl` (Windows/Linux) or `Cmd` (macOS) and click, or middle-click, any page link, tag, block reference, linked reference header, breadcrumb, or bullet. The tab opens in the pane you clicked in. Or enable **Auto Mode** in settings to open links in new tabs on plain click.
- **Open in New Pane:** `Ctrl/Cmd + Alt + click` a link to open it in a new split pane to the right of the pane you clicked in, leaving that pane where it was (it falls back to a new tab when the window is too narrow for another pane).
- **Auto-Focus New Tabs:** On by default. Turn it off in settings (or run `Roam Tabs: Toggle Auto-Focus New Tabs`) to open `Ctrl/Cmd + click` and middle-click tabs in the background. This also works on Search results and keeps both the current tab and the focused pane. Plain clicks always show what you clicked.
- **Open in Right Sidebar:** `Shift + click` any tab.
- **Pin Tabs:** Right-click a tab → **Pin** (or run `Roam Tabs: Pin` from the Command Palette). Pinned tabs stay grouped on the left and cannot be closed accidentally; click the pin icon to unpin.
- **Drag & Drop Reordering:** Drag tabs left or right with an exact insertion caret. Pinned and unpinned groups stay cleanly ordered.
- **Overflow Scrolling:** When many tabs are open, tabs shrink to a readable minimum width, edges fade cleanly, and plain mouse-wheel scrolling glides sideways without hijacking `Ctrl+wheel` zoom or trackpad gestures.
- **Context Menu:** Right-click a tab (or press `Shift+F10` when focused) for **Split Right**, **Close**, **Close Others**, **Close to the Right**, **Copy Page Reference**, **Open in Sidebar**, and **Pin / Unpin**.

### Split Panes (Multi-Column View)

View multiple pages side-by-side with independent tab strips, inspired by Obsidian. Each pane's tabs sit in Roam's topbar row above that pane, between Roam's left and right controls, just like the single strip:

- **Split a Pane:** Right-click any tab → **Split Right**, run `Roam Tabs: Split Right` from the Command Palette, or `Ctrl/Cmd + Alt + click` a link. Evenly sized panes share the available width equally when a new pane opens. After you resize panes to different widths, a split halves the selected pane’s share and keeps its neighbors’ proportions, subject to the 240 px minimum.
- **Drag to Split:** For the first split, drop a tab in the right reading margin. This needs at least 32 px outside the article and a page width other than **Full**. With multiple panes, drop on the right of any pane, the left of any secondary pane, or directly on a divider. At full width or in a narrow margin, aim just inside the pane edge. The highlighted divider shows where the new pane will appear. A divider drop splits the pane on its left. The tab keeps its pin and block zoom. Dragging a pane’s only tab opens a copy.
- **Native + Embedded Hybrid:** The leftmost pane is always Roam's native view (so Daily Notes, Graph Overview, All Pages, and Roam Depot stay live beside your other panes), while secondary panes render live editable Roam pages/blocks with isolated link clicks, `Ctrl/Cmd + click` and middle-click new tabs, `Ctrl/Cmd + O`, and per-pane Back and Forward arrow buttons. Your mouse's Back/Forward side buttons step the pane under the pointer (outside the panes, the focused one); over the native pane they work as browser Back/Forward.
- **Search Opens in the Active Pane:** Pages and blocks chosen from Roam's Search (click or `Enter`; `Ctrl/Cmd` or Auto Mode for a new tab), including newly created pages, open in the focused pane. The native pane keeps its page or Daily Notes.
- **Synced Page Widths:** Roam's page width setting (`small`, `medium`, `large`, `full`) and theme width rules apply uniformly across all split panes, centered to each pane's own width.
- **Cross-Pane Drag & Resize:** Drag tabs between pane headers to reorganize (moving the last tab out closes that pane and keeps focus on the destination strip), drag vertical splitters to resize (double-click to equalize), and cycle focus via `Roam Tabs: Focus Next Pane` / `Focus Previous Pane` / `Close Current Pane`.

### Tab Switcher Palette

- Open via Command Palette (`Roam Tabs: Switch Tab...`) or bind a custom hotkey in Roam's hotkey settings.
- Filter open tabs by typing, select with `Enter`, or close with `Escape`. With split panes, it lists the focused pane's tabs.
- When unfiltered, drag the handle (`⋮⋮`) to reorder tabs directly in the switcher.

### Visitor & Collaborator Settings (Admin Only)

- **Initial Tabs for Visitors:** Configure default pages shown to collaborators and visitors.
- **Collaborator Tabs:** Allow collaborators to persist their own tab state locally in their browser.

## Browser Compatibility

Uses the modern `Navigation` API (`currententrychange`) when available (Chrome, Edge, Safari, Opera) with a `hashchange`/`popstate` fallback for browsers without it.

The [Roam Studio 2.8.2 compatibility audit](./ROAM-STUDIO-AUDIT.md) covers theme tokens, icon mappings and split-header behavior.

## License

MIT — see [LICENSE](./LICENSE). Based on [Roam Tabs](https://github.com/dive2Pro/roam-tabs) by `dive2Pro`.
