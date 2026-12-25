// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Core Tiling Orchestrator
 *
 * Ties together: TilingTree, Layout, WorkspaceTracker, Rules, ScratchpadManager,
 * ActiveBorder, ContainerHeaders, DividerHandles, MotifHelper, OSD, and LRU tracking.
 *
 * Key invariant: windows minimized internally by tabbed/stacked containers or
 * Scratchpad are tracked in `this._tilerHidden` and NEVER mistaken for user
 * minimizes or closed windows.
 */

const GLib = imports.gi.GLib;
const Meta = imports.gi.Meta;
const Main = imports.ui.main;
const Extension = imports.ui.extension;

const Me = Extension.getCurrentExtension();
const Tree = Me.imports.tree;
const Layout = Me.imports.layout;
const Workspaces = Me.imports.workspaces;
const Rules = Me.imports.rules;
const Scratchpad = Me.imports.scratchpad;
const Decorations = Me.imports.decorations;
const WindowMeta = Me.imports.windowMeta;

function _rectsClose(a, b, tol = 2) {
    return (
        Math.abs(a.x - b.x) <= tol &&
        Math.abs(a.y - b.y) <= tol &&
        Math.abs(a.width - b.width) <= tol &&
        Math.abs(a.height - b.height) <= tol
    );
}

const DIR_TO_META_MOTION = {
    left: Meta.MotionDirection.LEFT,
    right: Meta.MotionDirection.RIGHT,
    up: Meta.MotionDirection.UP,
    down: Meta.MotionDirection.DOWN
};

var TilingManager = class TilingManager {
    constructor(getConfigFn, osd, onDividerDragStart, onPanelStateChanged) {
        this._getConfig = getConfigFn;
        this._osd = osd;
        this._onDividerDragStart = onDividerDragStart;
        this._onPanelStateChanged = onPanelStateChanged;

        // Per-workspace/monitor layout trees
        this._trees = new Map(); // Map<Meta.Workspace, Map<number, Tree.TilingTree>>

        // Tracked windows and signal IDs
        this._windows = new Map(); // Map<Meta.Window, { ws, monitor, signals, lastFloatRect, mark }>
        this._floatingWindows = new Set();
        this._forcedTiledWindows = new Set();
        this._userMinimized = new Set();
        this._tilerHidden = new Set(); // Hidden by tabbed/stacked container OR scratchpad
        this._urgentWindows = new Set();

        // LRU focus ordering (most recent first)
        this._lru = [];
        this._lastFocusByLayer = new Map(); // `${wsIdx}:${mon}:${tiled|float}` -> Meta.Window

        // Workspace tracker (1..10, back_and_forth, first empty)
        const activeWsIdx = global.workspace_manager.get_active_workspace_index();
        this._wsTracker = new Workspaces.WorkspaceTracker(activeWsIdx);

        // Scratchpad manager
        this._scratchpad = new Scratchpad.ScratchpadManager({
            markHidden: w => this._tilerHidden.add(w),
            unmarkHidden: w => this._tilerHidden.delete(w),
            isHidden: w => this._tilerHidden.has(w),
            removeFromTrees: w => this._removeFromAllTrees(w),
            markFloating: (w, flag) => {
                if (flag) {
                    this._floatingWindows.add(w);
                    this._forcedTiledWindows.delete(w);
                    this._motif.restore(w);
                }
            },
            onChanged: () => this.scheduleUIUpdate()
        });

        // Decorations
        this._border = new Decorations.ActiveBorder(getConfigFn);
        this._headers = new Decorations.ContainerHeaders({
            onSelectTab: (containerId, childIdx) => this._selectTabByHeader(containerId, childIdx),
            onCloseWindow: win => this.killWindow(win)
        });
        this._dividers = new Decorations.DividerHandles((info, sx, sy) => {
            if (this._onDividerDragStart) this._onDividerDragStart(info, sx, sy);
        });
        this._motif = new Decorations.MotifHelper();

        // Loop prevention & timers
        this._isApplyingLayout = false;
        this._isChangingVisibility = false;
        this._expectedRects = new Map();
        this._reapplyCounts = new Map();
        this._lastLayoutMeta = new Map(); // `${wsIdx}:${mon}` -> { effInner, effOuter, visibleCount, headers, dividers }

        this._pendingWindowTimers = new Map();
        this._layoutIdleIds = new Set();
        this._uiIdleId = 0;
        this._moveFocusTimerId = 0;

        this._displaySignals = [];
        this._wsManagerSignals = [];
        this._layoutSignals = [];
        this._overviewSignals = [];
        this._expoSignals = [];

        this._destroyed = false;
    }

    start() {
        this._connectGlobalSignals();
        const cfg = this._getConfig();
        if (cfg.tilingEnabled && cfg.tileExistingOnEnable) {
            this._adoptExistingWindows();
        } else {
            this._trackExistingWindowsOnly();
        }
        this.scheduleUIUpdate();
    }

    _connectGlobalSignals() {
        this._displaySignals.push(
            global.display.connect('window-created', (_d, win) => this._onWindowCreated(win)),
            global.display.connect('notify::focus-window', () => this._onFocusChanged()),
            global.display.connect('window-entered-monitor', (_d, monIdx, win) => this._onWindowEnteredMonitor(win, monIdx)),
            global.display.connect('workareas-changed', () => this.retileAllWorkspaces()),
            global.display.connect('restacked', () => this.scheduleUIUpdate()),
            global.display.connect('window-demands-attention', (_d, win) => this._onWindowUrgent(win)),
            global.display.connect('window-marked-urgent', (_d, win) => this._onWindowUrgent(win))
        );

        const wsMgr = global.workspace_manager;
        this._wsManagerSignals.push(
            wsMgr.connect('workspace-switched', () => {
                const idx = wsMgr.get_active_workspace_index();
                this._wsTracker.onSwitched(idx);
                this.retileWorkspace(wsMgr.get_active_workspace());
                this.scheduleUIUpdate();
            }),
            wsMgr.connect('workspace-removed', () => this._pruneRemovedWorkspaces()),
            wsMgr.connect('workspace-added', () => {})
        );

        this._layoutSignals.push(
            Main.layoutManager.connect('monitors-changed', () => this._handleMonitorsChanged())
        );

        if (Main.overview) {
            this._overviewSignals.push(
                Main.overview.connect('showing', () => this._hideOverlays()),
                Main.overview.connect('hidden', () => this.scheduleUIUpdate())
            );
        }
        if (Main.expo) {
            this._expoSignals.push(
                Main.expo.connect('showing', () => this._hideOverlays()),
                Main.expo.connect('hidden', () => this.scheduleUIUpdate())
            );
        }
    }

    _hideOverlays() {
        this._border.hide();
        this._headers.clear();
        this._dividers.clear();
    }

    _getTree(ws, monIdx, create = true) {
        if (!ws) return null;
        let monMap = this._trees.get(ws);
        if (!monMap) {
            if (!create) return null;
            monMap = new Map();
            this._trees.set(ws, monMap);
        }
        let tree = monMap.get(monIdx);
        if (!tree && create) {
            tree = new Tree.TilingTree(Tree.LAYOUT_SPLITH);
            monMap.set(monIdx, tree);
        }
        return tree || null;
    }

    _extractMeta(win, ignoreUserExceptions = false) {
        const cfg = this._getConfig();
        return WindowMeta.extractRuleMeta(win, cfg.floatingExceptions || [], ignoreUserExceptions);
    }

    _evaluateRules(win, ignoreForced = false) {
        const forceTile = !ignoreForced && this._forcedTiledWindows.has(win);
        return Rules.evaluateWindow(this._extractMeta(win, forceTile));
    }

    _shouldTile(win) {
        const cfg = this._getConfig();
        if (!cfg.tilingEnabled || !win) return false;
        if (this._scratchpad.has(win)) return false;
        if (this._userMinimized.has(win)) return false;
        if (this._floatingWindows.has(win) && !this._forcedTiledWindows.has(win)) return false;
        // Do NOT exclude windows merely because WE hid them in tabbed/stacked!
        if (win.minimized && !this._tilerHidden.has(win)) return false;

        const decision = this._evaluateRules(win);
        return decision.action === 'tile';
    }

    _makeAutoSplitFn(ws) {
        const cfg = this._getConfig();
        if (!ws) return null;
        if (!Workspaces.isAutotilingWorkspace(ws.index(), cfg.autotilingPolicy)) {
            return null;
        }
        return (logicalRect) => Layout.computeAutoSplitOrientation(logicalRect);
    }

    /**
     * Refresh logical `_nodeRects` before inserting into a tree so Ubuntu Sway
     * hybrid autotiling always sees accurate focused container dimensions (even
     * when adopting multiple existing windows or opening windows back-to-back).
     */
    _insertIntoTree(tree, ws, monIdx, win, explicitLayout = null) {
        if (!tree || !win) return false;
        const cfg = this._getConfig();
        if (ws && monIdx >= 0 && !tree.isEmpty()) {
            const area = ws.get_work_area_for_monitor(monIdx);
            if (area && area.width > 0 && area.height > 0) {
                Layout.computeTreeLayout(tree, area, cfg);
            }
        }
        const ok = tree.insert(win, explicitLayout, this._makeAutoSplitFn(ws));
        if (ok && ws && monIdx >= 0) {
            const area = ws.get_work_area_for_monitor(monIdx);
            if (area && area.width > 0 && area.height > 0) {
                Layout.computeTreeLayout(tree, area, cfg);
            }
        }
        return ok;
    }

    _trackWindow(win) {
        if (!win || this._windows.has(win)) return;
        const info = {
            ws: win.get_workspace(),
            monitor: win.get_monitor(),
            signals: [],
            lastFloatRect: null,
            mark: null,
            ruleAppliedOnce: false
        };
        this._windows.set(win, info);

        info.signals.push(
            win.connect('unmanaged', () => this._onWindowUnmanaged(win)),
            win.connect('notify::minimized', () => this._onWindowMinimizedChanged(win)),
            win.connect('notify::fullscreen', () => this._onWindowFullscreenChanged(win)),
            win.connect('workspace-changed', () => this._onWindowWorkspaceChanged(win)),
            win.connect('notify::title', () => this._onWindowTitleChanged(win)),
            win.connect('notify::wm-class', () => this._onWindowEligibilityChanged(win)),
            win.connect('notify::urgent', () => {
                if (win.urgent) this._onWindowUrgent(win);
                else this._urgentWindows.delete(win);
                this.scheduleUIUpdate();
            }),
            win.connect('size-changed', () => this._onWindowGeometryChanged(win)),
            win.connect('position-changed', () => this._onWindowGeometryChanged(win))
        );
    }

    _untrackWindow(win) {
        this._cancelPendingTimer(win);
        this._expectedRects.delete(win);
        this._reapplyCounts.delete(win);
        this._floatingWindows.delete(win);
        this._forcedTiledWindows.delete(win);
        this._userMinimized.delete(win);
        this._tilerHidden.delete(win);
        this._urgentWindows.delete(win);
        this._lru = this._lru.filter(w => w !== win);
        this._scratchpad.onWindowUnmanaged(win);

        const info = this._windows.get(win);
        if (!info) return;
        for (const id of info.signals) {
            try { win.disconnect(id); } catch (_e) { /* disposed */ }
        }
        this._windows.delete(win);
    }

    _cancelPendingTimer(win) {
        const entry = this._pendingWindowTimers.get(win);
        if (entry && entry.id > 0) GLib.source_remove(entry.id);
        this._pendingWindowTimers.delete(win);
    }

    _trackExistingWindowsOnly() {
        const actors = global.get_window_actors();
        for (const a of actors) {
            const win = a.get_meta_window();
            if (win) {
                this._trackWindow(win);
                this._recordLRU(win, false);
            }
        }
    }

    _adoptExistingWindows() {
        const wsMgr = global.workspace_manager;
        for (let i = 0; i < wsMgr.get_n_workspaces(); i++) {
            const ws = wsMgr.get_workspace_by_index(i);
            if (!ws) continue;
            const wins = ws.list_windows().slice().sort((a, b) => {
                const ra = a.get_frame_rect();
                const rb = b.get_frame_rect();
                if (Math.abs(ra.x - rb.x) > 40) return ra.x - rb.x;
                return ra.y - rb.y;
            });

            for (const win of wins) {
                this._trackWindow(win);
                this._recordLRU(win, false);
                const decision = this._evaluateRules(win);
                this._applyPostRuleActions(win, decision, false);
                if (decision.action === 'tile' && !win.minimized) {
                    const mon = win.get_monitor() >= 0 ? win.get_monitor() : 0;
                    const tree = this._getTree(ws, mon, true);
                    this._insertIntoTree(tree, ws, mon, win);
                    const info = this._windows.get(win);
                    if (info) {
                        info.ws = ws;
                        info.monitor = mon;
                        info.ruleAppliedOnce = true;
                    }
                    if (this._getConfig().stripSsdDecorations) {
                        this._motif.strip(win);
                    }
                }
            }
            this._applyWorkspaceLayout(ws);
        }

        const focus = global.display.get_focus_window();
        if (focus) {
            this._recordLRU(focus, true);
            const tree = this._getTree(focus.get_workspace(), focus.get_monitor(), false);
            if (tree) tree.setActiveWindow(focus);
        }
    }

    _applyPostRuleActions(win, decision, isNew) {
        const info = this._windows.get(win);
        if (info && decision.mark) info.mark = decision.mark;

        if (decision.sticky) {
            try { win.stick(); } catch (_e) { /* ignore */ }
        }
        if (decision.moveToScratchpad) {
            this._scratchpad.send(win);
            return true;
        }
        if (decision.action === 'float' && isNew && (decision.resize || decision.center)) {
            const ws = win.get_workspace() || global.workspace_manager.get_active_workspace();
            const mon = win.get_monitor() >= 0 ? win.get_monitor() : global.display.get_current_monitor();
            const area = ws ? ws.get_work_area_for_monitor(mon) : null;
            if (area) {
                const cur = win.get_frame_rect();
                let w = cur.width;
                let h = cur.height;
                if (decision.resize) {
                    if (decision.resize.unit === 'ppt') {
                        w = Math.round(area.width * (decision.resize.width / 100));
                        h = Math.round(area.height * (decision.resize.height / 100));
                    } else {
                        w = Math.min(decision.resize.width, area.width - 20);
                        h = Math.min(decision.resize.height, area.height - 20);
                    }
                }
                const x = decision.center ? Math.round(area.x + (area.width - w) / 2) : cur.x;
                const y = decision.center ? Math.round(area.y + (area.height - h) / 2) : cur.y;
                try {
                    win.move_resize_frame(false, x, y, w, h);
                } catch (_e) { /* ignore */ }
            }
        }
        return false;
    }

    _onWindowCreated(win) {
        if (!win || this._destroyed) return;
        this._trackWindow(win);
        this._scheduleInitialTile(win, 0);
    }

    _scheduleInitialTile(win, retries) {
        this._cancelPendingTimer(win);
        if (this._destroyed || !this._windows.has(win)) return;

        const delay = retries === 0 ? 35 : 40;
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._pendingWindowTimers.delete(win);
            if (this._destroyed || !this._windows.has(win)) return GLib.SOURCE_REMOVE;

            const actor = win.get_compositor_private();
            const rect = win.get_frame_rect();
            const ready = actor && actor.visible && rect && rect.width > 10 && rect.height > 10;
            if (!ready && retries < 18) {
                this._scheduleInitialTile(win, retries + 1);
                return GLib.SOURCE_REMOVE;
            }

            const decision = this._evaluateRules(win);
            const info = this._windows.get(win);
            if (info) info.ruleAppliedOnce = true;

            if (decision.action === 'ignore') return GLib.SOURCE_REMOVE;

            if (this._applyPostRuleActions(win, decision, true)) {
                return GLib.SOURCE_REMOVE;
            }

            if (decision.action !== 'tile' || !this._getConfig().tilingEnabled || win.minimized) {
                this._recordLRU(win, win.has_focus());
                this.scheduleUIUpdate();
                return GLib.SOURCE_REMOVE;
            }

            const ws = win.get_workspace();
            const mon = win.get_monitor();
            if (!ws || mon < 0) return GLib.SOURCE_REMOVE;

            if (info) {
                info.ws = ws;
                info.monitor = mon;
            }

            const tree = this._getTree(ws, mon, true);
            if (!tree.hasWindow(win)) {
                // Insert relative to previously focused node in this tree (if any)
                const focus = global.display.get_focus_window();
                if (focus && focus !== win && tree.hasWindow(focus)) {
                    // Only reset activeNode to focus leaf if user hasn't explicitly focused a parent container!
                    if (!tree.activeNode || tree.activeNode.type !== 'container') {
                        tree.setActiveWindow(focus);
                    }
                }

                // Hybrid autotiling (exact Ubuntu Sway 26.04: odd auto, even manual)
                this._insertIntoTree(tree, ws, mon, win);
                if (this._getConfig().stripSsdDecorations) {
                    this._motif.strip(win);
                }
                this._applyTreeLayout(ws, mon);
                if (win.has_focus()) {
                    tree.setActiveWindow(win);
                    this._recordLRU(win, true);
                }
                this.scheduleUIUpdate();
            }

            return GLib.SOURCE_REMOVE;
        });

        this._pendingWindowTimers.set(win, { id, retries });
    }

    _onWindowUnmanaged(win) {
        const info = this._windows.get(win);
        const ws = info ? info.ws : null;
        const mon = info ? info.monitor : -1;

        this._removeFromAllTrees(win);
        this._untrackWindow(win);

        if (ws && mon >= 0) {
            this._scheduleLayout(ws, mon);
        }
        this.scheduleUIUpdate();
    }

    _onWindowMinimizedChanged(win) {
        if (this._destroyed || this._isChangingVisibility || !this._windows.has(win)) return;

        // If minimized/unminimized internally by us (tabbed/stacked/scratchpad), ignore!
        if (this._tilerHidden.has(win)) {
            // Special case: user clicked a hidden tabbed/stacked window in Cinnamon's taskbar!
            if (!win.minimized) {
                if (this._scratchpad.has(win)) {
                    this._scratchpad.reveal(win, global.workspace_manager.get_active_workspace(), global.display.get_current_monitor());
                } else {
                    this._activateLeafInItsContainers(win);
                }
            }
            return;
        }

        const info = this._windows.get(win);
        const ws = win.get_workspace() || (info ? info.ws : null);
        const mon = win.get_monitor() >= 0 ? win.get_monitor() : (info ? info.monitor : 0);

        if (win.minimized) {
            // Genuine user minimize
            this._userMinimized.add(win);
            this._removeFromAllTrees(win);
            if (ws) this._scheduleLayout(ws, mon);
            this.scheduleUIUpdate();
        } else {
            // User unminimized a manually minimized window
            this._userMinimized.delete(win);
            if (this._shouldTile(win) && ws) {
                const tree = this._getTree(ws, mon, true);
                if (!tree.hasWindow(win)) {
                    this._insertIntoTree(tree, ws, mon, win);
                    if (info) {
                        info.ws = ws;
                        info.monitor = mon;
                    }
                    if (this._getConfig().stripSsdDecorations) this._motif.strip(win);
                    this._scheduleLayout(ws, mon);
                }
            }
            this.scheduleUIUpdate();
        }
    }

    _activateLeafInItsContainers(win) {
        for (const [ws, monMap] of this._trees.entries()) {
            for (const [mon, tree] of monMap.entries()) {
                if (tree.hasWindow(win)) {
                    this._tilerHidden.delete(win);
                    tree.setActiveWindow(win);
                    this._applyTreeLayout(ws, mon);
                    win.activate(global.get_current_time());
                    this.scheduleUIUpdate();
                    return true;
                }
            }
        }
        return false;
    }

    _onWindowFullscreenChanged(win) {
        if (this._destroyed || !this._windows.has(win)) return;
        if (win.is_fullscreen()) {
            this._hideOverlays();
        } else {
            const ws = win.get_workspace();
            const mon = win.get_monitor();
            if (ws && mon >= 0) this._scheduleLayout(ws, mon);
            this.scheduleUIUpdate();
        }
    }

    _onWindowWorkspaceChanged(win) {
        if (this._destroyed || !this._windows.has(win)) return;
        if (this._scratchpad.has(win)) return;

        const info = this._windows.get(win);
        const oldWs = info.ws;
        const oldMon = info.monitor;
        const newWs = win.get_workspace();
        const newMon = win.get_monitor() >= 0 ? win.get_monitor() : oldMon;

        if (oldWs === newWs && oldMon === newMon) return;

        const wasTiled = this._removeFromAllTrees(win);
        info.ws = newWs;
        info.monitor = newMon;

        if (oldWs && oldMon >= 0) this._scheduleLayout(oldWs, oldMon);

        if (newWs && newMon >= 0 && (wasTiled || this._shouldTile(win)) && this._shouldTile(win)) {
            const destTree = this._getTree(newWs, newMon, true);
            if (!destTree.hasWindow(win)) {
                this._insertIntoTree(destTree, newWs, newMon, win);
            }
            this._scheduleLayout(newWs, newMon);
        }
        this.scheduleUIUpdate();
    }

    _onWindowEnteredMonitor(win, monIdx) {
        if (this._destroyed || !win || !this._windows.has(win)) return;
        if (this._scratchpad.has(win)) return;
        const info = this._windows.get(win);
        const oldWs = info.ws;
        const oldMon = info.monitor;
        if (oldMon === monIdx) return;

        const wasTiled = this._removeFromAllTrees(win);
        info.monitor = monIdx;
        const curWs = win.get_workspace() || oldWs;
        info.ws = curWs;

        if (oldWs && oldMon >= 0) this._scheduleLayout(oldWs, oldMon);
        if (curWs && monIdx >= 0 && wasTiled && this._shouldTile(win)) {
            const destTree = this._getTree(curWs, monIdx, true);
            if (!destTree.hasWindow(win)) {
                this._insertIntoTree(destTree, curWs, monIdx, win);
            }
            this._scheduleLayout(curWs, monIdx);
        }
        this.scheduleUIUpdate();
    }

    _onWindowTitleChanged(win) {
        if (this._destroyed || !this._windows.has(win)) return;
        const info = this._windows.get(win);
        // Re-check dynamic titles like Picture-in-Picture / Sharing Indicator / Library
        const decision = this._evaluateRules(win);
        if (decision.moveToScratchpad && !this._scratchpad.has(win)) {
            this._scratchpad.send(win);
            return;
        }
        if (decision.action === 'float' && decision.sticky && this._isWindowInAnyTree(win)) {
            this._removeFromAllTrees(win);
            this._floatingWindows.add(win);
            this._motif.restore(win);
            this._applyPostRuleActions(win, decision, true);
            if (info && info.ws && info.monitor >= 0) this._scheduleLayout(info.ws, info.monitor);
        }
        // Refresh tab/stack header titles
        this.scheduleUIUpdate();
    }

    _onWindowEligibilityChanged(win) {
        if (this._destroyed || !this._windows.has(win)) return;
        const info = this._windows.get(win);
        const ws = win.get_workspace() || (info ? info.ws : null);
        const mon = win.get_monitor();
        const isTiled = this._isWindowInAnyTree(win);
        const eligible = this._shouldTile(win);

        if (isTiled && !eligible) {
            this._removeFromAllTrees(win);
            this._motif.restore(win);
            if (ws && mon >= 0) this._scheduleLayout(ws, mon);
        } else if (!isTiled && eligible && ws && mon >= 0 && !this._pendingWindowTimers.has(win)) {
            const actor = win.get_compositor_private();
            if (actor && actor.visible) {
                const tree = this._getTree(ws, mon, true);
                this._insertIntoTree(tree, ws, mon, win);
                if (this._getConfig().stripSsdDecorations) this._motif.strip(win);
                this._scheduleLayout(ws, mon);
            }
        }
        this.scheduleUIUpdate();
    }

    _onWindowUrgent(win) {
        if (!win) return;
        this._urgentWindows.add(win);
        this.scheduleUIUpdate();
    }

    _onWindowGeometryChanged(win) {
        if (this._destroyed || this._isApplyingLayout || !win) return;
        if (global.display.get_grab_op() !== Meta.GrabOp.NONE) {
            if (win === global.display.get_focus_window()) this.scheduleUIUpdate();
            return;
        }
        const expected = this._expectedRects.get(win);
        if (expected) {
            const now = GLib.get_monotonic_time();
            const cur = win.get_frame_rect();
            if (_rectsClose(cur, expected, 16) || (now - expected.ts) < 250000) {
                if (win === global.display.get_focus_window()) this.scheduleUIUpdate();
                return;
            }
        }
        if (win === global.display.get_focus_window()) this.scheduleUIUpdate();
    }

    _onFocusChanged() {
        if (this._destroyed) return;
        const win = global.display.get_focus_window();
        if (win) {
            this._urgentWindows.delete(win);
            this._recordLRU(win, true);

            const ws = win.get_workspace();
            const mon = win.get_monitor();
            if (ws && mon >= 0) {
                const tree = this._getTree(ws, mon, false);
                const isTiled = !!(tree && tree.hasWindow(win));
                const layerKey = `${ws.index()}:${mon}:${isTiled ? 'tiled' : 'float'}`;
                this._lastFocusByLayer.set(layerKey, win);

                if (isTiled) {
                    // Focusing a window clears any stale manual pending split (matches autotiling!)
                    tree.clearPendingSplit();
                    tree.setActiveWindow(win);
                }
            }
        }
        this.scheduleUIUpdate();
    }

    _recordLRU(win, moveToFront) {
        if (!win) return;
        const idx = this._lru.indexOf(win);
        if (idx !== -1) {
            if (!moveToFront) return;
            this._lru.splice(idx, 1);
        }
        if (moveToFront) this._lru.unshift(win);
        else this._lru.push(win);
    }

    getWindowsLRU() {
        // Filter out destroyed / override-redirect / desktop windows
        const live = new Set();
        const actors = global.get_window_actors();
        for (const a of actors) {
            const w = a.get_meta_window();
            if (w && !w.is_override_redirect() && WindowMeta.isManageableWindowType(w)) {
                live.add(w);
            }
        }
        const out = this._lru.filter(w => live.has(w));
        for (const w of live) {
            if (!out.includes(w)) out.push(w);
        }
        return out;
    }

    isUrgent(win) {
        return this._urgentWindows.has(win) || !!(win && win.urgent);
    }

    getWindowTags(win) {
        const tags = [];
        if (this._scratchpad.has(win)) {
            tags.push(this._scratchpad.isHidden(win) ? 'scratchpad:hidden' : 'scratchpad');
        } else if (this._isWindowInAnyTree(win)) {
            if (this._tilerHidden.has(win)) tags.push('tab/stack:hidden');
            else tags.push('tiled');
        } else {
            tags.push('floating');
        }
        if (win.is_fullscreen && win.is_fullscreen()) tags.push('fullscreen');
        if (this._userMinimized.has(win)) tags.push('minimized');
        return tags;
    }

    activateWindow(win) {
        if (!win) return;
        const ws = win.get_workspace();
        if (this._scratchpad.has(win)) {
            const activeWs = global.workspace_manager.get_active_workspace();
            const mon = global.display.get_current_monitor();
            this._scratchpad.reveal(win, activeWs, mon);
            this.scheduleUIUpdate();
            return;
        }
        if (ws && ws !== global.workspace_manager.get_active_workspace()) {
            ws.activate(global.get_current_time());
        }
        if (this._tilerHidden.has(win)) {
            this._activateLeafInItsContainers(win);
            return;
        }
        try {
            if (win.minimized) {
                this._userMinimized.delete(win);
                win.unminimize();
            }
            win.activate(global.get_current_time());
        } catch (_e) { /* ignore */ }
        this.scheduleUIUpdate();
    }

    isWindowTiled(win) {
        return this._isWindowInAnyTree(win);
    }

    _isWindowInAnyTree(win) {
        for (const monMap of this._trees.values()) {
            for (const tree of monMap.values()) {
                if (tree.hasWindow(win)) return true;
            }
        }
        return false;
    }

    _removeFromAllTrees(win) {
        let removed = false;
        for (const monMap of this._trees.values()) {
            for (const tree of monMap.values()) {
                if (tree.remove(win)) removed = true;
            }
        }
        return removed;
    }

    _pruneRemovedWorkspaces() {
        const valid = new Set();
        const wsMgr = global.workspace_manager;
        for (let i = 0; i < wsMgr.get_n_workspaces(); i++) {
            valid.add(wsMgr.get_workspace_by_index(i));
        }
        for (const ws of Array.from(this._trees.keys())) {
            if (!valid.has(ws)) this._trees.delete(ws);
        }
    }

    _handleMonitorsChanged() {
        const nMon = Math.max(1, Main.layoutManager.monitors.length);
        for (const [ws, monMap] of this._trees.entries()) {
            for (const [monIdx, tree] of Array.from(monMap.entries())) {
                if (monIdx >= nMon) {
                    const wins = tree.getWindows();
                    monMap.delete(monIdx);
                    const targetTree = this._getTree(ws, 0, true);
                    for (const w of wins) {
                        if (this._windows.has(w) && this._shouldTile(w)) {
                            this._insertIntoTree(targetTree, ws, 0, w);
                            const info = this._windows.get(w);
                            if (info) info.monitor = 0;
                        }
                    }
                }
            }
        }
        this.retileAllWorkspaces();
    }

    _scheduleLayout(ws, monIdx) {
        if (this._destroyed || !ws) return;
        const id = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._layoutIdleIds.delete(id);
            if (!this._destroyed) {
                this._applyTreeLayout(ws, monIdx);
                this.scheduleUIUpdate();
            }
            return GLib.SOURCE_REMOVE;
        });
        this._layoutIdleIds.add(id);
    }

    _applyWorkspaceLayout(ws) {
        if (!ws) return;
        const monMap = this._trees.get(ws);
        if (!monMap) return;
        for (const monIdx of monMap.keys()) {
            this._applyTreeLayout(ws, monIdx);
        }
    }

    _applyTreeLayout(ws, monIdx) {
        if (this._destroyed || !ws || monIdx < 0) return;
        if (monIdx >= Main.layoutManager.monitors.length) return;

        const key = `${ws.index()}:${monIdx}`;
        const tree = this._getTree(ws, monIdx, false);
        if (!tree || tree.isEmpty()) {
            this._lastLayoutMeta.delete(key);
            return;
        }

        const workArea = ws.get_work_area_for_monitor(monIdx);
        if (!workArea || workArea.width <= 0 || workArea.height <= 0) return;

        const cfg = this._getConfig();
        const layout = Layout.computeTreeLayout(tree, workArea, cfg, {
            titleFn: w => (w && (w.get_title() || w.get_wm_class())) || 'window',
            urgentFn: w => this.isUrgent(w)
        });

        this._lastLayoutMeta.set(key, layout);

        // Hide inactive tabbed/stacked windows first, then reveal & place active windows
        this._isChangingVisibility = true;
        try {
            for (let i = 0; i < layout.hiddenLeaves.length; i++) {
                const win = layout.hiddenLeaves[i].window;
                if (!win || !this._windows.has(win) || this._scratchpad.has(win)) continue;
                this._tilerHidden.add(win);
                try {
                    if (!win.minimized) win.minimize();
                } catch (_e) { /* ignore */ }
            }

            for (let i = 0; i < layout.visibleRects.length; i++) {
                const win = layout.visibleRects[i].window;
                if (!win || !this._windows.has(win)) continue;
                if (this._tilerHidden.has(win)) {
                    this._tilerHidden.delete(win);
                    try {
                        if (win.minimized) win.unminimize();
                    } catch (_e) { /* ignore */ }
                }
            }
        } finally {
            this._isChangingVisibility = false;
        }

        this._isApplyingLayout = true;
        try {
            for (let i = 0; i < layout.visibleRects.length; i++) {
                const r = layout.visibleRects[i];
                this._applyRectToWindow(r.window, r);
            }
        } finally {
            this._isApplyingLayout = false;
        }
    }

    _applyRectToWindow(win, rect) {
        if (!win || !this._windows.has(win)) return;
        if (win.minimized || win.is_fullscreen()) return;

        const now = GLib.get_monotonic_time();
        const rc = this._reapplyCounts.get(win);
        if (rc && (now - rc.windowStart) < 500000) {
            if (rc.count >= 25) return;
            rc.count += 1;
        } else {
            this._reapplyCounts.set(win, { count: 1, windowStart: now });
        }

        const isMax = win.get_maximized() !== 0;
        const isMuffinTiled = win.tile_mode !== undefined && win.tile_mode !== Meta.TileMode.NONE;
        if (isMax || isMuffinTiled) {
            try { win.unmaximize(Meta.MaximizeFlags.BOTH); } catch (_e) { /* ignore */ }
        }

        const cur = win.get_frame_rect();
        if (cur && cur.x === rect.x && cur.y === rect.y &&
            cur.width === rect.width && cur.height === rect.height) {
            this._expectedRects.set(win, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, ts: now });
            return;
        }

        this._expectedRects.set(win, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, ts: now });
        try {
            win.move_resize_frame(false, rect.x, rect.y, rect.width, rect.height);
        } catch (_e) { /* ignore */ }
    }

    retileWorkspace(ws = null) {
        const target = ws || global.workspace_manager.get_active_workspace();
        if (!target) return;
        this._applyWorkspaceLayout(target);
        this.scheduleUIUpdate();
    }

    retileAllWorkspaces() {
        for (const ws of this._trees.keys()) {
            this._applyWorkspaceLayout(ws);
        }
        this.scheduleUIUpdate();
    }

    scheduleUIUpdate() {
        if (this._destroyed || this._uiIdleId > 0) return;
        this._uiIdleId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._uiIdleId = 0;
            if (!this._destroyed) this._refreshUI();
            return GLib.SOURCE_REMOVE;
        });
    }

    _refreshUI() {
        const cfg = this._getConfig();
        if (!cfg.tilingEnabled) {
            this._hideOverlays();
            return;
        }

        const activeWs = global.workspace_manager.get_active_workspace();
        if (!activeWs) {
            this._hideOverlays();
            return;
        }

        // Gather all headers and dividers across all monitors for the active workspace
        const allHeaders = [];
        const allDividers = [];
        let activeMonLayout = null;
        const focus = global.display.get_focus_window();
        const focusMon = (focus && focus.get_monitor() >= 0) ? focus.get_monitor() : global.display.get_current_monitor();

        for (let m = 0; m < Main.layoutManager.monitors.length; m++) {
            const key = `${activeWs.index()}:${m}`;
            const tree = this._getTree(activeWs, m, false);
            if (!tree || tree.isEmpty()) continue;

            // Keep header titles fresh even without retiling windows
            const area = activeWs.get_work_area_for_monitor(m);
            const meta = area
                ? Layout.computeTreeLayout(tree, area, cfg, {
                    titleFn: w => (w && (w.get_title() || w.get_wm_class())) || 'window',
                    urgentFn: w => this.isUrgent(w)
                })
                : this._lastLayoutMeta.get(key);

            if (!meta) continue;
            this._lastLayoutMeta.set(key, meta);
            if (m === focusMon) activeMonLayout = meta;

            // Do not overlay tab bars/dividers while a window on this monitor is fullscreen
            const monFullscreen = global.display.get_monitor_in_fullscreen
                ? global.display.get_monitor_in_fullscreen(m)
                : false;
            if (!monFullscreen) {
                for (const h of meta.containerHeaders) allHeaders.push(h);
                for (const d of meta.dividers) allDividers.push(d);
            }
        }

        this._headers.update(allHeaders, true);
        this._dividers.update(allDividers, !!cfg.enableMouseTilingDrag);

        if (focus) {
            const isTiled = this._isWindowInAnyTree(focus);
            const visCount = activeMonLayout ? activeMonLayout.visibleCount : (isTiled ? 1 : 0);
            const effIn = activeMonLayout ? activeMonLayout.effectiveInnerGap : cfg.innerGap;
            const effOut = activeMonLayout ? activeMonLayout.effectiveOuterGap : cfg.outerGap;
            this._border.update(focus, isTiled, visCount, this.isUrgent(focus), effIn, effOut);
        } else {
            this._border.hide();
        }

        this._emitPanelState(activeWs, focus);
    }

    _getUrgentWorkspaceSet() {
        const urgentWs = new Set();
        for (const w of this._urgentWindows) {
            try {
                const ws = w && w.get_workspace ? w.get_workspace() : null;
                if (ws) urgentWs.add(ws.index());
            } catch (_e) { /* disposed */ }
        }
        return urgentWs;
    }

    _getLayoutTagForWindow(win, ws) {
        if (!win) return '';
        if (win.is_fullscreen && win.is_fullscreen()) return 'FS';
        if (this._scratchpad.has(win)) return 'SP';
        const mon = win.get_monitor() >= 0 ? win.get_monitor() : 0;
        const tree = ws ? this._getTree(ws, mon, false) : null;
        if (!tree || !tree.hasWindow(win)) return 'FLT';
        const leaf = tree.getLeaf(win);
        const parent = leaf ? leaf.parent : null;
        if (!parent) return 'H';
        if (parent.layout === Tree.LAYOUT_TABBED) return 'T';
        if (parent.layout === Tree.LAYOUT_STACKED) return 'S';
        if (parent.layout === Tree.LAYOUT_SPLITV) return 'V';
        return 'H';
    }

    _emitPanelState(activeWs, focus) {
        if (typeof this._onPanelStateChanged !== 'function') return;
        const wsMgr = global.workspace_manager;
        const totalWs = Math.min(Workspaces.NUM_WORKSPACES, wsMgr.get_n_workspaces());
        const activeIdx = activeWs ? activeWs.index() : 0;
        const occupiedSet = this._getOccupiedWorkspaceSet();
        const urgentSet = this._getUrgentWorkspaceSet();
        const activeTitle = focus ? WindowMeta.safeTitle(focus) : '';
        const activeLayoutTag = focus ? this._getLayoutTagForWindow(focus, activeWs) : '';
        this._onPanelStateChanged({
            totalWs,
            activeIdx,
            occupiedSet,
            urgentSet,
            activeTitle,
            activeLayoutTag,
            scratchpadCount: this._scratchpad.count()
        });
    }

    cycleWorkspace(delta) {
        const wsMgr = global.workspace_manager;
        const n = Math.min(Workspaces.NUM_WORKSPACES, wsMgr.get_n_workspaces());
        if (n <= 1) return;
        const cur = wsMgr.get_active_workspace_index();
        const next = (cur + delta + n) % n;
        this.switchWorkspace(next);
    }

    _selectTabByHeader(containerId, childIndex) {
        const ws = global.workspace_manager.get_active_workspace();
        if (!ws) return;
        const monMap = this._trees.get(ws);
        if (!monMap) return;
        for (const [mon, tree] of monMap.entries()) {
            const win = tree.selectContainerChild(containerId, childIndex);
            if (win) {
                this._applyTreeLayout(ws, mon);
                try {
                    win.activate(global.get_current_time());
                } catch (_e) { /* ignore */ }
                this.scheduleUIUpdate();
                return;
            }
        }
    }

    // =========================================================================
    // Public Sway Commands
    // =========================================================================

    _activeContext() {
        const focus = global.display.get_focus_window();
        const ws = (focus && focus.get_workspace()) || global.workspace_manager.get_active_workspace();
        const mon = (focus && focus.get_monitor() >= 0) ? focus.get_monitor() : global.display.get_current_monitor();
        return { focus, ws, mon };
    }

    focusDirection(direction) {
        const { focus, ws, mon } = this._activeContext();
        if (!ws) return;

        const tree = this._getTree(ws, mon, false);
        const cfg = this._getConfig();
        const area = ws.get_work_area_for_monitor(mon);

        let target = null;
        if (focus && tree && tree.hasWindow(focus)) {
            target = tree.findNeighbor(focus, direction, area, {
                innerGap: cfg.innerGap,
                outerGap: cfg.outerGap,
                smartGaps: cfg.smartGaps,
                tabBarHeight: cfg.tabBarHeight,
                stackRowHeight: cfg.stackRowHeight,
                focusWrapping: cfg.focusWrapping
            });
        } else if (tree && !tree.isEmpty()) {
            target = tree.getActiveWindow();
        }

        // Cross-monitor fallback when multiple displays are connected
        if (!target && Main.layoutManager.monitors.length > 1) {
            const nextMon = global.display.get_monitor_neighbor_index(mon, DIR_TO_META_MOTION[direction]);
            if (nextMon >= 0 && nextMon !== mon) {
                const nextTree = this._getTree(ws, nextMon, false);
                if (nextTree && !nextTree.isEmpty()) target = nextTree.getActiveWindow();
            }
        }

        if (target) {
            const targetMon = target.get_monitor() >= 0 ? target.get_monitor() : mon;
            const targetTree = this._getTree(ws, targetMon, false);
            if (targetTree) {
                targetTree.setActiveWindow(target);
                this._applyTreeLayout(ws, targetMon);
            }
            try { target.activate(global.get_current_time()); } catch (_e) { /* ignore */ }
            this.scheduleUIUpdate();
        }
    }

    moveDirection(direction) {
        const { focus, ws, mon } = this._activeContext();
        if (!focus || !ws) return;

        const tree = this._getTree(ws, mon, false);
        if (!tree || !tree.hasWindow(focus)) return;

        if (tree.moveLeaf(focus, direction)) {
            this._applyTreeLayout(ws, mon);
            this._reassertMovedFocus(tree, focus);
            this.scheduleUIUpdate();
            return;
        }

        // Move across monitors if at boundary
        if (Main.layoutManager.monitors.length > 1) {
            const nextMon = global.display.get_monitor_neighbor_index(mon, DIR_TO_META_MOTION[direction]);
            if (nextMon >= 0 && nextMon !== mon) {
                tree.remove(focus);
                const info = this._windows.get(focus);
                if (info) info.monitor = nextMon;
                const destTree = this._getTree(ws, nextMon, true);
                this._insertIntoTree(destTree, ws, nextMon, focus);
                focus.move_to_monitor(nextMon);
                this._applyTreeLayout(ws, mon);
                this._applyTreeLayout(ws, nextMon);
                focus.activate(global.get_current_time());
                this.scheduleUIUpdate();
            }
        }
    }

    _reassertMovedFocus(tree, win) {
        if (this._moveFocusTimerId > 0) {
            GLib.source_remove(this._moveFocusTimerId);
            this._moveFocusTimerId = 0;
        }
        tree.setActiveWindow(win);
        try { win.activate(global.get_current_time()); } catch (_e) { /* ignore */ }
        // Guard against Muffin sloppy focus-follows-mouse shifting focus to whichever
        // sibling slid under a stationary pointer right after move_resize_frame.
        this._moveFocusTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            this._moveFocusTimerId = 0;
            if (!this._destroyed && this._windows.has(win) && !this._tilerHidden.has(win)) {
                tree.setActiveWindow(win);
                try { win.activate(global.get_current_time()); } catch (_e) { /* ignore */ }
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    setSplit(layout) {
        const { ws, mon } = this._activeContext();
        if (!ws) return;
        const tree = this._getTree(ws, mon, true);
        tree.setPendingSplit(layout);
        this._osd.show(layout === Tree.LAYOUT_SPLITH ? 'Split: Horizontal (splith)' : 'Split: Vertical (splitv)', mon);
    }

    setLayout(layout) {
        const { ws, mon } = this._activeContext();
        if (!ws) return;
        const tree = this._getTree(ws, mon, true);
        tree.setLayout(layout);
        this._applyTreeLayout(ws, mon);
        const label = layout === Tree.LAYOUT_TABBED
            ? 'Layout: Tabbed'
            : layout === Tree.LAYOUT_STACKED
                ? 'Layout: Stacked'
                : layout === Tree.LAYOUT_SPLITV ? 'Layout: Vertical' : 'Layout: Horizontal';
        this._osd.show(label, mon);
        this.scheduleUIUpdate();
    }

    toggleSplitLayout() {
        const { focus, ws, mon } = this._activeContext();
        if (!ws) return;
        const tree = this._getTree(ws, mon, true);
        const res = tree.toggleSplitLayout(focus);
        this._applyTreeLayout(ws, mon);
        this._osd.show(
            res.layout === Tree.LAYOUT_SPLITH ? 'Layout: Split H' : 'Layout: Split V',
            mon
        );
        this.scheduleUIUpdate();
    }

    focusParent() {
        const { ws, mon } = this._activeContext();
        if (!ws) return;
        const tree = this._getTree(ws, mon, false);
        if (!tree || tree.isEmpty()) return;
        const res = tree.focusParent();
        if (res.node && res.node.type === 'container') {
            this._osd.show(`Focus Parent: ${res.node.layout} (${res.node.children.length} children)`, mon);
        } else {
            this._osd.show('Focus: Window', mon);
        }
        this.scheduleUIUpdate();
    }

    toggleFullscreen() {
        const focus = global.display.get_focus_window();
        if (!focus) return;
        if (focus.is_fullscreen()) focus.unmake_fullscreen();
        else focus.make_fullscreen();
    }

    toggleFloating() {
        const { focus, ws, mon } = this._activeContext();
        if (!focus || !ws) return;
        if (focus.is_override_redirect() || !WindowMeta.isManageableWindowType(focus)) return;

        this._trackWindow(focus);
        const info = this._windows.get(focus);

        // If window was in scratchpad, release it cleanly
        if (this._scratchpad.has(focus)) {
            this._scratchpad.release(focus);
        }

        if (this._isWindowInAnyTree(focus)) {
            // Tiled -> Floating (restore previous floating rect if known!)
            this._removeFromAllTrees(focus);
            this._forcedTiledWindows.delete(focus);
            this._floatingWindows.add(focus);
            this._motif.restore(focus);
            this._applyTreeLayout(ws, mon);

            const area = ws.get_work_area_for_monitor(mon);
            if (area && !focus.is_fullscreen()) {
                this._isApplyingLayout = true;
                try {
                    if (focus.get_maximized() !== 0) focus.unmaximize(Meta.MaximizeFlags.BOTH);
                    const saved = info && info.lastFloatRect;
                    const fw = saved ? Math.min(saved.width, area.width - 20) : Math.round(Math.min(area.width * 0.65, Math.max(480, area.width - 80)));
                    const fh = saved ? Math.min(saved.height, area.height - 20) : Math.round(Math.min(area.height * 0.65, Math.max(360, area.height - 80)));
                    const fx = saved ? saved.x : Math.round(area.x + (area.width - fw) / 2);
                    const fy = saved ? saved.y : Math.round(area.y + (area.height - fh) / 2);
                    focus.move_resize_frame(false, fx, fy, fw, fh);
                } finally {
                    this._isApplyingLayout = false;
                }
            }
            try {
                if (typeof focus.raise === 'function') focus.raise();
                focus.activate(global.get_current_time());
            } catch (_e) { /* ignore */ }
            this._osd.show('Mode: Floating', mon);
        } else {
            // Floating -> Tiled (save floating rect first!)
            const rect = focus.get_frame_rect();
            if (info && rect && rect.width > 50 && rect.height > 50) {
                info.lastFloatRect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
            }
            this._floatingWindows.delete(focus);
            this._forcedTiledWindows.add(focus);
            if (info) {
                info.ws = ws;
                info.monitor = mon;
            }
            const tree = this._getTree(ws, mon, true);
            this._insertIntoTree(tree, ws, mon, focus);
            if (this._getConfig().stripSsdDecorations) this._motif.strip(focus);
            this._applyTreeLayout(ws, mon);
            this._osd.show('Mode: Tiled', mon);
        }
        this.scheduleUIUpdate();
    }

    /**
     * Sway `focus mode_toggle` (Super+Space): swap focus between tiling & floating layers.
     */
    focusModeToggle() {
        const { focus, ws, mon } = this._activeContext();
        if (!ws) return;

        const isCurTiled = focus ? this._isWindowInAnyTree(focus) : false;
        const targetLayer = isCurTiled ? 'float' : 'tiled';
        const layerKey = `${ws.index()}:${mon}:${targetLayer}`;
        const remembered = this._lastFocusByLayer.get(layerKey);

        const wsWins = ws.list_windows().filter(w => {
            if (!w || w.minimized || w.is_override_redirect()) return false;
            if (this._scratchpad.isHidden(w)) return false;
            if (!WindowMeta.isManageableWindowType(w)) return false;
            return targetLayer === 'tiled' ? this._isWindowInAnyTree(w) : !this._isWindowInAnyTree(w);
        });

        if (wsWins.length === 0) return;

        const target = (remembered && wsWins.includes(remembered)) ? remembered : wsWins[0];
        try {
            if (typeof target.raise === 'function') target.raise();
            target.activate(global.get_current_time());
        } catch (_e) { /* ignore */ }
        this._osd.show(targetLayer === 'tiled' ? 'Focus: Tiling layer' : 'Focus: Floating layer', mon, 600);
        this.scheduleUIUpdate();
    }

    resizeByPx(direction, px) {
        const { focus, ws, mon } = this._activeContext();
        if (!focus || !ws) return;
        const cfg = this._getConfig();

        // Floating window direct pixel resize
        if (!this._isWindowInAnyTree(focus)) {
            const r = focus.get_frame_rect();
            let nw = r.width;
            let nh = r.height;
            if (direction === 'left') nw = Math.max(100, nw - px);
            else if (direction === 'right') nw += px;
            else if (direction === 'up') nh = Math.max(80, nh - px);
            else if (direction === 'down') nh += px;
            try { focus.move_resize_frame(false, r.x, r.y, nw, nh); } catch (_e) { /* ignore */ }
            this.scheduleUIUpdate();
            return;
        }

        const tree = this._getTree(ws, mon, false);
        if (!tree) return;
        const area = ws.get_work_area_for_monitor(mon);
        if (tree.resizeByPx(focus, direction, px, area, cfg.minWindowSizePx || 60)) {
            this._applyTreeLayout(ws, mon);
            this.scheduleUIUpdate();
        }
    }

    onDividerResize(info, deltaPx) {
        const ws = global.workspace_manager.get_active_workspace();
        if (!ws) return;
        const monMap = this._trees.get(ws);
        if (!monMap) return;
        const cfg = this._getConfig();
        for (const [mon, tree] of monMap.entries()) {
            if (tree.resizeDividerByPx(info.containerId, info.dividerIndex, deltaPx, info.containerSpanPx, cfg.minWindowSizePx || 60)) {
                this._applyTreeLayout(ws, mon);
                this.scheduleUIUpdate();
                return;
            }
        }
    }

    onSwapTiledAt(win, px, py) {
        const ws = win.get_workspace();
        const mon = win.get_monitor();
        if (!ws || mon < 0) return;
        const tree = this._getTree(ws, mon, false);
        if (!tree) return;

        const key = `${ws.index()}:${mon}`;
        const meta = this._lastLayoutMeta.get(key);
        if (meta && meta.visibleRects) {
            for (const item of meta.visibleRects) {
                if (item.window !== win &&
                    px >= item.x && px <= item.x + item.width &&
                    py >= item.y && py <= item.y + item.height) {
                    tree.swapWindows(win, item.window);
                    this._applyTreeLayout(ws, mon);
                    this.scheduleUIUpdate();
                    return;
                }
            }
        }
        // Dropped on itself / empty space -> snap cleanly back
        this._applyTreeLayout(ws, mon);
        this.scheduleUIUpdate();
    }

    onResizeTiledDelta(win, op, dx, dy) {
        const dirH = dx >= 0 ? 'right' : 'left';
        const dirV = dy >= 0 ? 'down' : 'up';
        const isCorner = (op === Meta.GrabOp.RESIZING_NE || op === Meta.GrabOp.RESIZING_NW ||
            op === Meta.GrabOp.RESIZING_SE || op === Meta.GrabOp.RESIZING_SW);
        if (Math.abs(dx) > 8 && (isCorner || op === Meta.GrabOp.RESIZING_E || op === Meta.GrabOp.RESIZING_W)) {
            this.resizeByPx(dirH, Math.abs(dx));
        }
        if (Math.abs(dy) > 8 && (isCorner || op === Meta.GrabOp.RESIZING_N || op === Meta.GrabOp.RESIZING_S)) {
            this.resizeByPx(dirV, Math.abs(dy));
        }
        const ws = win.get_workspace();
        const mon = win.get_monitor();
        if (ws && mon >= 0) this._applyTreeLayout(ws, mon);
        this.scheduleUIUpdate();
    }

    snapBack(win) {
        if (!win || !this._isWindowInAnyTree(win)) return;
        const ws = win.get_workspace();
        const mon = win.get_monitor();
        if (ws && mon >= 0) {
            this._scheduleLayout(ws, mon);
        }
    }

    // =========================================================================
    // Scratchpad
    // =========================================================================

    scratchpadMove() {
        const focus = global.display.get_focus_window();
        if (!focus) return;
        this._trackWindow(focus);
        this._scratchpad.send(focus);
        this._osd.show(`Moved to Scratchpad (${this._scratchpad.count()})`, global.display.get_current_monitor());
        this.scheduleUIUpdate();
    }

    scratchpadShow() {
        const { focus, ws, mon } = this._activeContext();
        const res = this._scratchpad.toggleShow(focus, ws, mon);
        if (res.action === 'empty') {
            this._osd.show('Scratchpad empty', mon);
        } else if (res.action === 'hide') {
            this._osd.show('Scratchpad hidden', mon, 600);
        } else {
            this._osd.show(`Scratchpad (${this._scratchpad.count()})`, mon, 600);
        }
        this.scheduleUIUpdate();
    }

    // =========================================================================
    // Workspaces
    // =========================================================================

    _getOccupiedWorkspaceSet() {
        const occupied = new Set();
        const wsMgr = global.workspace_manager;
        for (let i = 0; i < wsMgr.get_n_workspaces(); i++) {
            const ws = wsMgr.get_workspace_by_index(i);
            if (!ws) continue;
            const hasWin = ws.list_windows().some(w => {
                if (!w || w.is_override_redirect() || w.is_skip_taskbar()) return false;
                if (this._scratchpad.has(w)) return false;
                const tn = WindowMeta.windowTypeName(w);
                return tn === 'NORMAL' || tn === 'DIALOG' || tn === 'MODAL_DIALOG';
            });
            if (hasWin) occupied.add(i);
        }
        return occupied;
    }

    switchWorkspace(wsIdx) {
        const wsMgr = global.workspace_manager;
        if (wsIdx < 0 || wsIdx >= wsMgr.get_n_workspaces()) return;
        const target = wsMgr.get_workspace_by_index(wsIdx);
        if (target) {
            target.activate(global.get_current_time());
        }
    }

    moveToWorkspace(wsIdx, followOverride = null) {
        const focus = global.display.get_focus_window();
        const wsMgr = global.workspace_manager;
        if (!focus || wsIdx < 0 || wsIdx >= wsMgr.get_n_workspaces()) return;
        const target = wsMgr.get_workspace_by_index(wsIdx);
        if (!target) return;

        const cfg = this._getConfig();
        const follow = followOverride !== null ? followOverride : !!cfg.focusAfterMove;

        if (this._scratchpad.has(focus)) {
            this._scratchpad.release(focus);
        }

        focus.change_workspace(target);
        if (follow) {
            target.activate(global.get_current_time());
            try { focus.activate(global.get_current_time()); } catch (_e) { /* ignore */ }
        }
        this._osd.show(`Moved to Workspace ${wsIdx + 1}`, global.display.get_current_monitor(), 650);
        this.scheduleUIUpdate();
    }

    wsBackAndForth() {
        const target = this._wsTracker.getBackAndForthTarget(global.workspace_manager.get_n_workspaces());
        if (target !== null) {
            this.switchWorkspace(target);
        }
    }

    wsEmpty() {
        const target = this._wsTracker.findFirstEmpty(
            this._getOccupiedWorkspaceSet(),
            Math.min(Workspaces.NUM_WORKSPACES, global.workspace_manager.get_n_workspaces())
        );
        this.switchWorkspace(target);
    }

    moveWsEmpty(follow) {
        const target = this._wsTracker.findFirstEmpty(
            this._getOccupiedWorkspaceSet(),
            Math.min(Workspaces.NUM_WORKSPACES, global.workspace_manager.get_n_workspaces())
        );
        this.moveToWorkspace(target, follow);
    }

    switchTopLevel(delta) {
        const { ws, mon } = this._activeContext();
        if (!ws) return;
        const tree = this._getTree(ws, mon, false);
        if (!tree) return;
        const win = tree.switchTopLevel(delta);
        if (win) {
            this._applyTreeLayout(ws, mon);
            try { win.activate(global.get_current_time()); } catch (_e) { /* ignore */ }
            this.scheduleUIUpdate();
        }
    }

    killWindow(win = null) {
        const target = win || global.display.get_focus_window();
        if (!target) return;
        try {
            target.delete(global.get_current_time());
        } catch (_e) {
            try { target.kill(); } catch (_err) { /* ignore */ }
        }
    }

    applyTilingToggle(enabled) {
        if (!enabled) {
            this._isChangingVisibility = true;
            try {
                for (const w of Array.from(this._tilerHidden)) {
                    this._tilerHidden.delete(w);
                    try { if (w && w.minimized) w.unminimize(); } catch (_e) { /* ignore */ }
                }
            } finally {
                this._isChangingVisibility = false;
            }
            this._scratchpad.restoreAll();
            this._motif.restoreAll();
            this._hideOverlays();
        } else {
            this.retileAllWorkspaces();
        }
    }

    destroy() {
        this._destroyed = true;

        // Restore all internally hidden windows & scratchpad & SSD titlebars!
        this._isChangingVisibility = true;
        try {
            for (const w of Array.from(this._tilerHidden)) {
                this._tilerHidden.delete(w);
                try { if (w && w.minimized) w.unminimize(); } catch (_e) { /* ignore */ }
            }
        } finally {
            this._isChangingVisibility = false;
        }
        this._scratchpad.restoreAll();
        this._motif.restoreAll();

        for (const win of Array.from(this._pendingWindowTimers.keys())) this._cancelPendingTimer(win);
        this._pendingWindowTimers.clear();

        for (const id of this._layoutIdleIds) GLib.source_remove(id);
        this._layoutIdleIds.clear();

        if (this._uiIdleId > 0) {
            GLib.source_remove(this._uiIdleId);
            this._uiIdleId = 0;
        }
        if (this._moveFocusTimerId > 0) {
            GLib.source_remove(this._moveFocusTimerId);
            this._moveFocusTimerId = 0;
        }

        for (const id of this._displaySignals) global.display.disconnect(id);
        this._displaySignals = [];
        for (const id of this._wsManagerSignals) global.workspace_manager.disconnect(id);
        this._wsManagerSignals = [];
        for (const id of this._layoutSignals) Main.layoutManager.disconnect(id);
        this._layoutSignals = [];
        if (Main.overview) {
            for (const id of this._overviewSignals) Main.overview.disconnect(id);
        }
        this._overviewSignals = [];
        if (Main.expo) {
            for (const id of this._expoSignals) Main.expo.disconnect(id);
        }
        this._expoSignals = [];

        for (const win of Array.from(this._windows.keys())) this._untrackWindow(win);
        this._windows.clear();
        this._trees.clear();
        this._expectedRects.clear();
        this._reapplyCounts.clear();
        this._lastLayoutMeta.clear();
        this._lastFocusByLayer.clear();

        this._dividers.destroy();
        this._headers.destroy();
        this._border.destroy();
    }
};
