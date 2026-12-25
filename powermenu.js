// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Exit / Power menu (Super+Shift+E)
 *
 * Uses Cinnamon's session facilities with explicit two-step confirmation so
 * accidental key presses cannot terminate the session.
 */

const Clutter = imports.gi.Clutter;
const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const St = imports.gi.St;
const Main = imports.ui.main;

const KEYCODE_ESCAPE = 9;
const KEYCODE_RETURN = 36;
const KEYCODE_KP_ENTER = 104;
const KEYCODE_H = 43;
const KEYCODE_L = 46;
const KEYCODE_LEFT = 113;
const KEYCODE_RIGHT = 114;
const KEYCODE_TAB = 23;

const SESSION_BUS_IFACE = `
<node>
  <interface name="org.gnome.SessionManager">
    <method name="Logout">
      <arg type="u" name="mode" direction="in"/>
    </method>
    <method name="Reboot"/>
    <method name="Shutdown"/>
  </interface>
</node>`;

const SessionProxy = Gio.DBusProxy.makeProxyWrapper(SESSION_BUS_IFACE);

var PowerMenu = class PowerMenu {
    constructor(modalManager) {
        this._modal = modalManager;
        this._backdrop = null;
        this._confirming = null;
        this._selectedIndex = 0;
        this._buttons = [];

        this._actions = [
            { id: 'logout', label: 'Logout', danger: false, run: () => this._runAction('logout') },
            { id: 'restart', label: 'Restart', danger: false, run: () => this._runAction('restart') },
            { id: 'shutdown', label: 'Shutdown', danger: true, run: () => this._runAction('shutdown') },
            { id: 'cancel', label: 'Cancel', danger: false, run: () => this.close() }
        ];
    }

    open() {
        if (this._backdrop) {
            this.close();
            return;
        }
        this._confirming = null;
        this._selectedIndex = 0;
        this._buildUI();

        const ok = this._modal.enterModal('power-menu', this._backdrop, {
            watchdogMs: 30000,
            onCapturedEvent: event => {
                if (event.type() !== Clutter.EventType.KEY_PRESS) return Clutter.EVENT_PROPAGATE;
                return this._onKeyPress(event);
            },
            onExit: () => this._teardown()
        });
        if (!ok) {
            this._teardown();
        }
    }

    close() {
        if (this._modal.getOwner() === 'power-menu') {
            this._modal.forceExit();
        } else {
            this._teardown();
        }
    }

    _buildUI() {
        const monIdx = global.display.get_current_monitor();
        const mon = Main.layoutManager.monitors[monIdx];

        this._backdrop = new St.Bin({
            style_class: 'ubuntusway-modal-backdrop',
            reactive: true,
            x: mon ? mon.x : 0,
            y: mon ? mon.y : 0,
            width: mon ? mon.width : global.stage.width,
            height: mon ? mon.height : global.stage.height,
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

        this._card = new St.BoxLayout({
            style_class: 'ubuntusway-power-dialog',
            vertical: true,
            reactive: true
        });
        this._title = new St.Label({ style_class: 'ubuntusway-power-title', text: '' });
        this._subtitle = new St.Label({ style_class: 'ubuntusway-power-subtitle', text: '' });
        this._row = new St.BoxLayout({ style_class: 'ubuntusway-power-row', vertical: false });

        this._card.add_child(this._title);
        this._card.add_child(this._subtitle);
        this._card.add_child(this._row);
        this._backdrop.set_child(this._card);
        Main.uiGroup.add_child(this._backdrop);

        this._renderState();
    }

    _renderState() {
        if (!this._row) return;
        this._row.destroy_all_children();
        this._buttons = [];

        if (!this._confirming) {
            this._title.set_text('Session Power Menu');
            this._subtitle.set_text('Use Left/Right or H/L to choose, Enter to select, Esc to cancel');
            this._actions.forEach((act, idx) => {
                const btn = new St.Button({
                    label: act.label,
                    reactive: true,
                    can_focus: false,
                    style_class: this._buttonStyle(idx, act.danger)
                });
                btn.connect('clicked', () => this._activateAction(act));
                this._row.add_child(btn);
                this._buttons.push({ btn, act });
            });
        } else {
            const label = this._confirming.label;
            this._title.set_text(`Confirm ${label}?`);
            this._subtitle.set_text(`Press Enter to ${label.toLowerCase()} now, or Esc to go back`);
            const choices = [
                { id: 'yes', label: `Yes, ${label}`, danger: this._confirming.danger, run: this._confirming.run },
                { id: 'no', label: 'Back', danger: false, run: () => { this._confirming = null; this._selectedIndex = 0; this._renderState(); } }
            ];
            choices.forEach((act, idx) => {
                const btn = new St.Button({
                    label: act.label,
                    reactive: true,
                    can_focus: false,
                    style_class: this._buttonStyle(idx, act.danger)
                });
                btn.connect('clicked', () => act.run());
                this._row.add_child(btn);
                this._buttons.push({ btn, act });
            });
        }
    }

    _buttonStyle(idx, danger) {
        if (idx === this._selectedIndex) {
            return danger ? 'ubuntusway-power-btn ubuntusway-power-btn-danger' : 'ubuntusway-power-btn ubuntusway-power-btn-selected';
        }
        return 'ubuntusway-power-btn';
    }

    _updateSelection() {
        for (let i = 0; i < this._buttons.length; i++) {
            const { btn, act } = this._buttons[i];
            btn.set_style_class_name(this._buttonStyle(i, act.danger));
        }
    }

    _activateAction(act) {
        if (act.id === 'cancel') {
            this.close();
            return;
        }
        this._confirming = act;
        this._selectedIndex = 1; // Safe default: highlight "Back" until user confirms
        this._renderState();
    }

    _onKeyPress(event) {
        const code = event.get_key_code();
        const sym = event.get_key_symbol();
        const n = this._buttons.length;

        if (code === KEYCODE_ESCAPE || sym === Clutter.KEY_Escape) {
            if (this._confirming) {
                this._confirming = null;
                this._selectedIndex = 0;
                this._renderState();
            } else {
                this.close();
            }
            return Clutter.EVENT_STOP;
        }
        if (code === KEYCODE_LEFT || code === KEYCODE_H || sym === Clutter.KEY_Left) {
            this._selectedIndex = (this._selectedIndex - 1 + n) % n;
            this._updateSelection();
            return Clutter.EVENT_STOP;
        }
        if (code === KEYCODE_RIGHT || code === KEYCODE_L || code === KEYCODE_TAB || sym === Clutter.KEY_Right || sym === Clutter.KEY_Tab) {
            this._selectedIndex = (this._selectedIndex + 1) % n;
            this._updateSelection();
            return Clutter.EVENT_STOP;
        }
        if (code === KEYCODE_RETURN || code === KEYCODE_KP_ENTER || sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) {
            const chosen = this._buttons[this._selectedIndex];
            if (chosen) {
                if (this._confirming) chosen.act.run();
                else this._activateAction(chosen.act);
            }
            return Clutter.EVENT_STOP;
        }
        return Clutter.EVENT_STOP;
    }

    _runAction(kind) {
        this.close();
        try {
            // Try Cinnamon's native session manager DBus interface first (mode 1 = no second dialog)
            const proxy = new SessionProxy(Gio.DBus.session, 'org.gnome.SessionManager', '/org/gnome/SessionManager');
            if (kind === 'logout') {
                proxy.LogoutRemote(1, (_r, err) => {
                    if (err) this._fallbackCommand(['cinnamon-session-quit', '--logout', '--no-prompt']);
                });
                return;
            }
            if (kind === 'restart') {
                proxy.RebootRemote((_r, err) => {
                    if (err) this._fallbackCommand(['cinnamon-session-quit', '--reboot', '--no-prompt']);
                });
                return;
            }
            if (kind === 'shutdown') {
                proxy.ShutdownRemote((_r, err) => {
                    if (err) this._fallbackCommand(['cinnamon-session-quit', '--power-off', '--no-prompt']);
                });
                return;
            }
        } catch (_e) {
            if (kind === 'logout') this._fallbackCommand(['cinnamon-session-quit', '--logout', '--no-prompt']);
            else if (kind === 'restart') this._fallbackCommand(['cinnamon-session-quit', '--reboot', '--no-prompt']);
            else if (kind === 'shutdown') this._fallbackCommand(['cinnamon-session-quit', '--power-off', '--no-prompt']);
        }
    }

    _fallbackCommand(argv) {
        try {
            GLib.spawn_async(null, argv, null, GLib.SpawnFlags.SEARCH_PATH, null);
        } catch (e) {
            global.logError(`[ubuntusway-tiler@local] Power command failed (${argv.join(' ')}): ${e.message}`);
        }
    }

    _teardown() {
        if (this._backdrop) {
            const parent = this._backdrop.get_parent();
            if (parent) parent.remove_child(this._backdrop);
            this._backdrop.destroy();
            this._backdrop = null;
            this._card = null;
            this._row = null;
            this._buttons = [];
        }
        this._confirming = null;
    }

    destroy() {
        this.close();
    }
};
