# Real Technical Limitations vs Ubuntu Sway Remix 26.04

This document honestly distinguishes what is **implemented natively**, what is **simulated with trade-offs**, and what is **impossible without modifying Muffin or leaving Cinnamon/X11**.

## 1. Simulated with Documented Trade-offs

| Feature | How It Works | Trade-off / Limitation |
|---|---|---|
| **Tabbed & Stacked Containers** | Clutter `St.BoxLayout` header bars rendered above the container (`frame_rect` shrunk by header height); inactive siblings are minimized and tagged in internal `_tilerHidden` so they are never treated as user-minimized or closed. | Inactive tabs appear minimized in Cinnamon's `grouped-window-list` panel applet. Clicking a minimized tab in the panel unminimizes it and activates its tab cleanly, but brief flicker may occur. |
| **Multi-window Scratchpad** | Floating windows hidden via `minimize()` + internal `_tilerHidden` tracking, saving floating geometry and restoring centered on active workspace. | Hidden scratchpad windows still exist in Cinnamon's window list rather than a true compositor-hidden `__i3_scratch` workspace. |
| **Active Border at `outer_gap = 0`** | Non-reactive `St.Bin` overlay positioned over `global.window_group`. | When `outer_gap` is `0` (Ubuntu Sway default), `pad` clamps to `0` so the `2px` border does not spill off-screen; it overlays the outer `2px` of the window edge. |
| **SSD Titlebar Stripping (`_MOTIF_WM_HINTS`)** | Optional `xprop`-based X11 property toggle on naturally decorated non-CSD windows; restored on float/disable. | X11-only (no-op on Cinnamon Wayland). **Does not strip CSD titlebars** (GTK3/GTK4/libadwaita, Firefox, Chromium, Electron). |
| **Tiled Mouse Resize / Swap** | Thin reactive divider handles between split panes + `grab-op-begin`/`grab-op-end` swap/resize interception on tiled windows. | Not as atomic or smooth as wlroots native drag-resizing inside Sway; Muffin's grab handling may briefly move the window before snapping back/swapping. |
| **Exact `10px` Resize Step** | Pixel delta converted to container weight ratio + `move_resize_frame`. | Apps enforcing `WM_NORMAL_HINTS` (terminal character cell increments or large minimum sizes) round or clamp final pixel geometry. |
| **Global `--to-code` Keybindings (`ir` layout)** | Latin bindings paired with hardware-matched Persian (`ir`) keysym aliases inside Muffin's `addHotKeyArray`; hardware evdev keycodes used inside all modals (`Resize`, `Launcher`, `Switcher`, `Power Menu`). | Cinnamon/Muffin does not expose a native `--to-code` flag for global shortcuts. If a user uses additional non-Latin layouts beyond `us,ir`, extra keysym aliases would be needed. |
| **Terminal CWD (`Super+Enter`)** | Reads `metaWindow.get_pid()`, walks `/proc/<pid>/task/*/children`, resolves deepest `/proc/<child>/cwd`, launches the auto-detected default terminal with its CWD flag when supported (e.g. `velocitty --new-window -d <cwd>` on default Mint 27). | If an application uses a single shared daemon PID across multiple windows, the detected CWD may not match the specific focused window (falls back safely to `$HOME`). |

## 2. Requires Muffin C Changes (Out of Scope for an Extension)

- **Independent per-output workspaces** (e.g., workspace 1 on laptop screen and workspace 3 independently on HDMI). Muffin's `MetaWorkspaceManager` shares one active workspace index across monitors (or locks secondary monitors to sticky).
- **Native container reparenting / window tabbing / hidden scratchpad** without `minimize()` side effects in the panel or Alt-Tab.
- **Native `shortcuts_inhibitor`**, `inhibit_idle fullscreen` per container mark, `popup_during_fullscreen smart`, and native `mouse_warping` on focus transfer.
- **Atomic compositor-level resizing** with zero intermediate geometry flicker.

## 3. Impossible Without Changing the Desktop Architecture

- **Forcing CSD apps to drop client-side titlebars on X11.** (Sway accomplishes this via the Wayland `xdg-decoration` protocol.)
- **Running `swayipc`-dependent Ubuntu Sway binaries directly** (`swayr`, `waybar`'s `sway/*` modules, `autotiling`, `swaykbdd`, `swayosd`, `nwg-displays`, `wofi`, `fuzzel`, `nwg-drawer`). Native Cinnamon equivalents are provided instead.
- **Simultaneously keeping 100% of Cinnamon's panel/applets AND 100% of wlroots/Sway's Wayland compositor behavior.**
