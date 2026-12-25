// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Lightweight Yaru-Sway OSD indicator
 * Supports both transient status messages and persistent mode banners (Resize Mode).
 */

const GLib = imports.gi.GLib;
const St = imports.gi.St;
const Main = imports.ui.main;

var OSDController = class OSDController {
    constructor(enabled = true) {
        this._enabled = !!enabled;
        this._hideTimeoutId = 0;
        this._persistent = false;

        this._box = new St.BoxLayout({
            style_class: 'ubuntusway-osd',
            reactive: false,
            visible: false,
            vertical: false
        });
        this._label = new St.Label({
            style_class: 'ubuntusway-osd-label',
            text: ''
        });
        this._box.add_child(this._label);
        Main.uiGroup.add_child(this._box);
    }

    setEnabled(enabled) {
        this._enabled = !!enabled;
        if (!this._enabled && !this._persistent) {
            this.hide();
        }
    }

    _position(monitorIndex = -1) {
        if (!this._box) return;
        let monIdx = monitorIndex;
        if (monIdx < 0 || monIdx >= Main.layoutManager.monitors.length) {
            monIdx = global.display.get_current_monitor();
        }
        const ws = global.workspace_manager.get_active_workspace();
        const area = ws
            ? ws.get_work_area_for_monitor(monIdx)
            : Main.layoutManager.monitors[monIdx];

        const [, natW] = this._box.get_preferred_width(-1);
        const [, natH] = this._box.get_preferred_height(natW);

        if (area) {
            const x = Math.round(area.x + (area.width - natW) / 2);
            const y = Math.round(area.y + area.height - natH - 42);
            this._box.set_position(x, y);
        }

        const parent = this._box.get_parent();
        if (parent) {
            try {
                parent.set_child_above_sibling(this._box, null);
            } catch (_e) {
                // Ignore actor ordering race
            }
        }
    }

    show(text, monitorIndex = -1, durationMs = 850) {
        if (!this._enabled || !this._box || !this._label || this._persistent) return;
        this._clearTimeout();
        this._box.set_style_class_name('ubuntusway-osd');
        this._label.set_text(text);
        this._box.show();
        this._box.opacity = 255;
        this._position(monitorIndex);

        this._hideTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, durationMs, () => {
            this._hideTimeoutId = 0;
            if (this._box && !this._persistent) {
                this._box.hide();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    showPersistent(text, styleClass = 'ubuntusway-osd-resize', monitorIndex = -1) {
        if (!this._box || !this._label) return;
        this._clearTimeout();
        this._persistent = true;
        this._box.set_style_class_name(styleClass);
        this._label.set_text(text);
        this._box.show();
        this._box.opacity = 255;
        this._position(monitorIndex);
    }

    hidePersistent() {
        this._persistent = false;
        this.hide();
    }

    hide() {
        this._clearTimeout();
        if (this._box) {
            this._box.hide();
        }
    }

    _clearTimeout() {
        if (this._hideTimeoutId > 0) {
            GLib.source_remove(this._hideTimeoutId);
            this._hideTimeoutId = 0;
        }
    }

    destroy() {
        this._persistent = false;
        this._clearTimeout();
        if (this._box) {
            const parent = this._box.get_parent();
            if (parent) parent.remove_child(this._box);
            this._box.destroy();
            this._box = null;
            this._label = null;
        }
    }
};
