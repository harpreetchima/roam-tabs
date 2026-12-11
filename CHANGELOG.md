# Changelog

## Unreleased

### Added
- Middle-click a link to open it in a new tab in the pane it was clicked in, in Roam's main window and in embedded panes, without browser autoscroll or a new browser tab.
- `Ctrl/Cmd + Alt + click` a link to open it in a new split panel to the right of the clicked panel (falls back to a new tab when the window is too narrow for another panel).
- **Auto-Focus New Tabs** setting and `Tabs and Panels: Toggle Auto-Focus New Tabs` command. Turned off, `Ctrl/Cmd + click` and middle-click add the tab in the background without moving Roam's main window or the panel's view.
- Middle-click any unpinned tab to close it.
- Chrome-style `+` button in each tab strip to open Find or Create and add a page or block as a new focused tab in that panel.
- Drag a tab to an outer reading margin or panel divider to split it into a new panel.
- Mouse Back/Forward side buttons step the split pane under the pointer (or, outside the panes, the focused pane) through its own history; over Roam's native pane they keep the browser's Back/Forward.
- Opening a tab grows it into the strip and closing one collapses it, with the track and the `+` following. Skipped when the system asks for reduced motion.

### Changed
- Renamed the repository to **Roam Tabs and Panels** (`roam-tabs-and-panels`) and the in-Roam extension, Settings tab, and Command Palette prefix to **Tabs and Panels**.
- Tabs are now pills in a rounded track centered on the topbar's midline, level with Find or Create and the icon buttons, replacing the file tabs attached to the bar's bottom line. The selected tab is a raised pill in the page color and the `+` sits beside the track. Split headers that drop to their own row become one band in the track color. Override `--roam-tabs-track` to tint the track; `--roam-tabs-hairline` now only sets the line under the bar.
- Roam's main window and embedded panes resolve link targets with the same rules, now including tags and title-only page refs.
- Pages and blocks opened from Roam's Search (including newly created pages) open in the currently active/focused split pane rather than always opening in the left native pane, and the Tab Switcher palette follows the focused pane.
- Roam's page width settings (`small`, `medium`, `large`, `full`) and theme width rules now apply to all split panes, not just the native pane.

### Removed
- **Auto Mode** setting and `Roam Tabs: Toggle Auto Mode` command. Plain clicks now always navigate the current tab; use `Ctrl/Cmd + click` or middle-click to open a new tab.

### Fixed
- The active tab stays in view when the strip narrows, for example when Find or Create widens on focus or a sidebar opens.
- Split-mode tab headers now share Roam's single topbar row alongside the left arrows and right icons (with automatic fallback to a second row only when an edge column is too narrow).
- Opening a page from Search with an embedded pane focused no longer leaves Roam's native pane showing it too: the native window now steps back to its previous page, Daily Notes or All Pages (falling back to Roam's API when that does not take), instead of only rewriting the URL.
- In default Roam, embedded split panes wrap text at the same width as the native pane. They now mirror Roam's sidebar spacing classes, which collapse the 116 px gutter Roam otherwise reserves beside every block.
- The tab strip follows a light/dark switch even while Roam fades the page background, instead of keeping the previous palette until something else changed.
- **Initial Tabs for Visitors** follows the settings dialog's light or dark mode instead of always rendering dark.
- In a window too narrow for tabs beside Roam's controls, the strip collapses cleanly instead of showing the `+` and pinned tabs under Find or Create.
- Roam's agent-run cards sit after the `+` in the topbar instead of over the tabs, with room kept for them while a card is shown.

## 1.0.0

Initial public release of **Roam Tabs for Roam Studio**, forked from [`dive2Pro/roam-tabs`](https://github.com/dive2Pro/roam-tabs).

### Added
- Multi-column horizontal split panes (**Split Right**, resizable splitters, per-pane connected tab headers sharing Roam's single topbar row, cross-pane tab drag-and-drop, isolated embedded navigation, per-pane `‹`/`›` history, scroll/focus restoration, and native-pane promotion).
- Dedicated block tabs when `Ctrl/Cmd + clicking` on a block bullet, block ref, or zoom path.
- Single-row `.rm-topbar` integration placing tabs inline between left navigation controls and right topbar icons.
- Connected browser-tab styling adapting automatically to Roam Studio, Omarchy, and default Roam in light and dark modes (with `--roam-tabs-hairline` override support).
- Offscreen and folded page suspension in Stack Mode with scroll position, block zoom, and active-editor protection.
- Full keyboard navigation in the horizontal tab strip (`Tab`, `←`/`→`, `Home`/`End`, `Enter`/`Space`, `Delete`/`Backspace`, `Shift+F10`).
- Edge-fade overflow cue and plain-vertical wheel scrolling without intercepting zoom or horizontal trackpad gestures.

### Fixed
- `Ctrl/Cmd + click` new-tab opening on Roam's `mousedown`-driven page/block refs without leaking intent from editor or menu clicks.
- Serialized tab navigation to eliminate out-of-order page opens on rapid tab switches and sync routes when switching from Stack Mode to Horizontal Mode.
- Replaced `react-movable` in the tab switcher with a cancellable UID-keyed drag lifecycle that cleans up listeners on filter, close, or unload.
- Accurate drag-and-drop insertion carets and consistent pin-group ordering across horizontal tabs and the switcher.
- Proper context menu disposal, non-interactive hidden stacks and folded card controls, reliable last-edited block highlighting, immediate collaborator persistence, and complete cleanup on extension unload/reload.
