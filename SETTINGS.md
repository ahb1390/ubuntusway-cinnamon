# Settings Reference (`cinnamon-settings extensions` → Ubuntu Sway Cinnamon)

All settings are stored via Cinnamon's native `ExtensionSettings` schema (`settings-schema.json`) and live-update when changed (or on `Super+Shift+C`).

## Desktop & Panel (Waybar parity)

| Setting | Default | Description |
|---|---|---|
| `enable-top-panel` | `true` | Move Cinnamon's real `panel1` to top with Yaru-Sway styling & widgets (restored on disable) |
| `panel-height` | `37` px | Top panel height (Ubuntu Sway Waybar default: `37px`) |
| `show-window-title` | `true` | Show active window title & layout tag (`[H]`/`[V]`/`[T]`/`[S]`/`[FS]`/`[FLT]`) |
| `show-system-stats` | `true` | Live CPU and Memory usage pills from `/proc` |
| `show-help-button` | `true` | Show Help (`?`) Cheatsheet button |
| `show-power-button` | `true` | Show Power menu button |
| `waybar-clock-format` | `true` | Apply `%e %b %H:%M` format to `calendar@cinnamon.org` (restored on disable) |
| `drawer-columns` | `6` | Columns in the scrollable Application Drawer grid (`4..10`) |
| `drawer-icon-size` | `48` px | Icon size in the Application Drawer (`24..72`) |
| `drawer-show-favorites-strip` | `true` | Show pinned Favorites strip at top of All Applications view |

## Appearance & Gaps

| Setting | Default | Description |
|---|---|---|
| `inner-gap` | `6` px | Space between adjacent tiled windows (Ubuntu Sway default) |
| `outer-gap` | `0` px | Margin from monitor work area edges (Ubuntu Sway default) |
| `smart-gaps` | `true` | Remove gaps when only one tiled window is visible |
| `gap-step-px` | `5` px | Step for `+`/`-` inside Resize Mode |
| `show-border` | `true` | Draw focused border overlay |
| `smart-borders` | `true` | Hide border when only one tiled window is visible |
| `border-floating` | `true` | Also show focused border on floating windows |
| `border-width` | `2` px | Focused border thickness |
| `focused-border-color` | `#317b79` | Yaru-Sway focused color |
| `focused-accent-color` | `#bdc3c7` | Yaru-Sway focused border accent |
| `unfocused-border-color` | `#1b1b1b` | Yaru-Sway unfocused border |
| `unfocused-bg-color` | `#2f2f2f` | Yaru-Sway unfocused background |
| `urgent-color` | `#da4453` | Yaru-Sway urgent color |
| `show-osd` | `true` | Show OSD for Resize Mode, splits, layouts, gaps, and scratchpad |
| `tab-bar-height` | `24` px | Height of Tabbed container header bar |
| `stack-row-height` | `22` px | Height per row in Stacked container header |
| `strip-ssd-decorations` | `true` | X11-only `_MOTIF_WM_HINTS` titlebar removal for SSD windows (restored on float/disable) |

## Tiling & Behavior

| Setting | Default | Description |
|---|---|---|
| `tiling-enabled` | `true` | Master toggle to enable/disable tiling without uninstalling |
| `autotiling-policy` | `ubuntu-sway-hybrid` | `ubuntu-sway-hybrid` (odd auto / even manual), `always`, or `never` |
| `resize-step-px` | `10` px | Directional resize step in Resize Mode |
| `min-window-size-px` | `60` px | Minimum pane dimension when resizing |
| `tile-existing-on-enable` | `true` | Adopt already-open eligible windows when enabled |
| `focus-wrapping` | `true` | Wrap focus inside grouped containers at edge |
| `focus-follows-mouse` | `true` | Set Muffin `focus-mode='sloppy'` while active (restored on disable) |
| `enable-mouse-tiling-drag` | `true` | Enable divider drag handles and `Super` mouse operations |
| `manage-workspaces` | `true` | Ensure 10 static workspaces (restored on disable) |
| `focus-after-move` | `false` | Follow window on `Super+Shift+1..0` (Ubuntu Sway default: `false`) |

## Cinnamon / Muffin Integration & Apps

| Setting | Default | Description |
|---|---|---|
| `override-conflicts` | `true` | Atomically free colliding Cinnamon shortcuts and restore on disable |
| `disable-muffin-snap` | `true` | Disable Muffin `edge-tiling` and `auto-maximize` while active |
| `switch-layout-alt-shift` | `true` | Append `grp:alt_shift_toggle` to `xkb-options` and free `Super+Space` |
| `enable-persian-keysym-aliases` | `true` | Bind Persian (`ir`) keysyms alongside Latin shortcuts |
| `enable-arrow-keys` | `true` | Pair `Super+Arrows` / `Super+Shift+Arrows` with `H/J/K/L` |
| `alt-tab-mode` | `sway-lru` | `sway-lru` (urgent/LRU switch) or `cinnamon-default` |
| `terminal-cmd` | `""` (auto-detect) | Terminal executable (empty = Cinnamon default terminal / `x-terminal-emulator`) |
| `launcher-mode` | `native` | `native` (`St`/`Clutter` wofi-like) or `cinnamon-menu` |
| `floating-exceptions` | `[]` | Extra substring patterns matching `WM_CLASS`, `instance`, `role`, `app_id`, or `title` |

## Keybindings

Every shortcut (focus, move, splits, layouts, focus parent, fullscreen, floating toggle, resize mode, scratchpad, workspace helpers, terminal, launcher, kill, reload, switcher, exit menu) is editable under the **Keybindings** tab.
