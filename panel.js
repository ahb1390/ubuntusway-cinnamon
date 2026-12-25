// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Unified Waybar-style Top Panel Controller
 *
 * Transforms Cinnamon's real primary panel (`panel1`) into an Ubuntu Sway
 * Waybar-styled top bar (37px, #2f2f2f bg, #317b79 pills) while KEEPING
 * Cinnamon's real working applets intact:
 *   systray, xapp-status, notifications, printers, removable-drives,
 *   keyboard (us/ir), network, sound, power/battery, calendar/clock.
 *
 * NO duplicate panel. NO fake System Tray.
 * Every gsettings & spice change goes through BackupManager and is restored
 * cleanly on disable / uninstall.
 */

const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
const AppletManager = imports.ui.appletManager;
const Main = imports.ui.main;
const Extension = imports.ui.extension;

const Me = Extension.getCurrentExtension();
const Widgets = Me.imports.panelWidgets;

// Redundant applets temporarily removed from panel1 when Waybar mode is active
const REPLACED_APPLETS = new Set([
    'menu@cinnamon.org',
    'separator@cinnamon.org',
    'grouped-window-list@cinnamon.org',
    'cornerbar@cinnamon.org',
    'favorites@cinnamon.org'
]);

var TopPanelController = class TopPanelController {
    constructor(backup, getConfigFn, callbacks) {
        // callbacks: { onOpenDrawer, onSwitchWorkspace(idx), onCycleWorkspace(delta),
        //              onToggleScratchpad, onOpenHelp, onOpenPower, onOpenStats }
        this._backup = backup;
        this._getConfig = getConfigFn;
        this._cb = callbacks;

        this._styledPanel = null;
        this._drawerBtn = null;
        this._wsBar = null;
        this._activeWin = null;
        this._modeInd = null;
        this._stats = null;
        this._helpBtn = null;
        this._powerBtn = null;

        this._monitorsSignalId = 0;
        this._panelSettingsSignalId = 0;
        this._attachTimers = [];
        this._appletWaitTimerId = 0;
        this._appletWaitTries = 0;
        this._active = false;
    }

    start() {
        const cfg = this._getConfig();
        if (!cfg.enableTopPanel) return;
        this._active = true;
        this._applySystemPanelLayout(cfg);
        this._attachWidgets(cfg);

        // Cinnamon recreates panel1 asynchronously when panels-enabled changes from bottom -> top
        this._scheduleAttach(250);
        this._scheduleAttach(800);

        if (!this._monitorsSignalId) {
            this._monitorsSignalId = Main.layoutManager.connect('monitors-changed', () => {
                if (this._active) this._scheduleAttach(250);
            });
        }
        if (!this._panelSettingsSignalId) {
            this._panelSettingsSignalId = global.settings.connect('changed::panels-enabled', () => {
                if (this._active) this._scheduleAttach(300);
            });
        }
    }

    _scheduleAttach(delayMs) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._attachTimers = this._attachTimers.filter(t => t !== id);
            if (this._active) this._ensureAttached();
            return GLib.SOURCE_REMOVE;
        });
        this._attachTimers.push(id);
    }

    _clearAttachTimers() {
        for (const id of this._attachTimers) {
            GLib.source_remove(id);
        }
        this._attachTimers = [];
        if (this._appletWaitTimerId > 0) {
            GLib.source_remove(this._appletWaitTimerId);
            this._appletWaitTimerId = 0;
        }
        this._appletWaitTries = 0;
    }

    _getPrimaryPanel() {
        if (Main.panelManager && Array.isArray(Main.panelManager.panels)) {
            const p = Main.panelManager.panels.find(x => x && x.panelId === 1) ||
                Main.panelManager.panels.find(x => !!x);
            if (p) return p;
        }
        return Main.panel || null;
    }

    _applySystemPanelLayout(cfg) {
        const source = Gio.SettingsSchemaSource.get_default();
        if (!source || !source.lookup('org.cinnamon', true)) return;
        const gs = new Gio.Settings({ schema_id: 'org.cinnamon' });

        // 1. Move panel1 to top (preserve any secondary monitor panels untouched)
        const curPanels = gs.get_strv('panels-enabled') || ['1:0:bottom'];
        const nextPanels = curPanels.map(entry => {
            const parts = entry.split(':');
            if (parts[0] === '1') return `1:${parts[1] || '0'}:top`;
            return entry;
        });
        this._backup.setStrv('org.cinnamon', 'panels-enabled', nextPanels);

        // 2. Match Waybar height (37px default)
        const targetH = Math.max(26, Math.min(52, Math.round(cfg.panelHeight || 37)));
        const curHeights = gs.get_strv('panels-height') || ['1:37'];
        const nextHeights = curHeights.map(entry => {
            const parts = entry.split(':');
            if (parts[0] === '1') return `1:${targetH}`;
            return entry;
        });
        if (!nextHeights.some(e => e.startsWith('1:'))) nextHeights.unshift(`1:${targetH}`);
        this._backup.setStrv('org.cinnamon', 'panels-height', nextHeights);

        // 3. Crisp icon sizes (replaces Mint's 48px left-zone dock icon size)
        const curSizesRaw = gs.get_string('panel-zone-icon-sizes') || '[]';
        try {
            const arr = JSON.parse(curSizesRaw);
            const updated = Array.isArray(arr) ? arr.slice() : [];
            const idx = updated.findIndex(x => x && x.panelId === 1);
            const newEntry = { panelId: 1, left: 18, center: 16, right: 16 };
            if (idx >= 0) updated[idx] = newEntry;
            else updated.unshift(newEntry);
            this._backup.setString('org.cinnamon', 'panel-zone-icon-sizes', JSON.stringify(updated));
        } catch (_e) {
            // Keep existing value
        }

        // 4 & 5. Remove redundant panel1 applets & patch Waybar clock format
        // ONLY after AppletManager finishes initial startup, otherwise Cinnamon
        // ignores changed::enabled-applets on a fresh profile's first boot.
        if (AppletManager.appletsLoaded) {
            this._applyAppletLayoutAndClock(cfg);
        } else {
            this._waitForAppletsLoaded();
        }
    }

    _waitForAppletsLoaded() {
        if (this._appletWaitTimerId > 0) return;
        this._appletWaitTries = 0;
        this._appletWaitTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            this._appletWaitTries++;
            if (!this._active) {
                this._appletWaitTimerId = 0;
                return GLib.SOURCE_REMOVE;
            }
            if (AppletManager.appletsLoaded || this._appletWaitTries >= 50) {
                this._appletWaitTimerId = 0;
                if (AppletManager.appletsLoaded) {
                    this._applyAppletLayoutAndClock(this._getConfig());
                    this._ensureAttached();
                } else {
                    global.logWarning('[ubuntusway-tiler@local] Timed out waiting for AppletManager startup');
                }
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _applyAppletLayoutAndClock(cfg) {
        const source = Gio.SettingsSchemaSource.get_default();
        if (!source || !source.lookup('org.cinnamon', true)) return;
        const gs = new Gio.Settings({ schema_id: 'org.cinnamon' });

        // Filter out redundant applets on panel1 while keeping ALL real status/tray applets!
        const curApplets = gs.get_strv('enabled-applets') || [];
        const filteredApplets = curApplets.filter(entry => {
            const parts = entry.split(':');
            const panelId = parts[0];
            const uuid = parts[3];
            if (panelId === 'panel1' && REPLACED_APPLETS.has(uuid)) return false;
            return true;
        });
        this._backup.setStrv('org.cinnamon', 'enabled-applets', filteredApplets);

        // Apply official Ubuntu Sway Waybar clock format on calendar@cinnamon.org
        if (cfg.waybarClockFormat) {
            this._applyWaybarClockFormat();
        }
    }

    _applyWaybarClockFormat() {
        const calDir = GLib.build_filenamev([
            GLib.get_home_dir(), '.config', 'cinnamon', 'spices', 'calendar@cinnamon.org'
        ]);
        try {
            const dir = GLib.Dir.open(calDir, 0);
            try {
                let name;
                while ((name = dir.read_name()) !== null) {
                    if (!name.endsWith('.json')) continue;
                    const fp = GLib.build_filenamev([calDir, name]);
                    this._backup.patchSpiceJson(fp, 'use-custom-format', true);
                    this._backup.patchSpiceJson(fp, 'custom-format', '%e %b %H:%M');
                    this._backup.patchSpiceJson(fp, 'custom-tooltip-format', '%d.%m.%Y %H:%M');
                }
            } finally {
                dir.close();
            }
        } catch (_e) {
            // Calendar spice not present
        }
    }

    _attachWidgets(cfg) {
        const panel = this._getPrimaryPanel();
        if (!panel || !panel.actor) return;

        // Avoid destroying & recreating if already cleanly mounted on this exact panel instance
        if (panel === this._styledPanel && this._wsBar && this._wsBar.actor && this._wsBar.actor.get_parent()) {
            this.applyConfig(cfg);
            return;
        }

        this._detachWidgets();
        this._styledPanel = panel;

        // Style Cinnamon's real panel actor with Yaru-Sway Waybar look
        if (panel.actor.add_style_class_name) {
            panel.actor.add_style_class_name('ubuntusway-panel');
        }

        // Left zone: App Drawer -> Workspaces 1..10 -> Active Window Title
        this._drawerBtn = new Widgets.AppDrawerButton(() => {
            if (this._cb.onOpenDrawer) this._cb.onOpenDrawer();
        });
        this._wsBar = new Widgets.WorkspaceBar({
            onSwitch: idx => this._cb.onSwitchWorkspace && this._cb.onSwitchWorkspace(idx),
            onCycle: delta => this._cb.onCycleWorkspace && this._cb.onCycleWorkspace(delta)
        });
        this._activeWin = new Widgets.ActiveWindowWidget();

        if (panel._leftBox) {
            panel._leftBox.insert_child_at_index(this._drawerBtn.actor, 0);
            panel._leftBox.insert_child_at_index(this._wsBar.actor, 1);
            panel._leftBox.insert_child_at_index(this._activeWin.actor, 2);
        }

        // Center zone: Mode indicator (RESIZE) + Scratchpad badge
        this._modeInd = new Widgets.ModeIndicator(() => {
            if (this._cb.onToggleScratchpad) this._cb.onToggleScratchpad();
        });
        if (panel._centerBox) {
            panel._centerBox.add_child(this._modeInd.actor);
        }

        // Right zone: Help (?) + live CPU/MEM + [real Cinnamon applets] + Power button
        this._helpBtn = new Widgets.HelpButton(() => {
            if (this._cb.onOpenHelp) this._cb.onOpenHelp();
        });
        this._stats = new Widgets.SystemStatsWidget(() => {
            if (this._cb.onOpenStats) this._cb.onOpenStats();
        });
        this._powerBtn = new Widgets.PowerButton(() => {
            if (this._cb.onOpenPower) this._cb.onOpenPower();
        });

        if (panel._rightBox) {
            panel._rightBox.insert_child_at_index(this._helpBtn.actor, 0);
            panel._rightBox.insert_child_at_index(this._stats.actor, 1);
            panel._rightBox.add_child(this._powerBtn.actor);
        }

        this.applyConfig(cfg);
    }

    _ensureAttached() {
        const panel = this._getPrimaryPanel();
        if (!panel) return;
        if (panel !== this._styledPanel || !this._wsBar || !this._wsBar.actor || !this._wsBar.actor.get_parent()) {
            this._attachWidgets(this._getConfig());
            if (typeof this._cb.onRequestSync === 'function') this._cb.onRequestSync();
        }
    }

    applyConfig(cfg) {
        if (!this._active && cfg.enableTopPanel) {
            this.start();
            return;
        }
        if (this._active && !cfg.enableTopPanel) {
            this.stop(false);
            return;
        }
        if (this._helpBtn) {
            if (cfg.showHelpButton) this._helpBtn.actor.show();
            else this._helpBtn.actor.hide();
        }
        if (this._stats) {
            this._stats.setVisible(!!cfg.showSystemStats);
        }
        if (this._powerBtn) {
            if (cfg.showPowerButton) this._powerBtn.actor.show();
            else this._powerBtn.actor.hide();
        }
    }

    updateWorkspaces(totalWs, activeIdx, occupiedSet, urgentSet) {
        if (this._wsBar) {
            this._wsBar.update(totalWs, activeIdx, occupiedSet, urgentSet);
        }
    }

    updateActiveWindow(title, layoutTag) {
        if (!this._activeWin) return;
        const cfg = this._getConfig();
        const mon = Main.layoutManager.primaryMonitor;
        const maxChars = mon && mon.width <= 1366 ? 32 : 52;
        this._activeWin.update(!!cfg.showWindowTitle && !!(title || layoutTag), title, layoutTag, maxChars);
    }

    setMode(label) {
        if (this._modeInd) this._modeInd.setMode(label);
    }

    setScratchpadCount(count) {
        if (this._modeInd) this._modeInd.setScratchpadCount(count);
    }

    _detachWidgets() {
        const removeFromParent = (w) => {
            if (!w || !w.actor) return;
            const p = w.actor.get_parent();
            if (p) p.remove_child(w.actor);
            w.destroy();
        };
        removeFromParent(this._drawerBtn); this._drawerBtn = null;
        removeFromParent(this._wsBar); this._wsBar = null;
        removeFromParent(this._activeWin); this._activeWin = null;
        removeFromParent(this._modeInd); this._modeInd = null;
        removeFromParent(this._stats); this._stats = null;
        removeFromParent(this._helpBtn); this._helpBtn = null;
        removeFromParent(this._powerBtn); this._powerBtn = null;

        if (this._styledPanel && this._styledPanel.actor && this._styledPanel.actor.remove_style_class_name) {
            try {
                this._styledPanel.actor.remove_style_class_name('ubuntusway-panel');
            } catch (_e) {
                // Panel disposed
            }
        }
        this._styledPanel = null;
    }

    stop(fromDestroy = false) {
        this._active = false;
        this._clearAttachTimers();
        if (fromDestroy && this._monitorsSignalId > 0) {
            try { Main.layoutManager.disconnect(this._monitorsSignalId); } catch (_e) { /* ignore */ }
            this._monitorsSignalId = 0;
        }
        if (fromDestroy && this._panelSettingsSignalId > 0) {
            try { global.settings.disconnect(this._panelSettingsSignalId); } catch (_e) { /* ignore */ }
            this._panelSettingsSignalId = 0;
        }
        this._detachWidgets();
    }

    destroy() {
        this.stop(true);
    }
};
