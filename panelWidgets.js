// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Real Waybar-equivalent Top Panel Widgets
 *
 * Uses crisp GTK symbolic vector icons (no missing Font Awesome glyphs!)
 * and real live data from Cinnamon/Muffin and /proc.
 */

const Clutter = imports.gi.Clutter;
const GLib = imports.gi.GLib;
const St = imports.gi.St;

var AppDrawerButton = class AppDrawerButton {
    constructor(onOpen) {
        this.actor = new St.Button({
            style_class: 'ubuntusway-drawer-btn',
            reactive: true,
            can_focus: false,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER
        });
        const row = new St.BoxLayout({ vertical: false });
        row.add_child(new St.Icon({
            icon_name: 'view-app-grid-symbolic',
            icon_size: 16,
            icon_type: St.IconType.SYMBOLIC
        }));
        row.add_child(new St.Label({
            text: ' Apps',
            y_align: Clutter.ActorAlign.CENTER
        }));
        this.actor.set_child(row);
        this.actor.connect('clicked', () => {
            if (onOpen) onOpen();
        });
    }

    destroy() {
        if (this.actor) {
            this.actor.destroy();
            this.actor = null;
        }
    }
};

var WorkspaceBar = class WorkspaceBar {
    constructor(callbacks) {
        // { onSwitch(wsIdx), onCycle(delta) }
        this._cb = callbacks;
        this.actor = new St.BoxLayout({
            style_class: 'ubuntusway-ws-bar',
            vertical: false,
            reactive: true,
            y_align: Clutter.ActorAlign.CENTER
        });
        this._buttons = [];

        this.actor.connect('scroll-event', (_a, event) => {
            const dir = event.get_scroll_direction();
            if (dir === Clutter.ScrollDirection.UP && this._cb.onCycle) {
                this._cb.onCycle(-1);
                return Clutter.EVENT_STOP;
            }
            if (dir === Clutter.ScrollDirection.DOWN && this._cb.onCycle) {
                this._cb.onCycle(1);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
    }

    update(totalWs, activeIdx, occupiedSet, urgentSet) {
        const count = Math.max(1, Math.min(10, totalWs || 10));
        if (this._buttons.length !== count) {
            this.actor.destroy_all_children();
            this._buttons = [];
            for (let i = 0; i < count; i++) {
                const idx = i;
                const btn = new St.Button({
                    style_class: 'ubuntusway-ws-btn',
                    label: String(i + 1),
                    reactive: true,
                    can_focus: false,
                    track_hover: true,
                    y_align: Clutter.ActorAlign.CENTER
                });
                btn.connect('clicked', () => {
                    if (this._cb.onSwitch) this._cb.onSwitch(idx);
                });
                this.actor.add_child(btn);
                this._buttons.push(btn);
            }
        }

        for (let i = 0; i < this._buttons.length; i++) {
            const btn = this._buttons[i];
            const isActive = i === activeIdx;
            const isUrgent = urgentSet && urgentSet.has(i);
            const isOccupied = occupiedSet && occupiedSet.has(i);

            if (isUrgent && !isActive) {
                btn.set_style_class_name('ubuntusway-ws-btn ubuntusway-ws-btn-urgent');
            } else if (isActive) {
                btn.set_style_class_name('ubuntusway-ws-btn ubuntusway-ws-btn-active');
            } else if (isOccupied) {
                btn.set_style_class_name('ubuntusway-ws-btn ubuntusway-ws-btn-occupied');
            } else {
                btn.set_style_class_name('ubuntusway-ws-btn');
            }
        }
    }

    destroy() {
        if (this.actor) {
            this.actor.destroy();
            this.actor = null;
            this._buttons = [];
        }
    }
};

var ActiveWindowWidget = class ActiveWindowWidget {
    constructor() {
        this.actor = new St.BoxLayout({
            style_class: 'ubuntusway-active-window',
            vertical: false,
            y_align: Clutter.ActorAlign.CENTER
        });
        this._badge = new St.Label({
            style_class: 'ubuntusway-layout-badge',
            text: '',
            visible: false,
            y_align: Clutter.ActorAlign.CENTER
        });
        this._title = new St.Label({
            text: '',
            y_align: Clutter.ActorAlign.CENTER
        });
        this.actor.add_child(this._badge);
        this.actor.add_child(this._title);
    }

    update(visible, title, layoutTag, maxChars = 42) {
        if (!visible) {
            this.actor.hide();
            return;
        }
        this.actor.show();
        if (layoutTag) {
            this._badge.set_text(layoutTag);
            this._badge.show();
        } else {
            this._badge.hide();
        }
        const raw = (title || '').trim();
        const clipped = raw.length > maxChars ? raw.slice(0, maxChars - 1) + '…' : raw;
        this._title.set_text(clipped);
    }

    destroy() {
        if (this.actor) {
            this.actor.destroy();
            this.actor = null;
            this._badge = null;
            this._title = null;
        }
    }
};

var ModeIndicator = class ModeIndicator {
    constructor(onToggleScratchpad) {
        this.actor = new St.BoxLayout({
            vertical: false,
            y_align: Clutter.ActorAlign.CENTER
        });
        this._modeLabel = new St.Label({
            style_class: 'ubuntusway-mode-badge',
            text: '',
            visible: false,
            y_align: Clutter.ActorAlign.CENTER
        });
        this._scratchBtn = new St.Button({
            style_class: 'ubuntusway-scratch-badge',
            label: '',
            visible: false,
            reactive: true,
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER
        });
        this._scratchBtn.connect('clicked', () => {
            if (onToggleScratchpad) onToggleScratchpad();
        });
        this.actor.add_child(this._modeLabel);
        this.actor.add_child(this._scratchBtn);
    }

    setMode(label) {
        if (label) {
            this._modeLabel.set_text(label);
            this._modeLabel.show();
        } else {
            this._modeLabel.hide();
        }
    }

    setScratchpadCount(count) {
        if (count > 0) {
            this._scratchBtn.set_label(`SP: ${count}`);
            this._scratchBtn.show();
        } else {
            this._scratchBtn.hide();
        }
    }

    destroy() {
        if (this.actor) {
            this.actor.destroy();
            this.actor = null;
            this._modeLabel = null;
            this._scratchBtn = null;
        }
    }
};

/**
 * Live CPU & Memory widgets matching Waybar `cpu` and `memory` modules.
 * Reads `/proc/stat` and `/proc/meminfo` directly (zero subprocess spawn!).
 */
var SystemStatsWidget = class SystemStatsWidget {
    constructor(onClick) {
        this.actor = new St.BoxLayout({
            style_class: 'ubuntusway-stats-box',
            vertical: false,
            y_align: Clutter.ActorAlign.CENTER
        });

        this._cpuBtn = new St.Button({
            style_class: 'ubuntusway-panel-pill',
            label: 'CPU --%',
            reactive: true,
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER
        });
        this._memBtn = new St.Button({
            style_class: 'ubuntusway-panel-pill',
            label: 'MEM --%',
            reactive: true,
            can_focus: false,
            y_align: Clutter.ActorAlign.CENTER
        });

        this._cpuBtn.connect('clicked', () => { if (onClick) onClick(); });
        this._memBtn.connect('clicked', () => { if (onClick) onClick(); });

        this.actor.add_child(this._cpuBtn);
        this.actor.add_child(this._memBtn);

        this._prevIdle = 0;
        this._prevTotal = 0;
        this._timerId = 0;
        this._enabled = true;
    }

    start() {
        this.stop();
        this._sample();
        this._timerId = GLib.timeout_add(GLib.PRIORITY_LOW, 3000, () => {
            if (!this._enabled) return GLib.SOURCE_REMOVE;
            this._sample();
            return GLib.SOURCE_CONTINUE;
        });
    }

    stop() {
        if (this._timerId > 0) {
            GLib.source_remove(this._timerId);
            this._timerId = 0;
        }
    }

    setVisible(visible) {
        this._enabled = !!visible;
        if (visible) {
            this.actor.show();
            if (this._timerId === 0) this.start();
        } else {
            this.stop();
            this.actor.hide();
        }
    }

    _readText(path) {
        try {
            const [ok, bytes] = GLib.file_get_contents(path);
            if (!ok || !bytes) return null;
            return imports.byteArray.toString(bytes);
        } catch (_e) {
            return null;
        }
    }

    _applyStateClass(btn, pct) {
        if (pct >= 90) {
            btn.set_style_class_name('ubuntusway-panel-pill ubuntusway-panel-pill-urgent');
        } else if (pct >= 70) {
            btn.set_style_class_name('ubuntusway-panel-pill ubuntusway-panel-pill-warning');
        } else {
            btn.set_style_class_name('ubuntusway-panel-pill');
        }
    }

    _sample() {
        if (!this._cpuBtn || !this._memBtn) return;

        // CPU
        const stat = this._readText('/proc/stat');
        if (stat) {
            const first = stat.split('\n')[0];
            const nums = first.trim().split(/\s+/).slice(1).map(n => parseInt(n, 10) || 0);
            if (nums.length >= 4) {
                const idle = nums[3] + (nums[4] || 0);
                const total = nums.reduce((a, b) => a + b, 0);
                if (this._prevTotal > 0 && total > this._prevTotal) {
                    const diffTotal = total - this._prevTotal;
                    const diffIdle = idle - this._prevIdle;
                    const pct = Math.max(0, Math.min(100, Math.round((1 - diffIdle / diffTotal) * 100)));
                    this._cpuBtn.set_label(`CPU ${pct}%`);
                    this._applyStateClass(this._cpuBtn, pct);
                }
                this._prevIdle = idle;
                this._prevTotal = total;
            }
        }

        // Memory
        const meminfo = this._readText('/proc/meminfo');
        if (meminfo) {
            let totalKb = 0;
            let availKb = 0;
            for (const line of meminfo.split('\n')) {
                if (line.startsWith('MemTotal:')) totalKb = parseInt(line.split(/\s+/)[1], 10) || 0;
                else if (line.startsWith('MemAvailable:')) availKb = parseInt(line.split(/\s+/)[1], 10) || 0;
            }
            if (totalKb > 0) {
                const pct = Math.max(0, Math.min(100, Math.round(((totalKb - availKb) / totalKb) * 100)));
                this._memBtn.set_label(`MEM ${pct}%`);
                this._applyStateClass(this._memBtn, pct);
            }
        }
    }

    destroy() {
        this.stop();
        if (this.actor) {
            this.actor.destroy();
            this.actor = null;
            this._cpuBtn = null;
            this._memBtn = null;
        }
    }
};

var HelpButton = class HelpButton {
    constructor(onClick) {
        this.actor = new St.Button({
            style_class: 'ubuntusway-panel-pill',
            reactive: true,
            can_focus: false,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER
        });
        this.actor.set_child(new St.Icon({
            icon_name: 'help-about-symbolic',
            icon_size: 15,
            icon_type: St.IconType.SYMBOLIC
        }));
        this.actor.connect('clicked', () => { if (onClick) onClick(); });
    }

    destroy() {
        if (this.actor) { this.actor.destroy(); this.actor = null; }
    }
};

var PowerButton = class PowerButton {
    constructor(onClick) {
        this.actor = new St.Button({
            style_class: 'ubuntusway-power-icon-btn',
            reactive: true,
            can_focus: false,
            track_hover: true,
            y_align: Clutter.ActorAlign.CENTER
        });
        this.actor.set_child(new St.Icon({
            icon_name: 'system-shutdown-symbolic',
            icon_size: 15,
            icon_type: St.IconType.SYMBOLIC
        }));
        this.actor.connect('clicked', () => { if (onClick) onClick(); });
    }

    destroy() {
        if (this.actor) { this.actor.destroy(); this.actor = null; }
    }
};
