// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon v2.0 - Composition Root
 * UUID: ubuntusway-tiler@local
 *
 * Complete desktop experience inspired by Ubuntu Sway Remix 26.04:
 * - Waybar-style top panel (reuses real Cinnamon panel & applets, zero duplication)
 * - Full scrollable nwg-drawer-style Application Grid with real Desktop Entry categories
 * - Container-tree tiling (hybrid autotiling, tabbed/stacked, scratchpad, resize mode)
 * - Searchable LRU switcher, urgent/LRU Alt+Tab, Keybindings Cheatsheet, Power Menu
 * - Atomic BackupManager restoring every single setting & spice on disable/uninstall
 */

const GLib = imports.gi.GLib;
const Extension = imports.ui.extension;
const Settings = imports.ui.settings;

const Me = Extension.getCurrentExtension();
const Backup = Me.imports.backup;
const OSD = Me.imports.osd;
const Modal = Me.imports.modal;
const Terminal = Me.imports.terminal;
const Launcher = Me.imports.launcher;
const Switcher = Me.imports.switcher;
const Cheatsheet = Me.imports.cheatsheet;
const PowerMenu = Me.imports.powermenu;
const Panel = Me.imports.panel;
const Mouse = Me.imports.mouse;
const Keybindings = Me.imports.keybindings;
const Tiler = Me.imports.tiler;

let _metadata = null;
let _instance = null;

function _openSystemMonitor(terminalCmd) {
    for (const cmd of ['gnome-system-monitor', 'xfce4-taskmanager', 'mate-system-monitor']) {
        if (GLib.find_program_in_path(cmd)) {
            try {
                GLib.spawn_async(null, [cmd], null, GLib.SpawnFlags.SEARCH_PATH, null);
                return;
            } catch (_e) { /* try next */ }
        }
    }
    Terminal.launchTerminal(terminalCmd, null, false);
}

class UbuntuSwayExtension {
    constructor(uuid) {
        this._uuid = uuid;
        this._settings = new Settings.ExtensionSettings(this, uuid);
        this._bindSettings();

        this._backup = new Backup.BackupManager('ubuntusway-tiler');
        this._osd = new OSD.OSDController(this.showOsd);

        this._panel = new Panel.TopPanelController(
            this._backup,
            () => this.getConfig(),
            {
                onOpenDrawer: () => this._launcher && this._launcher.open(),
                onSwitchWorkspace: idx => this._tiler && this._tiler.switchWorkspace(idx),
                onCycleWorkspace: delta => this._tiler && this._tiler.cycleWorkspace(delta),
                onToggleScratchpad: () => this._tiler && this._tiler.scratchpadShow(),
                onOpenHelp: () => this._cheatsheet && this._cheatsheet.open(),
                onOpenPower: () => this._powerMenu && this._powerMenu.open(),
                onOpenStats: () => _openSystemMonitor(this.terminalCmd),
                onRequestSync: () => this._tiler && this._tiler.scheduleUIUpdate()
            }
        );

        this._modal = new Modal.ModalManager(
            this._osd,
            () => this.getConfig(),
            {
                onResize: (dir, px) => this._tiler && this._tiler.resizeByPx(dir, px),
                onGapDelta: delta => this._adjustInnerGap(delta),
                onModeChange: label => this._panel && this._panel.setMode(label)
            }
        );

        this._tiler = new Tiler.TilingManager(
            () => this.getConfig(),
            this._osd,
            (info, sx, sy) => this._mouse && this._mouse.startDividerDrag(info, sx, sy),
            state => {
                if (!this._panel) return;
                this._panel.updateWorkspaces(state.totalWs, state.activeIdx, state.occupiedSet, state.urgentSet);
                this._panel.updateActiveWindow(state.activeTitle, state.activeLayoutTag);
                this._panel.setScratchpadCount(state.scratchpadCount);
            }
        );

        this._mouse = new Mouse.MouseController(this._modal, {
            isEnabled: () => this.tilingEnabled && this.enableMouseTilingDrag,
            isTiled: win => this._tiler && this._tiler.isWindowTiled(win),
            onDividerResize: (info, delta) => this._tiler && this._tiler.onDividerResize(info, delta),
            onDividerResizeEnd: () => this._tiler && this._tiler.retileWorkspace(),
            onSwapTiledAt: (win, px, py) => this._tiler && this._tiler.onSwapTiledAt(win, px, py),
            onResizeTiledDelta: (win, op, dx, dy) => this._tiler && this._tiler.onResizeTiledDelta(win, op, dx, dy),
            onSnapBack: win => this._tiler && this._tiler.snapBack(win)
        });

        this._launcher = new Launcher.AppLauncher(this._modal, () => this.getConfig(), this._osd);
        this._cheatsheet = new Cheatsheet.CheatsheetOverlay(this._modal);

        this._switcher = new Switcher.WindowSwitcher(this._modal, {
            getWindowsLRU: () => this._tiler ? this._tiler.getWindowsLRU() : [],
            activateWindow: win => this._tiler && this._tiler.activateWindow(win),
            isUrgent: win => this._tiler ? this._tiler.isUrgent(win) : false,
            getWindowTags: win => this._tiler ? this._tiler.getWindowTags(win) : []
        });

        this._powerMenu = new PowerMenu.PowerMenu(this._modal);

        this._keys = new Keybindings.KeybindingController(
            this._backup,
            () => this.getConfig(),
            {
                focus: dir => this._tiler.focusDirection(dir),
                move: dir => this._tiler.moveDirection(dir),
                setSplit: layout => this._tiler.setSplit(layout),
                setLayout: layout => this._tiler.setLayout(layout),
                toggleSplitLayout: () => this._tiler.toggleSplitLayout(),
                focusParent: () => this._tiler.focusParent(),
                toggleFullscreen: () => this._tiler.toggleFullscreen(),
                focusModeToggle: () => this._tiler.focusModeToggle(),
                toggleFloating: () => this._tiler.toggleFloating(),
                enterResizeMode: () => this._modal.enterResizeMode(),
                scratchpadMove: () => this._tiler.scratchpadMove(),
                scratchpadShow: () => this._tiler.scratchpadShow(),
                switchWorkspace: idx => this._tiler.switchWorkspace(idx),
                moveToWorkspace: idx => this._tiler.moveToWorkspace(idx),
                wsBackAndForth: () => this._tiler.wsBackAndForth(),
                wsEmpty: () => this._tiler.wsEmpty(),
                moveWsEmpty: follow => this._tiler.moveWsEmpty(follow),
                launcherWsEmpty: () => {
                    this._tiler.wsEmpty();
                    this._launcher.open();
                },
                switchTopLevel: delta => this._tiler.switchTopLevel(delta),
                launchTerminal: useCwd => {
                    const focus = global.display.get_focus_window();
                    Terminal.launchTerminal(this.terminalCmd, focus, useCwd);
                },
                openLauncher: () => this._launcher.open(),
                killWindow: () => this._tiler.killWindow(),
                reloadConfig: () => this.reloadConfig(),
                openSwitcher: () => this._switcher.open(),
                switchUrgentOrLRU: () => this._switcher.switchUrgentOrLRU(),
                openHelp: () => this._cheatsheet.open(),
                openExitMenu: () => this._powerMenu.open()
            }
        );
    }

    _adjustInnerGap(delta) {
        const next = Math.max(0, Math.min(64, Math.round((this.innerGap || 0) + delta)));
        if (next !== this.innerGap) {
            this.innerGap = next;
            if (this._tiler) this._tiler.retileAllWorkspaces();
        }
    }

    _bindSettings() {
        const onLayout = () => { if (this._tiler) this._tiler.retileAllWorkspaces(); };
        const onAppearance = () => {
            if (this._osd) this._osd.setEnabled(this.showOsd);
            if (this._tiler) this._tiler.retileAllWorkspaces();
        };
        const onPanel = () => {
            if (this._panel) this._panel.applyConfig(this.getConfig());
            if (this._tiler) this._tiler.scheduleUIUpdate();
        };
        const onToggle = () => { if (this._tiler) this._tiler.applyTilingToggle(this.tilingEnabled); };
        const onKeys = () => { if (this._keys) this._keys.reloadPreservingBackup(); };

        // Desktop & Panel
        this._settings.bind('enable-top-panel', 'enableTopPanel', onPanel);
        this._settings.bind('panel-height', 'panelHeight', onPanel);
        this._settings.bind('show-window-title', 'showWindowTitle', onPanel);
        this._settings.bind('show-system-stats', 'showSystemStats', onPanel);
        this._settings.bind('show-help-button', 'showHelpButton', onPanel);
        this._settings.bind('show-power-button', 'showPowerButton', onPanel);
        this._settings.bind('waybar-clock-format', 'waybarClockFormat', onPanel);

        // Drawer & Apps
        this._settings.bind('launcher-mode', 'launcherMode', null);
        this._settings.bind('drawer-columns', 'drawerColumns', null);
        this._settings.bind('drawer-icon-size', 'drawerIconSize', null);
        this._settings.bind('drawer-show-favorites-strip', 'drawerShowFavoritesStrip', null);
        this._settings.bind('terminal-cmd', 'terminalCmd', null);

        // Tiling & Appearance
        this._settings.bind('tiling-enabled', 'tilingEnabled', onToggle);
        this._settings.bind('inner-gap', 'innerGap', onLayout);
        this._settings.bind('outer-gap', 'outerGap', onLayout);
        this._settings.bind('smart-gaps', 'smartGaps', onLayout);
        this._settings.bind('gap-step-px', 'gapStepPx', null);
        this._settings.bind('show-border', 'showBorder', onAppearance);
        this._settings.bind('smart-borders', 'smartBorders', onAppearance);
        this._settings.bind('border-floating', 'borderFloating', onAppearance);
        this._settings.bind('border-width', 'borderWidth', onAppearance);
        this._settings.bind('focused-border-color', 'focusedBorderColor', onAppearance);
        this._settings.bind('focused-accent-color', 'focusedAccentColor', onAppearance);
        this._settings.bind('unfocused-border-color', 'unfocusedBorderColor', onAppearance);
        this._settings.bind('unfocused-bg-color', 'unfocusedBgColor', onAppearance);
        this._settings.bind('urgent-color', 'urgentColor', onAppearance);
        this._settings.bind('show-osd', 'showOsd', onAppearance);
        this._settings.bind('tab-bar-height', 'tabBarHeight', onLayout);
        this._settings.bind('stack-row-height', 'stackRowHeight', onLayout);
        this._settings.bind('strip-ssd-decorations', 'stripSsdDecorations', onLayout);
        this._settings.bind('autotiling-policy', 'autotilingPolicy', null);
        this._settings.bind('resize-step-px', 'resizeStepPx', null);
        this._settings.bind('min-window-size-px', 'minWindowSizePx', null);
        this._settings.bind('tile-existing-on-enable', 'tileExistingOnEnable', null);
        this._settings.bind('focus-wrapping', 'focusWrapping', null);
        this._settings.bind('focus-follows-mouse', 'focusFollowsMouse', onKeys);
        this._settings.bind('enable-mouse-tiling-drag', 'enableMouseTilingDrag', onKeys);
        this._settings.bind('manage-workspaces', 'manageWorkspaces', onKeys);
        this._settings.bind('focus-after-move', 'focusAfterMove', null);
        this._settings.bind('override-conflicts', 'overrideConflicts', onKeys);
        this._settings.bind('disable-muffin-snap', 'disableMuffinSnap', onKeys);
        this._settings.bind('switch-layout-alt-shift', 'switchLayoutAltShift', onKeys);
        this._settings.bind('enable-persian-keysym-aliases', 'enablePersianAliases', onKeys);
        this._settings.bind('enable-arrow-keys', 'enableArrowKeys', onKeys);
        this._settings.bind('alt-tab-mode', 'altTabMode', onKeys);
        this._settings.bind('floating-exceptions', 'floatingExceptions', onLayout);

        // Keybindings
        this._settings.bind('kb-focus-left', 'kbFocusLeft', onKeys);
        this._settings.bind('kb-focus-down', 'kbFocusDown', onKeys);
        this._settings.bind('kb-focus-up', 'kbFocusUp', onKeys);
        this._settings.bind('kb-focus-right', 'kbFocusRight', onKeys);
        this._settings.bind('kb-move-left', 'kbMoveLeft', onKeys);
        this._settings.bind('kb-move-down', 'kbMoveDown', onKeys);
        this._settings.bind('kb-move-up', 'kbMoveUp', onKeys);
        this._settings.bind('kb-move-right', 'kbMoveRight', onKeys);
        this._settings.bind('kb-split-h', 'kbSplitH', onKeys);
        this._settings.bind('kb-split-v', 'kbSplitV', onKeys);
        this._settings.bind('kb-layout-stacking', 'kbLayoutStacking', onKeys);
        this._settings.bind('kb-layout-tabbed', 'kbLayoutTabbed', onKeys);
        this._settings.bind('kb-layout-toggle-split', 'kbLayoutToggleSplit', onKeys);
        this._settings.bind('kb-focus-parent', 'kbFocusParent', onKeys);
        this._settings.bind('kb-fullscreen', 'kbFullscreen', onKeys);
        this._settings.bind('kb-focus-mode-toggle', 'kbFocusModeToggle', onKeys);
        this._settings.bind('kb-floating-toggle', 'kbFloatingToggle', onKeys);
        this._settings.bind('kb-resize-mode', 'kbResizeMode', onKeys);
        this._settings.bind('kb-scratchpad-move', 'kbScratchpadMove', onKeys);
        this._settings.bind('kb-scratchpad-show', 'kbScratchpadShow', onKeys);
        this._settings.bind('kb-ws-back-and-forth', 'kbWsBackAndForth', onKeys);
        this._settings.bind('kb-ws-empty', 'kbWsEmpty', onKeys);
        this._settings.bind('kb-move-ws-empty', 'kbMoveWsEmpty', onKeys);
        this._settings.bind('kb-move-switch-ws-empty', 'kbMoveSwitchWsEmpty', onKeys);
        this._settings.bind('kb-launcher-ws-empty', 'kbLauncherWsEmpty', onKeys);
        this._settings.bind('kb-top-prev', 'kbTopPrev', onKeys);
        this._settings.bind('kb-top-next', 'kbTopNext', onKeys);
        this._settings.bind('kb-terminal-cwd', 'kbTerminalCwd', onKeys);
        this._settings.bind('kb-terminal-default', 'kbTerminalDefault', onKeys);
        this._settings.bind('kb-launcher', 'kbLauncher', onKeys);
        this._settings.bind('kb-kill', 'kbKill', onKeys);
        this._settings.bind('kb-reload', 'kbReload', onKeys);
        this._settings.bind('kb-window-switcher', 'kbWindowSwitcher', onKeys);
        this._settings.bind('kb-help', 'kbHelp', onKeys);
        this._settings.bind('kb-exit-menu', 'kbExitMenu', onKeys);
    }

    getConfig() {
        return {
            enableTopPanel: this.enableTopPanel,
            panelHeight: this.panelHeight,
            showWindowTitle: this.showWindowTitle,
            showSystemStats: this.showSystemStats,
            showHelpButton: this.showHelpButton,
            showPowerButton: this.showPowerButton,
            waybarClockFormat: this.waybarClockFormat,
            launcherMode: this.launcherMode,
            drawerColumns: this.drawerColumns,
            drawerIconSize: this.drawerIconSize,
            drawerShowFavoritesStrip: this.drawerShowFavoritesStrip,
            terminalCmd: this.terminalCmd,
            tilingEnabled: this.tilingEnabled,
            innerGap: this.innerGap,
            outerGap: this.outerGap,
            smartGaps: this.smartGaps,
            gapStepPx: this.gapStepPx,
            showBorder: this.showBorder,
            smartBorders: this.smartBorders,
            borderFloating: this.borderFloating,
            borderWidth: this.borderWidth,
            focusedBorderColor: this.focusedBorderColor,
            focusedAccentColor: this.focusedAccentColor,
            unfocusedBorderColor: this.unfocusedBorderColor,
            unfocusedBgColor: this.unfocusedBgColor,
            urgentColor: this.urgentColor,
            showOsd: this.showOsd,
            tabBarHeight: this.tabBarHeight,
            stackRowHeight: this.stackRowHeight,
            stripSsdDecorations: this.stripSsdDecorations,
            autotilingPolicy: this.autotilingPolicy,
            resizeStepPx: this.resizeStepPx,
            minWindowSizePx: this.minWindowSizePx,
            tileExistingOnEnable: this.tileExistingOnEnable,
            focusWrapping: this.focusWrapping,
            focusFollowsMouse: this.focusFollowsMouse,
            enableMouseTilingDrag: this.enableMouseTilingDrag,
            manageWorkspaces: this.manageWorkspaces,
            focusAfterMove: this.focusAfterMove,
            overrideConflicts: this.overrideConflicts,
            disableMuffinSnap: this.disableMuffinSnap,
            switchLayoutAltShift: this.switchLayoutAltShift,
            enablePersianAliases: this.enablePersianAliases,
            enableArrowKeys: this.enableArrowKeys,
            altTabMode: this.altTabMode,
            floatingExceptions: this.floatingExceptions,
            kbFocusLeft: this.kbFocusLeft,
            kbFocusDown: this.kbFocusDown,
            kbFocusUp: this.kbFocusUp,
            kbFocusRight: this.kbFocusRight,
            kbMoveLeft: this.kbMoveLeft,
            kbMoveDown: this.kbMoveDown,
            kbMoveUp: this.kbMoveUp,
            kbMoveRight: this.kbMoveRight,
            kbSplitH: this.kbSplitH,
            kbSplitV: this.kbSplitV,
            kbLayoutStacking: this.kbLayoutStacking,
            kbLayoutTabbed: this.kbLayoutTabbed,
            kbLayoutToggleSplit: this.kbLayoutToggleSplit,
            kbFocusParent: this.kbFocusParent,
            kbFullscreen: this.kbFullscreen,
            kbFocusModeToggle: this.kbFocusModeToggle,
            kbFloatingToggle: this.kbFloatingToggle,
            kbResizeMode: this.kbResizeMode,
            kbScratchpadMove: this.kbScratchpadMove,
            kbScratchpadShow: this.kbScratchpadShow,
            kbWsBackAndForth: this.kbWsBackAndForth,
            kbWsEmpty: this.kbWsEmpty,
            kbMoveWsEmpty: this.kbMoveWsEmpty,
            kbMoveSwitchWsEmpty: this.kbMoveSwitchWsEmpty,
            kbLauncherWsEmpty: this.kbLauncherWsEmpty,
            kbTopPrev: this.kbTopPrev,
            kbTopNext: this.kbTopNext,
            kbTerminalCwd: this.kbTerminalCwd,
            kbTerminalDefault: this.kbTerminalDefault,
            kbLauncher: this.kbLauncher,
            kbKill: this.kbKill,
            kbReload: this.kbReload,
            kbWindowSwitcher: this.kbWindowSwitcher,
            kbHelp: this.kbHelp,
            kbExitMenu: this.kbExitMenu
        };
    }

    enable() {
        this._panel.start();
        this._tiler.start();
        this._mouse.start();
        this._keys.register();
        global.log(`[${this._uuid}] Enabled Ubuntu Sway Cinnamon v2.0`);
    }

    retileActiveWorkspace() {
        if (this._tiler) this._tiler.retileWorkspace();
    }

    reloadConfig() {
        if (this._modal) this._modal.forceExit();
        if (this._osd) this._osd.setEnabled(this.showOsd);
        if (this._panel) this._panel.applyConfig(this.getConfig());
        if (this._keys) this._keys.reloadPreservingBackup();
        if (this._tiler) this._tiler.retileAllWorkspaces();
        if (this._osd) this._osd.show('Configuration reloaded', global.display.get_current_monitor(), 800);
        global.log(`[${this._uuid}] Reloaded config (backup preserved)`);
    }

    disable() {
        if (this._modal) { this._modal.destroy(); this._modal = null; }
        if (this._powerMenu) { this._powerMenu.destroy(); this._powerMenu = null; }
        if (this._cheatsheet) { this._cheatsheet.destroy(); this._cheatsheet = null; }
        if (this._switcher) { this._switcher.destroy(); this._switcher = null; }
        if (this._launcher) { this._launcher.destroy(); this._launcher = null; }
        if (this._mouse) { this._mouse.destroy(); this._mouse = null; }
        if (this._keys) { this._keys.destroy(); this._keys = null; }
        if (this._panel) { this._panel.destroy(); this._panel = null; }
        if (this._tiler) { this._tiler.destroy(); this._tiler = null; }
        if (this._backup) { this._backup.restoreAll(); this._backup = null; }
        if (this._osd) { this._osd.destroy(); this._osd = null; }
        if (this._settings) { this._settings.finalize(); this._settings = null; }
        global.log(`[${this._uuid}] Disabled Ubuntu Sway Cinnamon and restored all desktop settings`);
    }
}

function init(metadata) {
    _metadata = metadata;
}

function enable() {
    if (_instance) {
        _instance.disable();
        _instance = null;
    }
    const uuid = (_metadata && _metadata.uuid) || 'ubuntusway-tiler@local';
    _instance = new UbuntuSwayExtension(uuid);
    _instance.enable();

    return {
        retileWorkspace: () => _instance && _instance.retileActiveWorkspace(),
        reloadConfig: () => _instance && _instance.reloadConfig(),
        getCatalogCount: () => _instance && _instance._launcher ? _instance._launcher.getLastCatalogCount() : 0
    };
}

function disable() {
    if (_instance) {
        _instance.disable();
        _instance = null;
    }
}
