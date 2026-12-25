# Ubuntu Sway Cinnamon v2.0

A native, modular **Ubuntu Sway Remix 26.04**-inspired desktop experience for **Linux Mint Cinnamon 6.8** (`ubuntusway-tiler@local`) — combining a **Waybar-style top panel**, a **full scrollable `nwg-drawer`-style Application Grid**, a **keybindings cheatsheet**, **Yaru-Sway visual unification**, and a **full Sway container-tree tiling window manager**.

Cinnamon remains the primary desktop environment — its real System Tray (`systray` + `xapp-status`), NetworkManager, Audio/Volume, Battery/Power, Notifications, Keyboard Layout (`us`/`ir`), and Calendar/Clock applets stay intact inside one single top panel. No Muffin fork, no second window manager, no duplicate panels, no `xdotool`/`wmctrl`, and no Wayland-only tools (`wofi`/`fuzzel`/`nwg-drawer`).

## Desktop & Window Management Features

- **Unified Waybar-style Top Panel (`panel.js`, `panelWidgets.js`)**: reuses Cinnamon's primary `panel1` moved to `top` at `37px` height (`#2f2f2f` bg, `#317b79` Yaru-Sway pills, `Ubuntu` font) — **zero duplicate panels** and **100% real Cinnamon applets** alongside:
  - **Apps button** opening the full Application Drawer
  - **Workspaces `1..10` pills** (active `#317b79`, occupied `#41535B`, urgent `#da4453`, click to switch, scroll wheel to cycle, live keyboard sync)
  - **Active Window title** with live layout badge (`[H]`, `[V]`, `[T]`, `[S]`, `[FS]`, `[FLT]`, `[SP]`)
  - **Center Mode / Scratchpad badge** (`RESIZE`, clickable `SP: N`)
  - **Help (`?`) cheatsheet button**, **live CPU/MEM gauges** (`/proc/stat` + `/proc/meminfo`, warning ≥70%, urgent ≥90%), **Waybar clock format** (`%e %b %H:%M`), and **Power button**
- **Full Scrollable Application Drawer (`appCatalog.js`, `launcher.js`)**:
  - Loads **ALL visible `.desktop` applications** (`Gio.AppInfo.get_all()`, respecting `NoDisplay`/`Hidden`, deduplicating duplicates, dropping malformed entries) — **zero artificial 10-item cap** (verified **103 / 103** apps on this system!).
  - **Real Freedesktop category tabs** built dynamically from `.desktop` `Categories=` (`All`, `Favorites`, `Recent`, `Accessories`, `Development`, `Games`, `Graphics`, `Internet`, `Multimedia`, `Office`, `System`, `Settings`, `Other`).
  - **Pinned Favorites strip**, **Recent launches**, **instant English & Persian search**, **responsive scrollable icon grid** (`St.ScrollView` with safe fallback icons), **2D keyboard navigation** (Arrows, `PageUp`/`PageDown`, `Ctrl+Tab` category cycle, `Ctrl+F`/right-click pin, `Enter` launch, `Esc` clear/close), and **visible launch error banner**.
- **Full Sway Container Tree (`tree.js`, `layout.js`, `tiler.js`)**: `splith`, `splitv`, `tabbed`, `stacked`, `focus parent` (`Super+A`), top-level container switching (`Super+[`/`]`), and Ubuntu Sway 26.04 **hybrid autotiling** (workspaces `1,3,5,7,9` auto; `2,4,6,8,10` manual).
- **Complete Keybindings (`keybindings.js`, `modal.js`)**: `H/J/K/L` + arrow parity, Persian (`ir`) keysym aliases, `Alt+Shift` input switching (`grp:alt_shift_toggle`), physical-keycode **Resize Mode** (`Super+R`, `10px`, `+/-` `5px` gaps), **Keybindings Cheatsheet** (`Super+?`), **Scratchpad**, **10 Workspaces** (`focus_after_move = false`), **Scrollable LRU Switcher** (`Super+P`, zero cap!), **Urgent/LRU `Alt+Tab`**, **Power Menu** (`Super+Shift+E`), and auto-detected system default terminal (`Super+Enter`, passing CWD when supported).
- **Window Rules (`rules.js`, `windowMeta.js`)**: complete port of Ubuntu Sway 26.04 `30-applications-defaults.conf`.
- **Atomic Backup & Restore (`backup.js`)**: saves & restores all modified `gsettings` keys (including `panels-enabled`, `panels-height`, `panel-zone-icon-sizes`, `enabled-applets`, `xkb-options`, `num-workspaces`, `focus-mode`, `mouse-button-modifier`, Muffin snap options, colliding shortcuts, and spice JSON files for `grouped-window-list`, `notifications`, `network`, `calendar`). Preserved across `Super+Shift+C` reloads!

## Architecture (Modular)

| Domain | Modules |
|---|---|
| Core Tiling | `tree.js`, `layout.js`, `workspaces.js`, `rules.js`, `windowMeta.js`, `scratchpad.js`, `tiler.js` |
| Desktop UI | `panel.js`, `panelWidgets.js`, `appCatalog.js`, `launcher.js`, `cheatsheet.js`, `switcher.js`, `powermenu.js`, `decorations.js`, `osd.js` |
| Input / Config | `backup.js`, `keybindings.js`, `modal.js`, `mouse.js`, `terminal.js`, `extension.js` |
| Theme / Setup | `stylesheet.css`, `settings-schema.json`, `metadata.json`, `install.sh` |
| Automated Tests | `tests/test_tree.js`, `tests/test_layout_workspaces.js`, `tests/test_rules.js`, `tests/test_app_catalog.js` |

## Install, Disable, Uninstall & TTY Recovery

## Official Supported Environment

- **OS:** Linux Mint `27` (X11 session)
- **Desktop / WM:** Cinnamon `6.8.x` (tested on `6.8.7`), Muffin `6.8.x` (tested on `6.8.9`)
- Other distributions, Wayland sessions, and untested Cinnamon/Muffin versions are rejected by `install.sh` unless `--force` is passed manually.

## Dependencies

- **Required (all preinstalled on standard Linux Mint 27 Cinnamon):** `cinnamon`, `muffin`, `cjs`, `python3` (stdlib only), `gsettings`, `gdbus`
- **Optional (preinstalled on Mint 27 via `x11-utils`):** `xprop` — enables X11 server-side titlebar stripping (`_MOTIF_WM_HINTS`).
- **No extra `apt`, `pip`, or `npm` packages are required.** All extension imports use stock typelibs (`Clutter`, `Cinnamon`, `Gio`, `GLib`, `Gtk`, `Meta`, `St`).

## Install from Release ZIP, Upgrade, Disable & Uninstall

```bash
unzip ubuntusway-cinnamon-2.0.0.zip
cd ubuntusway-cinnamon-2.0.0
./install.sh --check               # verify Mint 27, Cinnamon/Muffin 6.8.x, X11 & deps
./install.sh --copy --enable       # copy all 26 runtime files into Cinnamon extensions & enable
```

- **Enable separately:** `./install.sh --enable` enables an existing `--copy` or `--symlink` install without replacing its mode.
- **Upgrade over an existing version:** extract the new ZIP and run `./install.sh --copy`, then press **`Alt+F2` → `r` → `Enter`**. Your original Cinnamon backup (`backup.json`) and custom extension settings are preserved.
- **Developer symlink mode:** `./install.sh --symlink --enable`.
- **Check status:** `./install.sh --status`.
- **Disable (restores original Cinnamon desktop):** `./install.sh --disable` (then `Alt+F2` → `r` → `Enter`).
- **Full uninstall & restore:**
  ```bash
  ~/.local/share/cinnamon/extensions/ubuntusway-tiler@local/install.sh --uninstall
  ```
  (Because `--copy` installs `install.sh` into the extension directory, uninstall works even after deleting the extracted ZIP folder.)

**Emergency TTY recovery (`Ctrl+Alt+F3`):**
```bash
~/.local/share/cinnamon/extensions/ubuntusway-tiler@local/install.sh --uninstall
DISPLAY=:0 nohup cinnamon --replace >/dev/null 2>&1 &
```

## Quick-Start Usage Examples

1. **Open apps without leaving the keyboard:** press **`Super + D`** to open the full scrollable Application Grid, type e.g. `calculator` or press arrow keys across categories (`Ctrl+Tab` cycles categories, `Ctrl+F` pins Favorites), then press **`Enter`** to launch (`Esc` clears search first, then closes).
2. **Build a tiled workspace (Workspace 1 — auto-split):** press **`Super + Enter`** for a terminal, open a second app with **`Super + D`**, then open a third — odd workspaces (`1,3,5,7,9`) auto-split by focused container shape, while even workspaces (`2,4,6,8,10`) use manual **`Super + B`** (horizontal) / **`Super + V`** (vertical).
3. **Move focus & rearrange windows (works in US and Persian layouts):** press **`Super + H/J/K/L`** or **`Super + Arrows`** to focus; press **`Super + Shift + H/J/K/L`** or **`Super + Shift + Arrows`** to move the focused window while keeping focus on it. Switch typing layout with **`Alt + Shift`**.
4. **Resize precisely:** press **`Super + R`**, adjust width/height in `10px` steps with `H/J/K/L` or arrows (or adjust inner gaps in `5px` steps with `+`/`-`), then press **`Enter`** or **`Esc`** to exit.
5. **Group windows or stash a scratchpad terminal:** press **`Super + W`** (Tabbed) or **`Super + S`** (Stacked); press **`Super + Shift + -`** to send a window to the Scratchpad and **`Super + -`** to show/hide it from any workspace.
6. **Workspaces & help:** **`Super + 1..0`** switches workspace, **`Super + Shift + 1..0`** sends a window without pulling focus (`focus_after_move = false`), **`Super + Tab`** returns to the previous workspace, **`Super + N`** jumps to the first empty workspace, **`Super + P`** opens the scrollable window switcher, **`Super + ?`** shows the searchable cheatsheet, and **`Super + Shift + E`** opens the confirmed power menu.

## Run Automated Unit Tests

```bash
cjs tests/test_tree.js
cjs tests/test_layout_workspaces.js
cjs tests/test_rules.js
cjs tests/test_app_catalog.js
```

See also: [README.fa.md](README.fa.md), [KEYBINDINGS.md](KEYBINDINGS.md), [SETTINGS.md](SETTINGS.md), [LIMITATIONS.md](LIMITATIONS.md).
