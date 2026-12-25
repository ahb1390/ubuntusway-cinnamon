# Keybindings Reference (Ubuntu Sway Remix 26.04 Parity)

All letter bindings are registered with both Latin keysyms and hardware-matched Persian (`ir`) keysym aliases (configurable via `enable-persian-keysym-aliases`) to approximate Sway's `bindsym --to-code`. Inside modal interfaces (**Resize Mode**, **Launcher**, **Switcher**, **Power Menu**), hardware evdev/X11 keycodes are matched directly.

## Navigation & Moving Windows

| Action | Keys (Primary) | Keys (Equivalent) |
|---|---|---|
| Focus left | `Super + H` | `Super + ←` |
| Focus down | `Super + J` | `Super + ↓` |
| Focus up | `Super + K` | `Super + ↑` |
| Focus right | `Super + L` | `Super + →` |
| Move window/container left | `Super + Shift + H` | `Super + Shift + ←` |
| Move window/container down | `Super + Shift + J` | `Super + Shift + ↓` |
| Move window/container up | `Super + Shift + K` | `Super + Shift + ↑` |
| Move window/container right | `Super + Shift + L` | `Super + Shift + →` |
| Focus parent container | `Super + A` | — |
| Previous / next top-level container | `Super + [` / `Super + ]` | — |
| Toggle focus tiling ↔ floating | `Super + Space` | — |
| Switch input source (`us` ↔ `ir`) | `Alt + Shift` | (`grp:alt_shift_toggle`, restored on disable) |

## Layouts & Window State

| Action | Shortcut |
|---|---|
| Split horizontal (`splith`) | `Super + B` |
| Split vertical (`splitv`) | `Super + V` |
| Stacked container layout | `Super + S` |
| Tabbed container layout | `Super + W` |
| Toggle split layout (`splith ↔ splitv`, or exit tabbed/stacked) | `Super + E` |
| Toggle fullscreen | `Super + F` |
| Toggle floating ↔ tiling | `Super + Shift + Space` |
| Close focused window | `Super + Shift + Q` |

## Resize Mode (`Super + R`)

Inside Resize Mode (OSD banner visible, matched by hardware keycode):

| Key | Action |
|---|---|
| `H` / `←` | Shrink width by `10px` (configurable) |
| `L` / `→` | Grow width by `10px` |
| `K` / `↑` | Shrink height by `10px` |
| `J` / `↓` | Grow height by `10px` |
| `+` / `=` | Increase inner gaps by `5px` |
| `-` | Decrease inner gaps by `5px` (minimum `0px`) |
| `Enter` / `Escape` | Exit Resize Mode |

## Workspaces (1–10)

| Action | Shortcut |
|---|---|
| Switch to workspace 1–9 | `Super + 1` … `Super + 9` |
| Switch to workspace 10 | `Super + 0` |
| Move window to workspace 1–10 (`focus_after_move = false`) | `Super + Shift + 1` … `Super + Shift + 0` |
| Previous workspace (`back_and_forth`) | `Super + Tab` |
| Switch to first empty workspace | `Super + N` |
| Move window to first empty workspace | `Super + Shift + N` |
| Move window to first empty workspace & follow | `Super + Shift + M` |
| Switch to first empty workspace & open launcher | `Super + Shift + D` |

**Autotiling policy (default `ubuntu-sway-hybrid`):**
- Workspaces `1, 3, 5, 7, 9`: automatic split orientation based on focused container dimensions (`height > width → splitv`, else `splith`).
- Workspaces `2, 4, 6, 8, 10`: manual splitting (`Super+B`/`Super+V`).

## Scratchpad, Apps, Switcher & Session

| Action | Shortcut |
|---|---|
| Move focused window to scratchpad | `Super + Shift + -` |
| Show / cycle / hide scratchpad window | `Super + -` |
| Launch default system terminal in active window CWD | `Super + Enter` |
| Launch terminal in default directory (`$HOME`) | `Super + Shift + Enter` |
| Open full Application Drawer (all apps, grid & categories) | `Super + D` |
| Searchable LRU window switcher (all windows, scrollable) | `Super + P` |
| Toggle Keybindings Cheatsheet | `Super + ?` (`Super + Shift + /`) |
| Immediate urgent / LRU window switch (configurable) | `Alt + Tab` |
| Reload extension config (preserves backup snapshot) | `Super + Shift + C` |
| Session Power Menu (Logout / Restart / Shutdown, confirmed) | `Super + Shift + E` |

## Mouse Interactions

- **Click window:** Focus window (`focus-follows-mouse` sloppy mode enabled while active).
- **Drag floating window:** `Super + Left Drag` (via `mouse-button-modifier = '<Super>'`).
- **Resize floating window:** `Super + Right Drag`.
- **Swap tiled windows:** `Super + Left Drag` onto another tiled window.
- **Resize tiled split divider:** Drag the thin handle between tiled panes (or `Super + Right Drag`).
- **Tabbed / Stacked header bars:** Left-click tab/row to activate; middle-click to close window.
