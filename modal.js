// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Crash-safe modal manager & Resize Mode
 *
 * Uses `global.stage.connect('captured-event', ...)` while a modal is active so
 * Enter / Escape / Arrow / Ctrl shortcuts are ALWAYS delivered BEFORE child
 * actors (especially `St.Entry.clutter_text`) can swallow them in target phase.
 *
 * Resize Mode matches hardware X11/evdev keycodes identically to Sway `--to-code`
 * across both `us` and `ir` layouts.
 */

const Clutter = imports.gi.Clutter;
const Cinnamon = imports.gi.Cinnamon;
const GLib = imports.gi.GLib;
const St = imports.gi.St;
const Main = imports.ui.main;

var KEYCODE_ESCAPE = 9;
var KEYCODE_RETURN = 36;
var KEYCODE_KP_ENTER = 104;
var KEYCODE_MINUS = 20;
var KEYCODE_KP_MINUS = 82;
var KEYCODE_EQUAL = 21;
var KEYCODE_KP_PLUS = 86;
var KEYCODE_H = 43;
var KEYCODE_J = 44;
var KEYCODE_K = 45;
var KEYCODE_L = 46;
var KEYCODE_LEFT = 113;
var KEYCODE_UP = 111;
var KEYCODE_RIGHT = 114;
var KEYCODE_DOWN = 116;

var RESIZE_WATCHDOG_MS = 60000;

var ModalManager = class ModalManager {
    constructor(osd, getConfigFn, callbacks) {
        this._osd = osd;
        this._getConfig = getConfigFn;
        this._callbacks = callbacks || {};

        this._activeActor = null;
        this._activeOwner = null;
        this._activeCleanup = null;
        this._signalIds = []; // Array<{ actor, id }>
        this._watchdogId = 0;

        this._lockSignalId = 0;
        if (Main.screensaverController) {
            try {
                this._lockSignalId = Main.screensaverController.connect(
                    'locked-changed',
                    (_ctrl, locked) => {
                        if (locked) this.forceExit();
                    }
                );
            } catch (_e) {
                this._lockSignalId = 0;
            }
        }
    }

    isActive() {
        return this._activeActor !== null;
    }

    getOwner() {
        return this._activeOwner;
    }

    enterModal(owner, actor, options = {}) {
        if (this._activeActor) {
            this.forceExit();
        }

        const mode = options.actionMode !== undefined
            ? options.actionMode
            : Cinnamon.ActionMode.SYSTEM_MODAL;

        let pushed = false;
        try {
            pushed = Main.pushModal(actor, global.get_current_time(), 0, mode, () => {
                this.forceExit();
            });
        } catch (e) {
            global.logError(`[ubuntusway-tiler@local] pushModal failed for ${owner}: ${e.message}`);
            pushed = false;
        }

        if (!pushed) {
            return false;
        }

        this._activeActor = actor;
        this._activeOwner = owner;
        this._activeCleanup = typeof options.onExit === 'function' ? options.onExit : null;

        // Capture-phase listener on global.stage guarantees keys reach our modal BEFORE
        // St.Entry's clutter_text can consume Return / Left / Right / Home / End / Escape.
        if (typeof options.onCapturedEvent === 'function') {
            const id = global.stage.connect('captured-event', (_stage, event) => {
                const et = event.type();
                if (et === Clutter.EventType.KEY_PRESS || et === Clutter.EventType.BUTTON_PRESS) {
                    this._resetWatchdog(options.watchdogMs);
                }
                try {
                    return options.onCapturedEvent(event);
                } catch (err) {
                    global.logError(`[ubuntusway-tiler@local] Modal captured-event error (${owner}): ${err.message}`);
                    this.forceExit();
                    return Clutter.EVENT_STOP;
                }
            });
            this._signalIds.push({ actor: global.stage, id });
        }

        if (typeof options.onKeyPress === 'function') {
            const id = actor.connect('key-press-event', (_a, event) => {
                this._resetWatchdog(options.watchdogMs);
                try {
                    return options.onKeyPress(event);
                } catch (err) {
                    global.logError(`[ubuntusway-tiler@local] Modal key handler error (${owner}): ${err.message}`);
                    this.forceExit();
                    return Clutter.EVENT_STOP;
                }
            });
            this._signalIds.push({ actor, id });
        }

        if (typeof options.onMotion === 'function') {
            const id = actor.connect('motion-event', (_a, event) => {
                this._resetWatchdog(options.watchdogMs);
                try {
                    return options.onMotion(event);
                } catch (err) {
                    global.logError(`[ubuntusway-tiler@local] Modal motion handler error (${owner}): ${err.message}`);
                    this.forceExit();
                    return Clutter.EVENT_STOP;
                }
            });
            this._signalIds.push({ actor, id });
        }

        if (typeof options.onButtonRelease === 'function') {
            const id = actor.connect('button-release-event', (_a, event) => {
                try {
                    return options.onButtonRelease(event);
                } catch (err) {
                    global.logError(`[ubuntusway-tiler@local] Modal release handler error (${owner}): ${err.message}`);
                    this.forceExit();
                    return Clutter.EVENT_STOP;
                }
            });
            this._signalIds.push({ actor, id });
        }

        this._resetWatchdog(options.watchdogMs);
        return true;
    }

    _resetWatchdog(timeoutMs) {
        this._clearWatchdog();
        if (!timeoutMs || timeoutMs <= 0) return;
        this._watchdogId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, timeoutMs, () => {
            this._watchdogId = 0;
            global.logWarning(`[ubuntusway-tiler@local] Modal watchdog released '${this._activeOwner}'`);
            this.forceExit();
            return GLib.SOURCE_REMOVE;
        });
    }

    _clearWatchdog() {
        if (this._watchdogId > 0) {
            GLib.source_remove(this._watchdogId);
            this._watchdogId = 0;
        }
    }

    forceExit() {
        this._clearWatchdog();
        const actor = this._activeActor;
        const cleanup = this._activeCleanup;
        const signals = this._signalIds;

        this._activeActor = null;
        this._activeOwner = null;
        this._activeCleanup = null;
        this._signalIds = [];

        for (let i = 0; i < signals.length; i++) {
            try {
                signals[i].actor.disconnect(signals[i].id);
            } catch (_e) {
                // Actor already disposed
            }
        }

        if (actor) {
            try {
                Main.popModal(actor, global.get_current_time());
            } catch (e) {
                global.logWarning(`[ubuntusway-tiler@local] popModal warning: ${e.message}`);
            }
        }

        if (cleanup) {
            try {
                cleanup();
            } catch (e) {
                global.logWarning(`[ubuntusway-tiler@local] modal cleanup warning: ${e.message}`);
            }
        }
    }

    enterResizeMode() {
        if (this._activeOwner === 'resize') {
            this.forceExit();
            return;
        }

        const catcher = new St.Widget({
            reactive: true,
            visible: true,
            x: 0,
            y: 0,
            width: 1,
            height: 1,
            opacity: 0
        });
        Main.uiGroup.add_child(catcher);

        const banner = () => {
            const c = this._getConfig();
            return `RESIZE  [H/J/K/L or Arrows: ${c.resizeStepPx}px]  [+/- Gaps: ${c.innerGap}px]  [Enter/Esc: Exit]`;
        };

        const monIdx = global.display.get_current_monitor();
        this._osd.showPersistent(banner(), 'ubuntusway-osd-resize', monIdx);
        if (this._callbacks.onModeChange) this._callbacks.onModeChange('RESIZE');

        const ok = this.enterModal('resize', catcher, {
            watchdogMs: RESIZE_WATCHDOG_MS,
            onCapturedEvent: event => {
                if (event.type() !== Clutter.EventType.KEY_PRESS) {
                    return Clutter.EVENT_PROPAGATE;
                }
                const code = event.get_key_code();
                const sym = event.get_key_symbol();
                const c = this._getConfig();
                const px = Math.max(1, c.resizeStepPx || 10);
                const gapStep = Math.max(1, c.gapStepPx || 5);

                if (code === KEYCODE_ESCAPE || code === KEYCODE_RETURN || code === KEYCODE_KP_ENTER ||
                    sym === Clutter.KEY_Escape || sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) {
                    this.forceExit();
                    return Clutter.EVENT_STOP;
                }
                if (code === KEYCODE_H || code === KEYCODE_LEFT || sym === Clutter.KEY_Left || sym === Clutter.KEY_h) {
                    if (this._callbacks.onResize) this._callbacks.onResize('left', px);
                    return Clutter.EVENT_STOP;
                }
                if (code === KEYCODE_L || code === KEYCODE_RIGHT || sym === Clutter.KEY_Right || sym === Clutter.KEY_l) {
                    if (this._callbacks.onResize) this._callbacks.onResize('right', px);
                    return Clutter.EVENT_STOP;
                }
                if (code === KEYCODE_K || code === KEYCODE_UP || sym === Clutter.KEY_Up || sym === Clutter.KEY_k) {
                    if (this._callbacks.onResize) this._callbacks.onResize('up', px);
                    return Clutter.EVENT_STOP;
                }
                if (code === KEYCODE_J || code === KEYCODE_DOWN || sym === Clutter.KEY_Down || sym === Clutter.KEY_j) {
                    if (this._callbacks.onResize) this._callbacks.onResize('down', px);
                    return Clutter.EVENT_STOP;
                }
                if (code === KEYCODE_MINUS || code === KEYCODE_KP_MINUS || sym === Clutter.KEY_minus || sym === Clutter.KEY_KP_Subtract) {
                    if (this._callbacks.onGapDelta) this._callbacks.onGapDelta(-gapStep);
                    this._osd.showPersistent(banner(), 'ubuntusway-osd-resize', monIdx);
                    return Clutter.EVENT_STOP;
                }
                if (code === KEYCODE_EQUAL || code === KEYCODE_KP_PLUS || sym === Clutter.KEY_plus || sym === Clutter.KEY_equal || sym === Clutter.KEY_KP_Add) {
                    if (this._callbacks.onGapDelta) this._callbacks.onGapDelta(gapStep);
                    this._osd.showPersistent(banner(), 'ubuntusway-osd-resize', monIdx);
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_STOP;
            },
            onExit: () => {
                this._osd.hidePersistent();
                if (this._callbacks.onModeChange) this._callbacks.onModeChange('');
                const parent = catcher.get_parent();
                if (parent) parent.remove_child(catcher);
                catcher.destroy();
            }
        });

        if (!ok) {
            this._osd.hidePersistent();
            if (this._callbacks.onModeChange) this._callbacks.onModeChange('');
            const parent = catcher.get_parent();
            if (parent) parent.remove_child(catcher);
            catcher.destroy();
            this._osd.show('Resize mode unavailable (modal busy)', monIdx);
        }
    }

    destroy() {
        this.forceExit();
        if (this._lockSignalId > 0 && Main.screensaverController) {
            try {
                Main.screensaverController.disconnect(this._lockSignalId);
            } catch (_e) {
                // Ignore
            }
            this._lockSignalId = 0;
        }
    }
};
