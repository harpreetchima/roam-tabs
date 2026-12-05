# Changelog

## 1.0.0

Initial public release of **Roam Tabs for Roam Studio**, forked from [`dive2Pro/roam-tabs`](https://github.com/dive2Pro/roam-tabs).

### Added
- Multi-column horizontal split panes (**Split Right**, resizable splitters, per-pane connected tab headers, cross-pane tab drag-and-drop, isolated embedded navigation, per-pane `‹`/`›` history, scroll/focus restoration, and native-pane promotion).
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
