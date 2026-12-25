// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Scrollable Window Switcher (Super+P) & Urgent/LRU Alt+Tab
 *
 * No artificial item cap: displays ALL open windows across all workspaces inside
 * a scrollable `St.ScrollView` with workspace badges, urgent indicators, and tags.
 */

const Clutter = imports.gi.Clutter;
const St = imports.gi.St;
const Main = imports.ui.main;

const KEYCODE_ESCAPE = 9;
const KEYCODE_RETURN = 36;
const KEYCODE_KP_ENTER = 104;
const KEYCODE_UP = 111;
const KEYCODE_DOWN = 116;
const KEYCODE_TAB = 23;

var WindowSwitcher = class WindowSwitcher {
    constructor(modalManager, providers) {
        this._modal = modalManager;
        this._providers = providers;
        this._backdrop = null;
        this._entry = null;
        this._scrollView = null;
        this._listBox = null;
        this._allItems = [];
        this._filtered = [];
        this._selectedIndex = 0;
        this._rows = [];
    }

    switchUrgentOrLRU() {
        const current = global.display.get_focus_window();
        const lru = this._providers.getWindowsLRU();
        if (!lru || lru.length === 0) return false;

        for (let i = 0; i < lru.length; i++) {
            const w = lru[i];
            if (w !== current && this._providers.isUrgent(w)) {
                this._providers.activateWindow(w);
                return true;
            }
        }
        for (let i = 0; i < lru.length; i++) {
            const w = lru[i];
            if (w !== current) {
                this._providers.activateWindow(w);
                return true;
            }
        }
        return false;
    }

    open() {
        if (this._backdrop) {
            this.close();
            return;
        }
        this._loadItems();
        this._buildUI();
        this._refreshList('');

        const ok = this._modal.enterModal('switcher', this._backdrop, {
            watchdogMs: 60000,
            onCapturedEvent: event => this._onCapturedEvent(event),
            onExit: () => this._teardown()
        });
        if (!ok) {
            this._teardown();
            return;
        }
        if (this._entry && this._entry.clutter_text) this._entry.clutter_text.grab_key_focus();
    }

    close() {
        if (this._modal.getOwner() === 'switcher') this._modal.forceExit();
        else this._teardown();
    }

    _loadItems() {
        const lru = this._providers.getWindowsLRU() || [];
        const current = global.display.get_focus_window();
        this._allItems = lru.map(win => {
            const ws = win.get_workspace();
            const wsNum = ws ? ws.index() + 1 : 0;
            const wmClass = win.get_wm_class() || 'window';
            const title = win.get_title() || wmClass;
            const tags = this._providers.getWindowTags ? this._providers.getWindowTags(win) : [];
            const urgent = this._providers.isUrgent ? this._providers.isUrgent(win) : false;
            return { win, wsNum, wmClass, title, tags, urgent, isCurrent: win === current };
        });
        this._selectedIndex = (this._allItems.length > 1 && this._allItems[0].isCurrent) ? 1 : 0;
    }

    _buildUI() {
        const monIdx = global.display.get_current_monitor();
        const mon = Main.layoutManager.monitors[monIdx] || { x: 0, y: 0, width: global.stage.width, height: global.stage.height };
        const maxH = Math.round(Math.min(540, mon.height * 0.72));

        this._backdrop = new St.Bin({
            style_class: 'ubuntusway-modal-backdrop',
            reactive: true,
            x: mon.x,
            y: mon.y,
            width: mon.width,
            height: mon.height,
            x_align: St.Align.MIDDLE,
            y_align: St.Align.MIDDLE
        });
        this._backdrop.connect('button-press-event', (_a, ev) => {
            if (ev.get_source() === this._backdrop) {
                this.close();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        const panel = new St.BoxLayout({
            style_class: 'ubuntusway-launcher',
            vertical: true,
            reactive: true,
            height: maxH
        });

        this._entry = new St.Entry({
            style_class: 'ubuntusway-launcher-entry',
            hint_text: `Switch window (${this._allItems.length} open, LRU order)...`,
            can_focus: true,
            track_hover: true
        });
        this._entry.clutter_text.connect('text-changed', () => {
            this._selectedIndex = 0;
            this._refreshList(this._entry.get_text() || '');
        });
        this._entry.clutter_text.connect('activate', () => {
            this._activateSelected();
        });

        this._scrollView = new St.ScrollView({
            style_class: 'ubuntusway-drawer-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            enable_mouse_scrolling: true,
            y_expand: true
        });
        this._listBox = new St.BoxLayout({
            style_class: 'ubuntusway-launcher-list',
            vertical: true
        });
        this._scrollView.add_actor(this._listBox);

        panel.add_child(this._entry);
        panel.add_child(this._scrollView);
        this._backdrop.set_child(panel);
        Main.uiGroup.add_child(this._backdrop);
    }

    _refreshList(query) {
        if (!this._listBox) return;
        const q = (query || '').trim().toLowerCase();

        this._filtered = this._allItems.filter(it => {
            if (!q) return true;
            return it.title.toLowerCase().includes(q) ||
                it.wmClass.toLowerCase().includes(q) ||
                `ws${it.wsNum}`.includes(q) ||
                it.tags.some(t => t.toLowerCase().includes(q));
        });

        if (this._selectedIndex >= this._filtered.length) {
            this._selectedIndex = Math.max(0, this._filtered.length - 1);
        }

        this._listBox.destroy_all_children();
        this._rows = [];

        if (this._filtered.length === 0) {
            this._listBox.add_child(new St.Label({
                style_class: 'ubuntusway-launcher-subtitle',
                text: 'No matching windows'
            }));
            return;
        }

        this._filtered.forEach((it, idx) => {
            const btn = new St.Button({
                style_class: idx === this._selectedIndex
                    ? 'ubuntusway-launcher-item ubuntusway-launcher-item-selected'
                    : 'ubuntusway-launcher-item',
                reactive: true,
                x_fill: true,
                can_focus: false
            });

            const row = new St.BoxLayout({ vertical: false, x_expand: true });
            const badgeText = it.urgent ? `[! WS ${it.wsNum}]` : `[WS ${it.wsNum}]`;
            row.add_child(new St.Label({
                style_class: 'ubuntusway-badge',
                text: badgeText,
                y_align: Clutter.ActorAlign.CENTER
            }));

            const textCol = new St.BoxLayout({ vertical: true, x_expand: true });
            const shortTitle = it.title.length > 68 ? it.title.slice(0, 65) + '…' : it.title;
            textCol.add_child(new St.Label({
                style_class: 'ubuntusway-launcher-title',
                text: shortTitle
            }));
            const sub = it.tags.length > 0 ? `${it.wmClass}  ·  ${it.tags.join(', ')}` : it.wmClass;
            textCol.add_child(new St.Label({
                style_class: 'ubuntusway-launcher-subtitle',
                text: sub
            }));
            row.add_child(textCol);

            btn.set_child(row);
            btn.connect('clicked', () => {
                this.close();
                this._providers.activateWindow(it.win);
            });
            this._listBox.add_child(btn);
            this._rows.push(btn);
        });
    }

    _updateHighlight() {
        for (let i = 0; i < this._rows.length; i++) {
            this._rows[i].set_style_class_name(
                i === this._selectedIndex
                    ? 'ubuntusway-launcher-item ubuntusway-launcher-item-selected'
                    : 'ubuntusway-launcher-item'
            );
        }
        const vbar = this._scrollView ? this._scrollView.get_vscroll_bar() : null;
        const adj = vbar ? vbar.get_adjustment() : null;
        if (adj) {
            const rowH = 52;
            const top = this._selectedIndex * rowH;
            const cur = adj.value;
            const page = adj.page_size;
            if (page && page > 0) {
                if (top < cur) adj.value = Math.max(0, top);
                else if (top + rowH > cur + page) adj.value = Math.max(0, top + rowH - page);
            }
        }
    }

    _activateSelected() {
        if (this._filtered.length === 0) return;
        const chosen = this._filtered[this._selectedIndex];
        this.close();
        this._providers.activateWindow(chosen.win);
    }

    _onCapturedEvent(event) {
        if (event.type() !== Clutter.EventType.KEY_PRESS) return Clutter.EVENT_PROPAGATE;
        const code = event.get_key_code();
        const sym = event.get_key_symbol();
        const n = this._filtered.length;

        if (code === KEYCODE_ESCAPE || sym === Clutter.KEY_Escape) {
            this.close();
            return Clutter.EVENT_STOP;
        }
        if (code === KEYCODE_UP || sym === Clutter.KEY_Up) {
            if (n > 0) { this._selectedIndex = (this._selectedIndex - 1 + n) % n; this._updateHighlight(); }
            return Clutter.EVENT_STOP;
        }
        if (code === KEYCODE_DOWN || code === KEYCODE_TAB || sym === Clutter.KEY_Down || sym === Clutter.KEY_Tab) {
            if (n > 0) { this._selectedIndex = (this._selectedIndex + 1) % n; this._updateHighlight(); }
            return Clutter.EVENT_STOP;
        }
        if (code === KEYCODE_RETURN || code === KEYCODE_KP_ENTER || sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) {
            this._activateSelected();
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _teardown() {
        if (this._backdrop) {
            const p = this._backdrop.get_parent();
            if (p) p.remove_child(this._backdrop);
            this._backdrop.destroy();
            this._backdrop = null;
            this._entry = null;
            this._scrollView = null;
            this._listBox = null;
            this._rows = [];
        }
        this._allItems = [];
        this._filtered = [];
    }

    destroy() {
        this.close();
    }
};
