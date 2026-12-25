// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Multi-window Scratchpad Manager
 *
 * Uses a dedicated internal `tilerHidden` state set (supplied by TilingManager)
 * so calling `minimize()` for hidden scratchpad windows is NEVER confused with
 * the user manually minimizing or closing a window.
 */

const Meta = imports.gi.Meta;

var ScratchpadManager = class ScratchpadManager {
    constructor(callbacks) {
        // { markHidden, unmarkHidden, isHidden, removeFromTrees, markFloating, onChanged }
        this._cb = callbacks;
        this._entries = []; // Array<{ win, rect, hidden, lastShown }>
        this._cycleCursor = 0;
    }

    has(win) {
        return this._entries.some(e => e.win === win);
    }

    count() {
        return this._entries.length;
    }

    getAllWindows() {
        return this._entries.map(e => e.win);
    }

    isHidden(win) {
        const entry = this._entries.find(e => e.win === win);
        return entry ? entry.hidden : false;
    }

    /**
     * Move a window to the scratchpad and hide it.
     */
    send(win) {
        if (!win) return false;
        if (win.is_fullscreen()) {
            win.unmake_fullscreen();
        }
        if (win.get_maximized() !== 0) {
            win.unmaximize(Meta.MaximizeFlags.BOTH);
        }

        const rect = win.get_frame_rect();
        const savedRect = (rect && rect.width > 50 && rect.height > 50)
            ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
            : null;

        this._cb.removeFromTrees(win);
        this._cb.markFloating(win, true);

        let entry = this._entries.find(e => e.win === win);
        if (!entry) {
            entry = { win, rect: savedRect, hidden: true };
            this._entries.push(entry);
        } else {
            if (savedRect) entry.rect = savedRect;
            entry.hidden = true;
        }

        this._cb.markHidden(win);
        try {
            if (!win.minimized) win.minimize();
        } catch (_e) {
            // Ignore transient window state error
        }

        if (this._cb.onChanged) this._cb.onChanged();
        return true;
    }

    /**
     * Hide a currently visible scratchpad window (saving its latest floating rect).
     */
    hideWindow(win) {
        const entry = this._entries.find(e => e.win === win);
        if (!entry) return false;
        const rect = win.get_frame_rect();
        if (rect && rect.width > 50 && rect.height > 50) {
            entry.rect = { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        }
        entry.hidden = true;
        this._cb.markHidden(win);
        try {
            if (!win.minimized) win.minimize();
        } catch (_e) {
            // Ignore
        }
        if (this._cb.onChanged) this._cb.onChanged();
        return true;
    }

    /**
     * Show/cycle scratchpad window (exact Sway `scratchpad show` semantics):
     * - If the currently focused window is a visible scratchpad window -> hide it.
     * - Otherwise show the next hidden scratchpad window (or pull a visible one
     *   from another workspace) centered on the active monitor/workspace.
     */
    toggleShow(focusWindow, activeWorkspace, activeMonitor) {
        if (this._entries.length === 0) return { action: 'empty', win: null };

        // 1. If focused window is a scratchpad window -> hide it back to scratchpad
        if (focusWindow && this.has(focusWindow)) {
            this.hideWindow(focusWindow);
            return { action: 'hide', win: focusWindow };
        }

        // 2. Pick next hidden entry (or next entry in rotation)
        let chosen = null;
        const n = this._entries.length;
        for (let offset = 0; offset < n; offset++) {
            const idx = (this._cycleCursor + offset) % n;
            if (this._entries[idx].hidden) {
                chosen = this._entries[idx];
                this._cycleCursor = (idx + 1) % n;
                break;
            }
        }
        if (!chosen) {
            chosen = this._entries[this._cycleCursor % n];
            this._cycleCursor = (this._cycleCursor + 1) % n;
        }

        this.reveal(chosen.win, activeWorkspace, activeMonitor);
        return { action: 'show', win: chosen.win };
    }

    reveal(win, activeWorkspace, activeMonitor) {
        const entry = this._entries.find(e => e.win === win);
        if (!entry) return false;

        entry.hidden = false;
        this._cb.unmarkHidden(win);

        try {
            if (activeWorkspace && win.get_workspace() !== activeWorkspace) {
                win.change_workspace(activeWorkspace);
            }
            if (win.minimized) {
                win.unminimize();
            }
        } catch (_e) {
            // Ignore
        }

        // Restore comfortable centered geometry on current monitor work area
        const area = activeWorkspace
            ? activeWorkspace.get_work_area_for_monitor(activeMonitor >= 0 ? activeMonitor : 0)
            : null;
        if (area) {
            const targetW = entry.rect
                ? Math.min(entry.rect.width, area.width - 20)
                : Math.round(area.width * 0.65);
            const targetH = entry.rect
                ? Math.min(entry.rect.height, area.height - 20)
                : Math.round(area.height * 0.65);
            const w = Math.max(200, targetW);
            const h = Math.max(150, targetH);
            const x = Math.round(area.x + (area.width - w) / 2);
            const y = Math.round(area.y + (area.height - h) / 2);
            try {
                if (win.get_maximized() !== 0) win.unmaximize(Meta.MaximizeFlags.BOTH);
                win.move_resize_frame(false, x, y, w, h);
            } catch (_e) {
                // Ignore
            }
        }

        try {
            if (typeof win.raise === 'function') win.raise();
            win.activate(global.get_current_time());
        } catch (_e) {
            // Ignore
        }
        if (this._cb.onChanged) this._cb.onChanged();
        return true;
    }

    /**
     * When a user explicitly toggles a scratchpad window back to tiling (`Super+Shift+Space`)
     * or closes it, remove it from scratchpad tracking cleanly.
     */
    release(win) {
        const idx = this._entries.findIndex(e => e.win === win);
        if (idx === -1) return false;
        this._entries.splice(idx, 1);
        this._cb.unmarkHidden(win);
        if (this._cycleCursor >= this._entries.length) this._cycleCursor = 0;
        if (this._cb.onChanged) this._cb.onChanged();
        return true;
    }

    onWindowUnmanaged(win) {
        return this.release(win);
    }

    /**
     * On extension disable, restore all hidden scratchpad windows so nothing stays lost.
     */
    restoreAll() {
        const items = this._entries.slice();
        this._entries = [];
        this._cycleCursor = 0;
        for (const entry of items) {
            this._cb.unmarkHidden(entry.win);
            try {
                if (entry.win && entry.win.minimized) {
                    entry.win.unminimize();
                }
            } catch (_e) {
                // Window already gone
            }
        }
    }
};
