// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Searchable Keybindings Cheatsheet (Super+? / Panel Help)
 * Native replacement for Ubuntu Sway's `nwg-wrapper/help.sh`.
 */

const Clutter = imports.gi.Clutter;
const St = imports.gi.St;
const Main = imports.ui.main;

const KEYCODE_ESCAPE = 9;

var SHORTCUT_ENTRIES = [
    { cat: 'Navigation', key: 'Super + H/J/K/L  |  Arrows', desc: 'Move focus left / down / up / right' },
    { cat: 'Navigation', key: 'Super + Shift + H/J/K/L  |  Arrows', desc: 'Move container left / down / up / right' },
    { cat: 'Navigation', key: 'Super + A', desc: 'Focus parent container' },
    { cat: 'Navigation', key: 'Super + [  /  ]', desc: 'Previous / next top-level container' },
    { cat: 'Navigation', key: 'Super + Space', desc: 'Toggle focus between tiling & floating' },
    { cat: 'Navigation', key: 'Alt + Shift', desc: 'Switch keyboard layout (us / ir)' },
    { cat: 'Layouts', key: 'Super + B  /  V', desc: 'Split horizontally / vertically' },
    { cat: 'Layouts', key: 'Super + S  /  W  /  E', desc: 'Stacked / Tabbed / Toggle split' },
    { cat: 'Layouts', key: 'Super + F', desc: 'Toggle fullscreen' },
    { cat: 'Layouts', key: 'Super + Shift + Space', desc: 'Toggle window floating / tiling' },
    { cat: 'Layouts', key: 'Super + Shift + Q', desc: 'Close focused window' },
    { cat: 'Resize', key: 'Super + R', desc: 'Enter Resize Mode (10px steps)' },
    { cat: 'Resize', key: 'H/J/K/L or Arrows (in Resize)', desc: 'Shrink/grow width & height (10px)' },
    { cat: 'Resize', key: '+ / - (in Resize)', desc: 'Increase / decrease inner gaps (5px)' },
    { cat: 'Resize', key: 'Enter / Escape (in Resize)', desc: 'Exit Resize Mode' },
    { cat: 'Workspaces', key: 'Super + 1..9 / 0', desc: 'Switch to workspace 1..10 (odd=auto, even=manual)' },
    { cat: 'Workspaces', key: 'Super + Shift + 1..9 / 0', desc: 'Move window to workspace 1..10 (no follow)' },
    { cat: 'Workspaces', key: 'Super + Tab', desc: 'Back and forth to previous workspace' },
    { cat: 'Workspaces', key: 'Super + N', desc: 'Switch to first empty workspace' },
    { cat: 'Workspaces', key: 'Super + Shift + N / M', desc: 'Move to empty workspace (stay / follow)' },
    { cat: 'Workspaces', key: 'Super + Shift + D', desc: 'Open Application Drawer on empty workspace' },
    { cat: 'Scratchpad', key: 'Super + Shift + -', desc: 'Move focused window to scratchpad' },
    { cat: 'Scratchpad', key: 'Super + -', desc: 'Show / cycle / hide scratchpad window' },
    { cat: 'Apps', key: 'Super + Enter', desc: 'Launch terminal in active window CWD' },
    { cat: 'Apps', key: 'Super + Shift + Enter', desc: 'Launch terminal in default directory' },
    { cat: 'Apps', key: 'Super + D', desc: 'Open full Application Drawer (all apps)' },
    { cat: 'Apps', key: 'Super + P', desc: 'Searchable LRU window switcher' },
    { cat: 'Apps', key: 'Alt + Tab', desc: 'Switch to urgent or most-recent window' },
    { cat: 'System', key: 'Super + ?', desc: 'Toggle this Keybindings Cheatsheet' },
    { cat: 'System', key: 'Super + Shift + C', desc: 'Reload config (preserves backup)' },
    { cat: 'System', key: 'Super + Shift + E', desc: 'Power menu (Logout / Restart / Shutdown)' },
    { cat: 'Mouse', key: 'Super + Left / Right Drag', desc: 'Move/swap or resize floating & tiled windows' },
    { cat: 'Mouse', key: 'Tab click / Middle-click', desc: 'Activate tab or close window in Tab/Stack header' }
];

var CheatsheetOverlay = class CheatsheetOverlay {
    constructor(modalManager) {
        this._modal = modalManager;
        this._backdrop = null;
        this._entry = null;
        this._listBox = null;
    }

    open() {
        if (this._backdrop) {
            this.close();
            return;
        }
        this._buildUI();
        this._render('');

        const ok = this._modal.enterModal('cheatsheet', this._backdrop, {
            watchdogMs: 120000,
            onCapturedEvent: event => {
                if (event.type() !== Clutter.EventType.KEY_PRESS) return Clutter.EVENT_PROPAGATE;
                if (event.get_key_code() === KEYCODE_ESCAPE || event.get_key_symbol() === Clutter.KEY_Escape) {
                    this.close();
                    return Clutter.EVENT_STOP;
                }
                return Clutter.EVENT_PROPAGATE;
            },
            onExit: () => this._teardown()
        });
        if (!ok) {
            this._teardown();
            return;
        }
        if (this._entry && this._entry.clutter_text) this._entry.clutter_text.grab_key_focus();
    }

    close() {
        if (this._modal.getOwner() === 'cheatsheet') this._modal.forceExit();
        else this._teardown();
    }

    _buildUI() {
        const monIdx = global.display.get_current_monitor();
        const mon = Main.layoutManager.monitors[monIdx] || { x: 0, y: 0, width: global.stage.width, height: global.stage.height };
        const w = Math.round(Math.min(760, mon.width * 0.78));
        const h = Math.round(Math.min(600, mon.height * 0.80));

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
            style_class: 'ubuntusway-drawer',
            vertical: true,
            reactive: true,
            width: w,
            height: h
        });

        panel.add_child(new St.Label({
            style_class: 'ubuntusway-power-title',
            text: 'Ubuntu Sway Cinnamon — Keybindings'
        }));

        this._entry = new St.Entry({
            style_class: 'ubuntusway-drawer-entry',
            hint_text: 'Filter shortcuts...',
            can_focus: true
        });
        this._entry.clutter_text.connect('text-changed', () => {
            this._render(this._entry.get_text() || '');
        });

        const scroll = new St.ScrollView({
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
        scroll.add_actor(this._listBox);

        panel.add_child(this._entry);
        panel.add_child(scroll);
        panel.add_child(new St.Label({
            style_class: 'ubuntusway-drawer-hint',
            text: 'Press Escape or click outside to close'
        }));

        this._backdrop.set_child(panel);
        Main.uiGroup.add_child(this._backdrop);
    }

    _render(query) {
        if (!this._listBox) return;
        this._listBox.destroy_all_children();
        const q = (query || '').trim().toLowerCase();
        const items = SHORTCUT_ENTRIES.filter(it =>
            !q || it.cat.toLowerCase().includes(q) || it.key.toLowerCase().includes(q) || it.desc.toLowerCase().includes(q)
        );
        for (const it of items) {
            const row = new St.BoxLayout({ style_class: 'ubuntusway-cheatsheet-row', vertical: false });
            row.add_child(new St.Label({
                style_class: 'ubuntusway-cheatsheet-key',
                text: it.key,
                y_align: Clutter.ActorAlign.CENTER
            }));
            row.add_child(new St.Label({
                style_class: 'ubuntusway-cheatsheet-desc',
                text: `${it.desc}  (${it.cat})`,
                y_align: Clutter.ActorAlign.CENTER,
                x_expand: true
            }));
            this._listBox.add_child(row);
        }
    }

    _teardown() {
        if (this._backdrop) {
            const p = this._backdrop.get_parent();
            if (p) p.remove_child(this._backdrop);
            this._backdrop.destroy();
            this._backdrop = null;
            this._entry = null;
            this._listBox = null;
        }
    }

    destroy() {
        this.close();
    }
};
