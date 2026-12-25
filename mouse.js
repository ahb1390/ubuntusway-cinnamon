// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Mouse interaction controller
 *
 * - Divider handle drag resizing for tiled split containers
 * - Super+Left-drag on tiled window -> swap with target tiled window under drop point
 * - Super+Right-drag on tiled window -> resize along drag delta
 * - Floating window move/resize uses Muffin's native `mouse-button-modifier = '<Super>'`
 *   (backed up and restored automatically by keybindings.js)
 */

const Clutter = imports.gi.Clutter;
const Meta = imports.gi.Meta;
const St = imports.gi.St;
const Main = imports.ui.main;

var MouseController = class MouseController {
    constructor(modalManager, callbacks) {
        // { onDividerResize(info, deltaPx), onDividerResizeEnd(), onSwapTiledAt(win, x, y),
        //   onResizeTiledDelta(win, dx, dy), isTiled(win), isEnabled() }
        this._modal = modalManager;
        this._cb = callbacks;

        this._grabBeginId = 0;
        this._grabEndId = 0;
        this._activeTiledGrab = null; // { win, op, startX, startY }
        this._dividerDrag = null;     // { info, startX, startY, lastDelta }
    }

    start() {
        this._grabBeginId = global.display.connect('grab-op-begin', (_d, win, op) => {
            this._onGrabOpBegin(win, op);
        });
        this._grabEndId = global.display.connect('grab-op-end', (_d, win, op) => {
            this._onGrabOpEnd(win, op);
        });
    }

    _onGrabOpBegin(win, op) {
        if (!win || !this._cb.isEnabled || !this._cb.isEnabled()) return;
        if (!this._cb.isTiled || !this._cb.isTiled(win)) return;

        const isMove = (op === Meta.GrabOp.MOVING || op === Meta.GrabOp.KEYBOARD_MOVING);
        const isResize = (
            op === Meta.GrabOp.RESIZING_NW || op === Meta.GrabOp.RESIZING_N ||
            op === Meta.GrabOp.RESIZING_NE || op === Meta.GrabOp.RESIZING_E ||
            op === Meta.GrabOp.RESIZING_SW || op === Meta.GrabOp.RESIZING_S ||
            op === Meta.GrabOp.RESIZING_SE || op === Meta.GrabOp.RESIZING_W
        );

        if (!isMove && !isResize) return;
        const [px, py] = global.get_pointer();
        this._activeTiledGrab = {
            win,
            op,
            kind: isMove ? 'move' : 'resize',
            startX: px,
            startY: py
        };
    }

    _onGrabOpEnd(win, _op) {
        const grab = this._activeTiledGrab;
        this._activeTiledGrab = null;
        if (!grab || !win || grab.win !== win) {
            if (this._cb.onSnapBack) this._cb.onSnapBack(win);
            return;
        }

        const [px, py] = global.get_pointer();
        const dx = px - grab.startX;
        const dy = py - grab.startY;
        const movedEnough = Math.abs(dx) > 12 || Math.abs(dy) > 12;

        if (grab.kind === 'move' && movedEnough && this._cb.onSwapTiledAt) {
            this._cb.onSwapTiledAt(win, px, py);
            return;
        }
        if (grab.kind === 'resize' && movedEnough && this._cb.onResizeTiledDelta) {
            this._cb.onResizeTiledDelta(win, grab.op, dx, dy);
            return;
        }
        if (this._cb.onSnapBack) {
            this._cb.onSnapBack(win);
        }
    }

    startDividerDrag(dividerInfo, startX, startY) {
        if (!this._cb.isEnabled || !this._cb.isEnabled()) return;
        if (this._modal.isActive()) return;

        const catcher = new St.Widget({
            reactive: true,
            visible: true,
            x: 0,
            y: 0,
            width: global.stage.width,
            height: global.stage.height,
            opacity: 0
        });
        Main.uiGroup.add_child(catcher);

        this._dividerDrag = {
            info: dividerInfo,
            startX,
            startY,
            lastCoord: dividerInfo.orientation === 'splith' ? startX : startY
        };

        global.display.set_cursor(
            dividerInfo.orientation === 'splith' ? Meta.Cursor.COL_RESIZE : Meta.Cursor.ROW_RESIZE
        );

        const ok = this._modal.enterModal('divider-drag', catcher, {
            watchdogMs: 15000,
            onMotion: (event) => {
                if (!this._dividerDrag) return Clutter.EVENT_STOP;
                const [cx, cy] = event.get_coords();
                const cur = this._dividerDrag.info.orientation === 'splith' ? cx : cy;
                const delta = Math.round(cur - this._dividerDrag.lastCoord);
                if (Math.abs(delta) >= 2) {
                    this._dividerDrag.lastCoord = cur;
                    if (this._cb.onDividerResize) {
                        this._cb.onDividerResize(this._dividerDrag.info, delta);
                    }
                }
                return Clutter.EVENT_STOP;
            },
            onButtonRelease: () => {
                this._modal.forceExit();
                return Clutter.EVENT_STOP;
            },
            onKeyPress: (event) => {
                if (event.get_key_code() === 9 || event.get_key_symbol() === Clutter.KEY_Escape) {
                    this._modal.forceExit();
                }
                return Clutter.EVENT_STOP;
            },
            onExit: () => {
                this._dividerDrag = null;
                global.display.set_cursor(Meta.Cursor.DEFAULT);
                const parent = catcher.get_parent();
                if (parent) parent.remove_child(catcher);
                catcher.destroy();
                if (this._cb.onDividerResizeEnd) {
                    this._cb.onDividerResizeEnd();
                }
            }
        });

        if (!ok) {
            this._dividerDrag = null;
            global.display.set_cursor(Meta.Cursor.DEFAULT);
            const parent = catcher.get_parent();
            if (parent) parent.remove_child(catcher);
            catcher.destroy();
        }
    }

    destroy() {
        this._activeTiledGrab = null;
        this._dividerDrag = null;
        if (this._grabBeginId > 0) {
            try { global.display.disconnect(this._grabBeginId); } catch (_e) { /* ignore */ }
            this._grabBeginId = 0;
        }
        if (this._grabEndId > 0) {
            try { global.display.disconnect(this._grabEndId); } catch (_e) { /* ignore */ }
            this._grabEndId = 0;
        }
    }
};
