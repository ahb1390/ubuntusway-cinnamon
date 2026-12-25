// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Decorations Layer
 *
 * Includes:
 * 1. ActiveBorder: Yaru-Sway 2px focused/urgent overlay with smart_borders support
 * 2. ContainerHeaders: interactive clickable Clutter tab/stack header bars for
 *    tabbed & stacked containers (left-click activates, middle-click closes)
 * 3. DividerHandles: thin interactive handles over split gaps for mouse resize
 * 4. MotifHelper: optional X11-only SSD titlebar stripping via _MOTIF_WM_HINTS
 *    (backed up per XID and restored on float/disable; cleanly skipped on Wayland)
 */

const Clutter = imports.gi.Clutter;
const GLib = imports.gi.GLib;
const Meta = imports.gi.Meta;
const St = imports.gi.St;
const Main = imports.ui.main;
const Extension = imports.ui.extension;

const Me = Extension.getCurrentExtension();
const Layout = Me.imports.layout;

var ActiveBorder = class ActiveBorder {
    constructor(getConfigFn) {
        this._getConfig = getConfigFn;
        this._actor = new St.Bin({
            style_class: 'ubuntusway-border',
            reactive: false,
            visible: false
        });
        global.window_group.add_child(this._actor);
    }

    update(metaWindow, isTiled, visibleTiledCount, isUrgent, effInnerGap, effOuterGap) {
        if (!this._actor) return;
        const cfg = this._getConfig();

        if ((Main.overview && Main.overview.visible) || (Main.expo && Main.expo.visible)) {
            this.hide();
            return;
        }
        if (!metaWindow || metaWindow.minimized) {
            this.hide();
            return;
        }

        const show = Layout.shouldShowBorder(
            cfg,
            metaWindow.is_fullscreen(),
            isTiled,
            visibleTiledCount
        );
        if (!show) {
            this.hide();
            return;
        }

        const ws = metaWindow.get_workspace();
        const activeWs = global.workspace_manager.get_active_workspace();
        if (!ws || (ws !== activeWs && !metaWindow.is_on_all_workspaces())) {
            this.hide();
            return;
        }

        const winActor = metaWindow.get_compositor_private();
        if (!winActor || !winActor.visible) {
            this.hide();
            return;
        }

        const rect = metaWindow.get_frame_rect();
        if (!rect || rect.width <= 0 || rect.height <= 0) {
            this.hide();
            return;
        }

        const bw = Math.max(0, Math.round(cfg.borderWidth || 2));
        const frame = Layout.computeBorderFrame(rect, bw, effInnerGap, effOuterGap);
        const color = isUrgent ? (cfg.urgentColor || '#da4453') : (cfg.focusedBorderColor || '#317b79');

        this._actor.set_style(
            `border: ${bw}px solid ${color}; background-color: transparent; border-radius: 0px;`
        );
        this._actor.set_position(frame.x, frame.y);
        this._actor.set_size(frame.width, frame.height);

        const parent = this._actor.get_parent();
        const winParent = winActor.get_parent();
        if (parent && winParent && parent === winParent) {
            try {
                parent.set_child_above_sibling(this._actor, winActor);
            } catch (_e) {
                // Concurrent actor destroy
            }
        }
        this._actor.show();
    }

    hide() {
        if (this._actor && this._actor.visible) {
            this._actor.hide();
        }
    }

    destroy() {
        if (this._actor) {
            const parent = this._actor.get_parent();
            if (parent) parent.remove_child(this._actor);
            this._actor.destroy();
            this._actor = null;
        }
    }
};

var ContainerHeaders = class ContainerHeaders {
    constructor(callbacks) {
        // { onSelectTab(containerId, index), onCloseWindow(win) }
        this._cb = callbacks;
        this._group = new Clutter.Actor({ name: 'ubuntusway-headers' });
        Main.uiGroup.add_child(this._group);
        this._widgets = [];
    }

    update(headers, isWorkspaceVisible) {
        this.clear();
        if (!isWorkspaceVisible || !headers || headers.length === 0) return;
        if ((Main.overview && Main.overview.visible) || (Main.expo && Main.expo.visible)) return;

        for (let i = 0; i < headers.length; i++) {
            const h = headers[i];
            if (h.height <= 0 || h.width <= 0 || h.items.length === 0) continue;

            const isTabbed = h.layout === 'tabbed';
            const bar = new St.BoxLayout({
                style_class: 'ubuntusway-container-header',
                vertical: !isTabbed,
                reactive: true,
                x: Math.round(h.x),
                y: Math.round(h.y),
                width: Math.round(h.width),
                height: Math.round(h.height)
            });

            const tabWidth = isTabbed ? Math.max(40, Math.floor(h.width / h.items.length)) : h.width;

            for (let j = 0; j < h.items.length; j++) {
                const item = h.items[j];
                let cls;
                if (isTabbed) {
                    cls = item.isUrgent
                        ? 'ubuntusway-tab ubuntusway-tab-urgent'
                        : item.isActive
                            ? 'ubuntusway-tab ubuntusway-tab-active'
                            : 'ubuntusway-tab';
                } else {
                    cls = item.isUrgent
                        ? 'ubuntusway-stack-row ubuntusway-stack-row-urgent'
                        : item.isActive
                            ? 'ubuntusway-stack-row ubuntusway-stack-row-active'
                            : 'ubuntusway-stack-row';
                }

                const maxChars = isTabbed ? Math.max(8, Math.floor(tabWidth / 8)) : Math.max(16, Math.floor(h.width / 8));
                const rawTitle = item.title || '(window)';
                const title = rawTitle.length > maxChars ? rawTitle.slice(0, maxChars - 1) + '…' : rawTitle;

                const btn = new St.Button({
                    style_class: cls,
                    reactive: true,
                    can_focus: false,
                    x_expand: isTabbed,
                    x_fill: true,
                    y_fill: true,
                    height: Math.round(h.rowHeight)
                });
                const lbl = new St.Label({
                    text: title,
                    y_align: Clutter.ActorAlign.CENTER
                });
                btn.set_child(lbl);

                const containerId = h.containerId;
                const childIdx = item.index;
                const winRef = item.window;

                btn.connect('button-press-event', (_actor, event) => {
                    const button = event.get_button();
                    if (button === 1) {
                        if (this._cb.onSelectTab) this._cb.onSelectTab(containerId, childIdx);
                        return Clutter.EVENT_STOP;
                    }
                    if (button === 2 && winRef) {
                        if (this._cb.onCloseWindow) this._cb.onCloseWindow(winRef);
                        return Clutter.EVENT_STOP;
                    }
                    return Clutter.EVENT_PROPAGATE;
                });

                bar.add_child(btn);
            }

            this._group.add_child(bar);
            this._widgets.push(bar);
        }

        // Keep header bars just above global.window_group but below modals/OSD/panels
        const parent = this._group.get_parent();
        if (parent && global.window_group && global.window_group.get_parent() === parent) {
            try {
                parent.set_child_above_sibling(this._group, global.window_group);
            } catch (_e) {
                // Ignore
            }
        }
    }

    clear() {
        for (let i = 0; i < this._widgets.length; i++) {
            try {
                this._group.remove_child(this._widgets[i]);
                this._widgets[i].destroy();
            } catch (_e) {
                // Ignore
            }
        }
        this._widgets = [];
    }

    destroy() {
        this.clear();
        if (this._group) {
            const parent = this._group.get_parent();
            if (parent) parent.remove_child(this._group);
            this._group.destroy();
            this._group = null;
        }
    }
};

var DividerHandles = class DividerHandles {
    constructor(onDragStart) {
        this._onDragStart = onDragStart;
        this._group = new Clutter.Actor({ name: 'ubuntusway-dividers' });
        Main.uiGroup.add_child(this._group);
        this._handles = [];
    }

    update(dividers, enabled) {
        this.clear();
        if (!enabled || !dividers || dividers.length === 0) return;
        if ((Main.overview && Main.overview.visible) || (Main.expo && Main.expo.visible)) return;

        for (let i = 0; i < dividers.length; i++) {
            const d = dividers[i];
            if (d.width <= 0 || d.height <= 0) continue;

            const handle = new St.Widget({
                style_class: 'ubuntusway-divider',
                reactive: true,
                track_hover: true,
                x: Math.round(d.x),
                y: Math.round(d.y),
                width: Math.round(d.width),
                height: Math.round(d.height)
            });

            const info = Object.assign({}, d);
            handle.connect('enter-event', () => {
                global.display.set_cursor(
                    info.orientation === 'splith' ? Meta.Cursor.COL_RESIZE : Meta.Cursor.ROW_RESIZE
                );
            });
            handle.connect('leave-event', () => {
                global.display.set_cursor(Meta.Cursor.DEFAULT);
            });
            handle.connect('button-press-event', (_a, event) => {
                if (event.get_button() === 1 && this._onDragStart) {
                    const [sx, sy] = event.get_coords();
                    this._onDragStart(info, sx, sy);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            });

            this._group.add_child(handle);
            this._handles.push(handle);
        }

        const parent = this._group.get_parent();
        if (parent && global.window_group && global.window_group.get_parent() === parent) {
            try {
                parent.set_child_above_sibling(this._group, global.window_group);
            } catch (_e) {
                // Ignore
            }
        }
    }

    clear() {
        for (let i = 0; i < this._handles.length; i++) {
            try {
                this._group.remove_child(this._handles[i]);
                this._handles[i].destroy();
            } catch (_e) {
                // Ignore
            }
        }
        this._handles = [];
    }

    destroy() {
        this.clear();
        if (this._group) {
            const parent = this._group.get_parent();
            if (parent) parent.remove_child(this._group);
            this._group.destroy();
            this._group = null;
        }
    }
};

/**
 * MotifHelper: optional X11-only SSD titlebar stripping via _MOTIF_WM_HINTS.
 * Never affects CSD windows (GTK3/GTK4/Electron/Firefox) and safely no-ops on Wayland.
 */
var MotifHelper = class MotifHelper {
    constructor() {
        this._isWayland = typeof Meta.is_wayland_compositor === 'function' && Meta.is_wayland_compositor();
        this._hasXprop = !this._isWayland && GLib.find_program_in_path('xprop') !== null;
        this._stripped = new Set(); // xid strings whose decorations were removed by us
    }

    _getXid(win) {
        if (!win || this._isWayland || !this._hasXprop) return null;
        if (typeof win.is_client_decorated === 'function' && win.is_client_decorated()) {
            return null;
        }
        if (typeof win.decorated === 'boolean' && !win.decorated) {
            return null;
        }
        try {
            const xid = win.get_xwindow();
            if (!xid) return null;
            return '0x' + xid.toString(16);
        } catch (_e) {
            return null;
        }
    }

    strip(win) {
        const xid = this._getXid(win);
        if (!xid || this._stripped.has(xid)) return;
        this._stripped.add(xid);
        try {
            GLib.spawn_async(
                null,
                ['xprop', '-id', xid, '-f', '_MOTIF_WM_HINTS', '32c', '-set', '_MOTIF_WM_HINTS', '0x2, 0x0, 0x0, 0x0, 0x0'],
                null,
                GLib.SpawnFlags.SEARCH_PATH | GLib.SpawnFlags.STDOUT_TO_DEV_NULL | GLib.SpawnFlags.STDERR_TO_DEV_NULL,
                null
            );
        } catch (_e) {
            this._stripped.delete(xid);
        }
    }

    restore(win) {
        const xid = this._getXid(win);
        if (!xid || !this._stripped.has(xid)) return;
        this._stripped.delete(xid);
        try {
            GLib.spawn_async(
                null,
                ['xprop', '-id', xid, '-f', '_MOTIF_WM_HINTS', '32c', '-set', '_MOTIF_WM_HINTS', '0x2, 0x0, 0x1, 0x0, 0x0'],
                null,
                GLib.SpawnFlags.SEARCH_PATH | GLib.SpawnFlags.STDOUT_TO_DEV_NULL | GLib.SpawnFlags.STDERR_TO_DEV_NULL,
                null
            );
        } catch (_e) {
            // Ignore
        }
    }

    restoreAll() {
        if (!this._hasXprop) {
            this._stripped.clear();
            return;
        }
        for (const xid of Array.from(this._stripped)) {
            try {
                GLib.spawn_async(
                    null,
                    ['xprop', '-id', xid, '-f', '_MOTIF_WM_HINTS', '32c', '-set', '_MOTIF_WM_HINTS', '0x2, 0x0, 0x1, 0x0, 0x0'],
                    null,
                    GLib.SpawnFlags.SEARCH_PATH | GLib.SpawnFlags.STDOUT_TO_DEV_NULL | GLib.SpawnFlags.STDERR_TO_DEV_NULL,
                    null
                );
            } catch (_e) {
                // Window closed
            }
        }
        this._stripped.clear();
    }
};
