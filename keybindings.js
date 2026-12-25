// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Keybinding, Conflict & Input-Source Manager
 * Delegates all atomic backup/restore persistence to `BackupManager`.
 */

const Cinnamon = imports.gi.Cinnamon;
const GLib = imports.gi.GLib;
const Meta = imports.gi.Meta;
const AppletManager = imports.ui.appletManager;
const Main = imports.ui.main;

const HOTKEY_PREFIX = 'ubuntusway-';

const PERSIAN_KEYSYM_ALIASES = {
    h: 'Arabic_alef',
    j: 'Arabic_teh',
    k: 'Arabic_noon',
    l: 'Arabic_meem',
    b: 'Arabic_thal',
    v: 'Arabic_ra',
    s: 'Arabic_seen',
    w: 'Arabic_sad',
    e: 'Arabic_theh',
    f: 'Arabic_beh',
    a: 'Arabic_sheen',
    r: 'Arabic_qaf',
    n: 'Arabic_dal',
    m: 'Arabic_peh',
    d: 'Farsi_yeh',
    p: 'Arabic_hah',
    q: 'Arabic_dad',
    c: 'Arabic_zain',
    bracketleft: 'Arabic_jeem',
    bracketright: 'Arabic_tcheh'
};

const CONFLICT_TARGETS = [
    { schema: 'org.cinnamon.desktop.keybindings', key: 'looking-glass-keybinding' },
    { schema: 'org.cinnamon.desktop.keybindings', key: 'show-desklets' },
    { schema: 'org.cinnamon.desktop.keybindings.media-keys', key: 'home' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'switch-input-source' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'switch-input-source-backward' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'show-desktop' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'switch-monitor' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'switch-windows' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'switch-windows-backward' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'push-tile-left' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'push-tile-right' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'push-tile-up' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'push-tile-down' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'move-to-monitor-left' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'move-to-monitor-right' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'move-to-monitor-up' },
    { schema: 'org.cinnamon.desktop.keybindings.wm', key: 'move-to-monitor-down' }
];

function normalizeAccel(accel) {
    if (!accel || typeof accel !== 'string') return '';
    const trimmed = accel.trim();
    if (!trimmed) return '';
    const modSet = new Set();
    const modRe = /<([^>]+)>/g;
    let match;
    while ((match = modRe.exec(trimmed)) !== null) {
        let mod = match[1].toLowerCase();
        if (mod === 'primary' || mod === 'ctrl' || mod === 'control') mod = 'control';
        else if (mod === 'super' || mod === 'mod4') mod = 'super';
        else if (mod === 'alt' || mod === 'mod1') mod = 'alt';
        else if (mod === 'shift') mod = 'shift';
        modSet.add(mod);
    }
    const key = trimmed.replace(modRe, '').toLowerCase();
    return Array.from(modSet).sort().map(m => `<${m}>`).join('') + key;
}

function splitBindingString(str) {
    if (!str || typeof str !== 'string') return [];
    return str.split('::').map(s => s.trim()).filter(Boolean);
}

function expandWithPersianAliases(bindings, enabled) {
    if (!enabled) return bindings.slice();
    const out = [];
    const seen = new Set();
    for (const acc of bindings) {
        if (!seen.has(acc)) {
            out.push(acc);
            seen.add(acc);
        }
        const m = acc.match(/^((?:<[^>]+>)+)([A-Za-z]+)$/);
        if (m) {
            const alias = PERSIAN_KEYSYM_ALIASES[m[2].toLowerCase()];
            if (alias) {
                const persianAcc = `${m[1]}${alias}`;
                if (!seen.has(persianAcc)) {
                    out.push(persianAcc);
                    seen.add(persianAcc);
                }
            }
        }
    }
    return out;
}

function _listJsonFiles(dirPath) {
    const out = [];
    try {
        const dir = GLib.Dir.open(dirPath, 0);
        try {
            let name;
            while ((name = dir.read_name()) !== null) {
                if (name.endsWith('.json')) out.push(GLib.build_filenamev([dirPath, name]));
            }
        } finally {
            dir.close();
        }
    } catch (_e) {
        // Directory absent
    }
    return out;
}

var KeybindingController = class KeybindingController {
    constructor(backup, getConfigFn, actions) {
        this._backup = backup;
        this._getConfig = getConfigFn;
        this._actions = actions;
        this._registeredNames = new Set();
        this._registerTimerId = 0;
        this._appletSyncTimerId = 0;
        this._appletSyncTries = 0;
    }

    _collectDesiredBindings(cfg) {
        const items = [
            { id: 'focus-left', bindings: splitBindingString(cfg.kbFocusLeft), cb: () => this._actions.focus('left') },
            { id: 'focus-down', bindings: splitBindingString(cfg.kbFocusDown), cb: () => this._actions.focus('down') },
            { id: 'focus-up', bindings: splitBindingString(cfg.kbFocusUp), cb: () => this._actions.focus('up') },
            { id: 'focus-right', bindings: splitBindingString(cfg.kbFocusRight), cb: () => this._actions.focus('right') },

            { id: 'move-left', bindings: splitBindingString(cfg.kbMoveLeft), cb: () => this._actions.move('left') },
            { id: 'move-down', bindings: splitBindingString(cfg.kbMoveDown), cb: () => this._actions.move('down') },
            { id: 'move-up', bindings: splitBindingString(cfg.kbMoveUp), cb: () => this._actions.move('up') },
            { id: 'move-right', bindings: splitBindingString(cfg.kbMoveRight), cb: () => this._actions.move('right') },

            { id: 'split-h', bindings: splitBindingString(cfg.kbSplitH), cb: () => this._actions.setSplit('splith') },
            { id: 'split-v', bindings: splitBindingString(cfg.kbSplitV), cb: () => this._actions.setSplit('splitv') },
            { id: 'layout-stacking', bindings: splitBindingString(cfg.kbLayoutStacking), cb: () => this._actions.setLayout('stacked') },
            { id: 'layout-tabbed', bindings: splitBindingString(cfg.kbLayoutTabbed), cb: () => this._actions.setLayout('tabbed') },
            { id: 'layout-toggle-split', bindings: splitBindingString(cfg.kbLayoutToggleSplit), cb: () => this._actions.toggleSplitLayout() },
            { id: 'focus-parent', bindings: splitBindingString(cfg.kbFocusParent), cb: () => this._actions.focusParent() },
            { id: 'fullscreen', bindings: splitBindingString(cfg.kbFullscreen), cb: () => this._actions.toggleFullscreen() },
            { id: 'focus-mode-toggle', bindings: splitBindingString(cfg.kbFocusModeToggle), cb: () => this._actions.focusModeToggle() },
            { id: 'floating-toggle', bindings: splitBindingString(cfg.kbFloatingToggle), cb: () => this._actions.toggleFloating() },

            { id: 'resize-mode', bindings: splitBindingString(cfg.kbResizeMode), cb: () => this._actions.enterResizeMode() },
            { id: 'scratchpad-move', bindings: splitBindingString(cfg.kbScratchpadMove), cb: () => this._actions.scratchpadMove() },
            { id: 'scratchpad-show', bindings: splitBindingString(cfg.kbScratchpadShow), cb: () => this._actions.scratchpadShow() },

            { id: 'ws-back-and-forth', bindings: splitBindingString(cfg.kbWsBackAndForth), cb: () => this._actions.wsBackAndForth() },
            { id: 'ws-empty', bindings: splitBindingString(cfg.kbWsEmpty), cb: () => this._actions.wsEmpty() },
            { id: 'move-ws-empty', bindings: splitBindingString(cfg.kbMoveWsEmpty), cb: () => this._actions.moveWsEmpty(false) },
            { id: 'move-switch-ws-empty', bindings: splitBindingString(cfg.kbMoveSwitchWsEmpty), cb: () => this._actions.moveWsEmpty(true) },
            { id: 'launcher-ws-empty', bindings: splitBindingString(cfg.kbLauncherWsEmpty), cb: () => this._actions.launcherWsEmpty() },
            { id: 'top-prev', bindings: splitBindingString(cfg.kbTopPrev), cb: () => this._actions.switchTopLevel(-1) },
            { id: 'top-next', bindings: splitBindingString(cfg.kbTopNext), cb: () => this._actions.switchTopLevel(1) },

            { id: 'terminal-cwd', bindings: splitBindingString(cfg.kbTerminalCwd), cb: () => this._actions.launchTerminal(true) },
            { id: 'terminal-default', bindings: splitBindingString(cfg.kbTerminalDefault), cb: () => this._actions.launchTerminal(false) },
            { id: 'launcher', bindings: splitBindingString(cfg.kbLauncher), cb: () => this._actions.openLauncher() },
            { id: 'kill', bindings: splitBindingString(cfg.kbKill), cb: () => this._actions.killWindow() },
            { id: 'reload', bindings: splitBindingString(cfg.kbReload), cb: () => this._actions.reloadConfig() },
            { id: 'window-switcher', bindings: splitBindingString(cfg.kbWindowSwitcher), cb: () => this._actions.openSwitcher() },
            { id: 'help', bindings: splitBindingString(cfg.kbHelp), cb: () => this._actions.openHelp() },
            { id: 'exit-menu', bindings: splitBindingString(cfg.kbExitMenu), cb: () => this._actions.openExitMenu() }
        ];

        if (cfg.enableArrowKeys) {
            items.push(
                { id: 'arrow-focus-left', bindings: ['<Super>Left'], cb: () => this._actions.focus('left') },
                { id: 'arrow-focus-down', bindings: ['<Super>Down'], cb: () => this._actions.focus('down') },
                { id: 'arrow-focus-up', bindings: ['<Super>Up'], cb: () => this._actions.focus('up') },
                { id: 'arrow-focus-right', bindings: ['<Super>Right'], cb: () => this._actions.focus('right') },
                { id: 'arrow-move-left', bindings: ['<Super><Shift>Left'], cb: () => this._actions.move('left') },
                { id: 'arrow-move-down', bindings: ['<Super><Shift>Down'], cb: () => this._actions.move('down') },
                { id: 'arrow-move-up', bindings: ['<Super><Shift>Up'], cb: () => this._actions.move('up') },
                { id: 'arrow-move-right', bindings: ['<Super><Shift>Right'], cb: () => this._actions.move('right') }
            );
        }

        for (let num = 1; num <= 10; num++) {
            const key = num === 10 ? '0' : String(num);
            const wsIdx = num - 1;
            items.push(
                { id: `ws-${num}`, bindings: [`<Super>${key}`], cb: () => this._actions.switchWorkspace(wsIdx) },
                { id: `move-ws-${num}`, bindings: [`<Super><Shift>${key}`], cb: () => this._actions.moveToWorkspace(wsIdx) }
            );
        }

        if (cfg.altTabMode === 'sway-lru') {
            items.push({
                id: 'alt-tab-lru',
                bindings: ['<Alt>Tab'],
                cb: () => this._actions.switchUrgentOrLRU()
            });
        }

        return items.map(it => ({
            id: it.id,
            bindings: expandWithPersianAliases(it.bindings, cfg.enablePersianAliases),
            cb: it.cb
        }));
    }

    _applySystemOverrides(desiredItems, cfg) {
        if (cfg.disableMuffinSnap) {
            this._backup.setBool('org.cinnamon.muffin', 'edge-tiling', false);
            this._backup.setBool('org.cinnamon.muffin', 'auto-maximize', false);
        }
        if (cfg.manageWorkspaces) {
            this._backup.setInt('org.cinnamon.desktop.wm.preferences', 'num-workspaces', 10);
        }
        if (cfg.focusFollowsMouse) {
            this._backup.setString('org.cinnamon.desktop.wm.preferences', 'focus-mode', 'sloppy');
        }
        if (cfg.enableMouseTilingDrag) {
            this._backup.setString('org.cinnamon.desktop.wm.preferences', 'mouse-button-modifier', '<Super>');
        }
        if (cfg.switchLayoutAltShift) {
            this._backup.appendXkbOption('grp:alt_shift_toggle');
        }

        if (cfg.overrideConflicts) {
            const desiredNorms = new Set();
            for (const item of desiredItems) {
                for (const b of item.bindings) {
                    const n = normalizeAccel(b);
                    if (n) desiredNorms.add(n);
                }
            }
            if (cfg.switchLayoutAltShift) {
                desiredNorms.add('<super>space');
                desiredNorms.add('<shift><super>space');
            }

            const Gio = imports.gi.Gio;
            const source = Gio.SettingsSchemaSource.get_default();
            for (const target of CONFLICT_TARGETS) {
                if (!source || !source.lookup(target.schema, true)) continue;
                const gs = new Gio.Settings({ schema_id: target.schema });
                const cur = gs.get_strv(target.key);
                const filtered = cur.filter(acc => !desiredNorms.has(normalizeAccel(acc)));
                if (filtered.length !== cur.length) {
                    this._backup.setKeybindingStrv(target.schema, target.key, filtered);
                }
            }

            this._overrideSpiceConflicts(desiredNorms);
            this._removeCollidingLiveAppletHotkeys(desiredNorms);
        }
    }

    _overrideSpiceConflicts(desiredNorms) {
        const spiceBase = GLib.build_filenamev([GLib.get_home_dir(), '.config', 'cinnamon', 'spices']);
        const collides = v => {
            if (typeof v !== 'string' || !v.trim()) return false;
            return v.split('::').some(part => desiredNorms.has(normalizeAccel(part)));
        };

        for (const fp of _listJsonFiles(GLib.build_filenamev([spiceBase, 'grouped-window-list@cinnamon.org']))) {
            this._backup.patchSpiceJson(fp, 'super-num-hotkeys', false, v => v === true);
        }
        for (const fp of _listJsonFiles(GLib.build_filenamev([spiceBase, 'notifications@cinnamon.org']))) {
            this._backup.patchSpiceJson(fp, 'keyOpen', '', collides);
            this._backup.patchSpiceJson(fp, 'keyClear', '', collides);
        }
        for (const fp of _listJsonFiles(GLib.build_filenamev([spiceBase, 'network@cinnamon.org']))) {
            this._backup.patchSpiceJson(fp, 'keyOpen', '', collides);
        }
    }

    _removeCollidingLiveAppletHotkeys(desiredNorms) {
        try {
            const kbm = Main.keybindingManager;
            if (!kbm || !kbm.bindings) return;
            const toRemove = [];
            for (const [, entry] of kbm.bindings.entries()) {
                if (!entry || !entry.name || entry.name.startsWith(HOTKEY_PREFIX)) continue;
                if (Array.isArray(entry.bindings) && entry.bindings.some(b => desiredNorms.has(normalizeAccel(b)))) {
                    toRemove.push(entry.name);
                }
            }
            for (const name of toRemove) {
                kbm.removeHotKey(name);
            }
        } catch (e) {
            global.logWarning(`[ubuntusway-tiler@local] Live hotkey cleanup warning: ${e.message}`);
        }
    }

    register() {
        this._clearTimer();
        this._removeHotkeysOnly();
        const cfg = this._getConfig();
        const desired = this._collectDesiredBindings(cfg);
        this._applySystemOverrides(desired, cfg);

        this._registerTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
            this._registerTimerId = 0;
            this._bindAll(desired);
            return GLib.SOURCE_REMOVE;
        });

        // On a fresh profile first boot, applets finish loading asynchronously after
        // extensions and may create spice JSONs or register colliding hotkeys late.
        if (cfg.overrideConflicts && !AppletManager.appletsLoaded) {
            const desiredNorms = new Set();
            for (const item of desired) {
                for (const b of item.bindings) {
                    const n = normalizeAccel(b);
                    if (n) desiredNorms.add(n);
                }
            }
            if (cfg.switchLayoutAltShift) {
                desiredNorms.add('<super>space');
                desiredNorms.add('<shift><super>space');
            }
            this._appletSyncTries = 0;
            this._appletSyncTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                this._appletSyncTries++;
                if (AppletManager.appletsLoaded || this._appletSyncTries >= 40) {
                    this._appletSyncTimerId = 0;
                    if (AppletManager.appletsLoaded) {
                        this._overrideSpiceConflicts(desiredNorms);
                        this._removeCollidingLiveAppletHotkeys(desiredNorms);
                        this._bindMissing(desired);
                    }
                    return GLib.SOURCE_REMOVE;
                }
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _bindMissing(desiredItems) {
        const mode = Cinnamon.ActionMode.NORMAL;
        for (const item of desiredItems) {
            if (!item.bindings || item.bindings.length === 0) continue;
            const name = HOTKEY_PREFIX + item.id;
            if (this._registeredNames.has(name)) continue;
            const ok = Main.keybindingManager.addHotKeyArray(
                name,
                item.bindings,
                item.cb,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                mode
            );
            if (ok) this._registeredNames.add(name);
        }
    }

    reloadPreservingBackup() {
        this.register();
    }

    _bindAll(desiredItems) {
        const mode = Cinnamon.ActionMode.NORMAL;
        for (const item of desiredItems) {
            if (!item.bindings || item.bindings.length === 0) continue;
            const name = HOTKEY_PREFIX + item.id;
            const ok = Main.keybindingManager.addHotKeyArray(
                name,
                item.bindings,
                item.cb,
                Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
                mode
            );
            if (ok) {
                this._registeredNames.add(name);
            } else {
                global.logWarning(`[ubuntusway-tiler@local] Could not bind ${name} (${item.bindings.join(', ')})`);
            }
        }
    }

    _removeHotkeysOnly() {
        for (const name of this._registeredNames) {
            try { Main.keybindingManager.removeHotKey(name); } catch (_e) { /* ignore */ }
        }
        this._registeredNames.clear();
    }

    _clearTimer() {
        if (this._registerTimerId > 0) {
            GLib.source_remove(this._registerTimerId);
            this._registerTimerId = 0;
        }
        if (this._appletSyncTimerId > 0) {
            GLib.source_remove(this._appletSyncTimerId);
            this._appletSyncTimerId = 0;
        }
        this._appletSyncTries = 0;
    }

    destroy() {
        this._clearTimer();
        this._removeHotkeysOnly();
    }
};
