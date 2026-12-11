# Tabs and Panels

Browser-style tabs and side-by-side split panels for Roam Research. Tabs sit directly inside Roam's topbar so you can keep pages and zoomed blocks open without giving up vertical space, and open multiple pages next to each other whenever you need to compare, reference, or draft across notes.

![Zoomed-in view of pill tabs and the new-tab button in Roam's topbar](https://github.com/harpreetchima/roam-tabs-and-panels/raw/main/screenshots/tabs-topbar.png)

## What to Expect

- **Single-row topbar tabs:** Open pages and zoomed blocks appear as tabs in Roam's topbar.
- **Side-by-side split panels:** Open two, three, or more columns next to each other, each with its own tab strip and navigation history.
- **Native Roam stays intact:** The leftmost panel is always Roam's native view, so Daily Notes, Graph Overview, All Pages, and Roam Depot work normally right beside your other panels.
- **Adapts to your theme automatically:** Works out of the box in default Roam as well as [Roam Studio](https://github.com/rcvd/RoamStudio).

---

## Working with Tabs

- **Open in a new tab:** `Ctrl + click` (Windows/Linux), `Cmd + click` (macOS), or **middle-click** any page link, tag, block reference, linked reference header, breadcrumb, or block bullet. Plain clicks open in your current tab.
- **Add a tab with `+`:** Click the `+` button next to any tab strip to open **Find or Create** for that panel. Select an existing page or block, or create a new one, and it opens as a focused tab in that panel.
- **Close tabs:** Click a tab's `×`, **middle-click** any unpinned tab, or press `Delete` / `Backspace` while focused on a tab.
- **Open tabs in the background:** By default, newly opened tabs take focus immediately. Turn off **Auto-Focus New Tabs** in **Settings → Tabs and Panels** (or run `Tabs and Panels: Toggle Auto-Focus New Tabs`) to keep reading your current page while opening links and Search results behind the scenes.
- **Pin tabs:** Right-click a tab → **Pin** (or run `Tabs and Panels: Pin`). Pinned tabs stay grouped on the left and cannot be closed accidentally; click the pin icon to unpin.
- **Reorder and scroll:** Drag tabs left or right to reorder them within their pinned or unpinned group. When many tabs are open, the strip scrolls horizontally with faded edges — plain mouse-wheel scrolling glides sideways without interfering with browser zoom or trackpad gestures.
- **Open in Right Sidebar:** `Shift + click` any tab.
- **Tab menu:** Right-click any tab (or press `Shift + F10` when focused) for **Split Right**, **Close**, **Close Others**, **Close to the Right**, **Copy Page Reference** (**Copy Block Reference** on a block tab), **Open in Sidebar**, and **Pin / Unpin**.
- **Quick Tab Switcher:** Run `Tabs and Panels: Switch Tab...` from the Command Palette (or bind a custom hotkey in **Settings → Hotkeys**) to filter open tabs in the active panel by typing, jump with `Enter`, or drag the `⋮⋮` handle to reorder tabs when unfiltered.
- **Keyboard navigation:** Tab into the strip, move with `←` / `→` / `Home` / `End`, switch with `Enter` / `Space`, close unpinned tabs with `Delete` / `Backspace`, and open the tab menu with `Shift + F10`.

---

## Split Panels

View and edit multiple pages or zoomed blocks side by side, each with its own tab strip.

![Two split panels side by side in Roam Research](https://github.com/harpreetchima/roam-tabs-and-panels/raw/main/screenshots/split-panels.png)

### Opening and Arranging Panels

- **Split from a tab or command:** Right-click any tab → **Split Right**, or run `Tabs and Panels: Split Right` from the Command Palette.
- **Open a link straight into a new panel:** `Ctrl/Cmd + Alt + click` any link to open it in a new panel to the right of the panel you clicked in (falls back to a new tab if the window is too narrow for another column).
- **Drag a tab to split:**
  - From a single page, drag a tab into the **right reading margin** (available at Small, Medium, and Large page widths when at least 32 px of margin is open).
  - Once two or more panels are open, drop a tab on the **right edge of any panel**, the **left edge of any secondary panel**, or **directly on a divider** between panels. A highlighted seam previews where the new panel will appear.
  - Dragging a panel's only tab opens a copy; dragging from a multi-tab panel moves the tab along with its pin and block zoom.
- **Move tabs between panels:** Drag a tab onto another panel's tab strip to move it there. Moving a panel's last tab out closes that panel cleanly.
- **Resize and equalize:** Drag any vertical divider to resize neighboring panels, **double-click** a divider to make all panels equal width, or focus a divider and press `←` / `→`.

### Designed for Roam's Layout

![Three split panels with one tab each sharing Roam's single topbar row](https://github.com/harpreetchima/roam-tabs-and-panels/raw/main/screenshots/three-panels.png)

- **Single-row topbar headers:** Each panel's tabs sit inside Roam's topbar above its own column, automatically clearing Roam's left controls, Find or Create, agent cards, and right-side icons. Headers only drop onto a continuous second row when a narrow window or edge column leaves too little space beside Roam's controls.
- **Independent navigation & history:** Secondary panels render live, editable Roam pages and zoomed blocks with their own `←` / `→` history buttons, `Ctrl/Cmd + O` block navigation, and link modifiers. Your mouse's Back/Forward side buttons step whichever panel the pointer is over (or the focused panel when outside).
- **Calm focus & Search routing:** Unfocused panels gently mute their active tab title so you can tell at a glance where focus sits. Picking or creating a page from **Find or Create** — or clicking a link in the left sidebar — opens it in your focused panel without disturbing the other panels.
- **Synced page widths & narrow windows:** Roam's page width setting (`Small`, `Medium`, `Large`, `Full`) applies uniformly across every panel, centered to each panel's width. If you narrow your window below what fits side by side, your panels are saved and return automatically when you widen it again.

---

## Installation

> **Changing over from Roam Tabs?** Disable or uninstall **Roam Tabs** before enabling **Tabs and Panels** so the two do not conflict. Open tabs and settings do not carry over.

### Roam Depot

Open **Settings → Roam Depot**, search for **Tabs and Panels**, and click **Install**.

### Latest Build (Remote Developer Extension)

To try changes before they reach Roam Depot, load the latest build from `main`:

1. Open **Settings → Roam Depot → Developer Extensions** in Roam Research.
2. Under **Remote Extensions**, add this URL:
   ```
   https://harpreetchima.github.io/roam-tabs-and-panels/
   ```
3. Enable **Tabs and Panels**.

---

## Settings and Commands

### Settings (`Settings → Tabs and Panels`)

| Setting | Description |
| --- | --- |
| **Auto-Focus New Tabs** | On by default. Switch immediately to tabs opened with `Ctrl/Cmd + click` or middle-click; turn off to open them in the background. |
| **Initial Tabs for Visitors** *(Admin)* | Preload a default set of pages for collaborators and public graph visitors. |
| **Collaborator Tabs** *(Admin)* | Allow collaborators to save their own open tabs locally in their browser. |

### Command Palette (`Cmd/Ctrl + P`)

Every command can be bound to a custom shortcut in **Settings → Hotkeys**:

- `Tabs and Panels: Switch Tab...`
- `Tabs and Panels: Split Right`
- `Tabs and Panels: Focus Next Panel`
- `Tabs and Panels: Focus Previous Panel`
- `Tabs and Panels: Close Current Panel`
- `Tabs and Panels: Toggle Auto-Focus New Tabs`
- `Tabs and Panels: Pin`
- `Tabs and Panels: Close Current Tab`
- `Tabs and Panels: Close Other Tabs`
- `Tabs and Panels: Close to the Right`

---

## Optional CSS Customization

Tabs and Panels adapts automatically to default Roam, Roam Studio, Omarchy, and custom themes without extra CSS. If you want to fine-tune the bar in `[[roam/css]]`, two custom properties are available:

- `--roam-tabs-track`: Tint the rounded track behind the pill tabs.
- `--roam-tabs-hairline`: Strengthen or soften the divider line under the topbar.

---

## Credits and License

Originally forked from [Roam Tabs](https://github.com/dawushi97/roam-tabs) (MIT) — thank you for building the foundation this extension grew from.

See [CHANGELOG.md](https://github.com/harpreetchima/roam-tabs-and-panels/blob/main/CHANGELOG.md) for release notes and [LICENSE](https://github.com/harpreetchima/roam-tabs-and-panels/blob/main/LICENSE) for the MIT license.
