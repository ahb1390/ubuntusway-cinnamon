// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Full nwg-drawer-style Application Launcher
 *
 * Key event design:
 * - Intercepts keys via `onCapturedEvent` on `global.stage` (capture phase),
 *   so Enter / KP_Enter / Escape / Arrows / PageUp / PageDown / Ctrl+Tab / Ctrl+F
 *   NEVER get swallowed by `St.Entry.clutter_text`!
 * - Also connects `clutter_text`'s `activate` signal as a fallback with a
 *   re-entrancy guard (`_launching`) so Enter always launches exactly once.
 * - Smart Left/Right: navigates the 2D grid when search is empty or grid nav is
 *   active; lets user move text caret inside a non-empty search query until Down/Up.
 * - Displays ALL visible installed apps with ZERO artificial cap, real Freedesktop
 *   categories, pinned Favorites strip, Recent apps, safe icon fallback, smooth
 *   vertical/horizontal scrolling, and visible error banner on launch failure.
 */

const Clutter = imports.gi.Clutter;
const GLib = imports.gi.GLib;
const Gtk = imports.gi.Gtk;
const St = imports.gi.St;
const Main = imports.ui.main;
const Extension = imports.ui.extension;

const Me = Extension.getCurrentExtension();
const AppCatalog = Me.imports.appCatalog;

const KEYCODE_ESCAPE = 9;
const KEYCODE_RETURN = 36;
const KEYCODE_KP_ENTER = 104;
const KEYCODE_TAB = 23;
const KEYCODE_LEFT = 113;
const KEYCODE_UP = 111;
const KEYCODE_RIGHT = 114;
const KEYCODE_DOWN = 116;
const KEYCODE_PGUP = 112;
const KEYCODE_PGDN = 117;
const KEYCODE_HOME = 110;
const KEYCODE_END = 115;
const KEYCODE_F = 41;

function _createSafeIcon(gicon, size) {
    try {
        if (gicon) {
            const theme = Gtk.IconTheme.get_default();
            if (!theme || theme.lookup_by_gicon(gicon, size, 0) !== null) {
                return new St.Icon({
                    gicon,
                    icon_size: size,
                    icon_type: St.IconType.FULLCOLOR
                });
            }
        }
    } catch (_e) {
        // Fall through to executable fallback
    }
    return new St.Icon({
        icon_name: 'application-x-executable',
        icon_size: size,
        icon_type: St.IconType.FULLCOLOR
    });
}

var AppLauncher = class AppLauncher {
    constructor(modalManager, getConfigFn, osd) {
        this._modal = modalManager;
        this._getConfig = getConfigFn;
        this._osd = osd;
        this._store = new AppCatalog.AppStateStore('ubuntusway-tiler');

        this._apps = [];
        this._tabs = [];
        this._activeCategory = AppCatalog.CAT_ALL;
        this._filtered = [];
        this._selectedIndex = 0;
        this._cols = 6;
        this._iconSize = 48;
        this._tileWidth = 140;
        this._gridNavActive = true;
        this._launching = false;
        this._deferredOpenId = 0;

        this._backdrop = null;
        this._panel = null;
        this._entry = null;
        this._countLabel = null;
        this._errorBanner = null;
        this._catScroll = null;
        this._catBar = null;
        this._catButtons = [];
        this._pinnedBox = null;
        this._scrollView = null;
        this._gridBox = null;
        this._tileButtons = [];
        this._rowActors = [];
    }

    getLastCatalogCount() {
        if (this._apps.length === 0) this._apps = AppCatalog.loadSystemApps();
        return this._apps.length;
    }

    open() {
        if (this._backdrop) {
            this.close();
            return;
        }
        const cfg = this._getConfig();
        if (cfg.launcherMode === 'cinnamon-menu' && !cfg.enableTopPanel && this._tryToggleCinnamonMenu()) {
            return;
        }
        // Defer one idle tick so panel button clicks release pointer grab before pushModal
        if (this._deferredOpenId > 0) GLib.source_remove(this._deferredOpenId);
        this._deferredOpenId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._deferredOpenId = 0;
            this._openDrawer();
            return GLib.SOURCE_REMOVE;
        });
    }

    _tryToggleCinnamonMenu() {
        try {
            const AppletManager = imports.ui.appletManager;
            const defs = AppletManager.definitions || {};
            for (const k of Object.keys(defs)) {
                const def = defs[k];
                if (def && def.uuid === 'menu@cinnamon.org') {
                    const inst = AppletManager.getAppletInstanceById
                        ? AppletManager.getAppletInstanceById(def.applet_id)
                        : null;
                    if (inst && inst.menu && typeof inst.menu.toggle_with_options === 'function') {
                        inst.menu.toggle_with_options(false);
                        return true;
                    }
                }
            }
        } catch (_e) {
            // Fall through to native drawer
        }
        return false;
    }

    _openDrawer() {
        if (this._backdrop) return;
        this._apps = AppCatalog.loadSystemApps();
        this._activeCategory = AppCatalog.CAT_ALL;
        this._selectedIndex = 0;
        this._gridNavActive = true;
        this._launching = false;

        this._buildUI();
        this._rebuildTabs();
        this._rebuildPinnedStrip();
        this._refreshGrid('');

        const ok = this._modal.enterModal('launcher', this._backdrop, {
            watchdogMs: 120000,
            onCapturedEvent: event => this._onCapturedEvent(event),
            onExit: () => this._teardown()
        });
        if (!ok) {
            this._teardown();
            return;
        }

        if (this._entry && this._entry.clutter_text) {
            this._entry.clutter_text.grab_key_focus();
        }
    }

    close() {
        if (this._deferredOpenId > 0) {
            GLib.source_remove(this._deferredOpenId);
            this._deferredOpenId = 0;
        }
        if (this._modal.getOwner() === 'launcher') {
            this._modal.forceExit();
        } else {
            this._teardown();
        }
    }

    _buildUI() {
        const cfg = this._getConfig();
        const monIdx = global.display.get_current_monitor();
        const mon = Main.layoutManager.monitors[monIdx] || { x: 0, y: 0, width: global.stage.width, height: global.stage.height };

        const panelW = Math.round(Math.min(Math.max(780, mon.width * 0.82), 1260));
        const panelH = Math.round(Math.min(Math.max(480, mon.height * 0.82), 840));
        this._cols = Math.max(4, Math.min(10, Math.round(cfg.drawerColumns || 6)));
        this._iconSize = Math.max(24, Math.min(72, Math.round(cfg.drawerIconSize || 48)));
        this._tileWidth = Math.max(106, Math.floor((panelW - 76 - (this._cols - 1) * 10) / this._cols));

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

        this._panel = new St.BoxLayout({
            style_class: 'ubuntusway-drawer',
            vertical: true,
            reactive: true,
            width: panelW,
            height: panelH
        });

        // Search bar + live app count badge
        const topBar = new St.BoxLayout({ style_class: 'ubuntusway-drawer-topbar', vertical: false });
        this._entry = new St.Entry({
            style_class: 'ubuntusway-drawer-entry',
            hint_text: 'Search all applications (English / فارسی)...',
            can_focus: true,
            track_hover: true,
            x_expand: true
        });
        this._entry.clutter_text.connect('text-changed', () => {
            this._selectedIndex = 0;
            const q = (this._entry.get_text() || '').trim();
            this._gridNavActive = (q.length === 0);
            this._clearError();
            this._rebuildPinnedStrip();
            this._refreshGrid(q);
        });
        // Belt-and-suspenders: if clutter_text itself triggers activate, launch selected app
        this._entry.clutter_text.connect('activate', () => {
            this._launchSelected();
        });

        this._countLabel = new St.Label({
            style_class: 'ubuntusway-drawer-count',
            y_align: Clutter.ActorAlign.CENTER,
            text: `${this._apps.length} apps`
        });

        topBar.add_child(this._entry);
        topBar.add_child(this._countLabel);

        this._errorBanner = new St.Label({
            style_class: 'ubuntusway-drawer-error',
            visible: false,
            text: ''
        });

        // Horizontal category strip
        this._catBar = new St.BoxLayout({
            style_class: 'ubuntusway-cat-bar',
            vertical: false
        });
        this._catScroll = new St.ScrollView({
            hscrollbar_policy: St.PolicyType.AUTOMATIC,
            vscrollbar_policy: St.PolicyType.NEVER,
            enable_mouse_scrolling: true
        });
        this._catScroll.add_actor(this._catBar);

        // Pinned Favorites strip (shown in All view when no search query)
        this._pinnedBox = new St.BoxLayout({
            style_class: 'ubuntusway-pinned-box',
            vertical: true,
            visible: false
        });

        // Main scrollable 2D grid displaying ALL matching applications
        this._scrollView = new St.ScrollView({
            style_class: 'ubuntusway-drawer-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            enable_mouse_scrolling: true,
            y_expand: true,
            x_expand: true
        });
        this._gridBox = new St.BoxLayout({
            style_class: 'ubuntusway-app-grid',
            vertical: true,
            x_expand: true
        });
        this._scrollView.add_actor(this._gridBox);

        const hint = new St.Label({
            style_class: 'ubuntusway-drawer-hint',
            text: 'Arrows: navigate  ·  Enter: launch  ·  Ctrl+Tab: category  ·  Right-click / Ctrl+F: pin favorite  ·  Esc: clear / close'
        });

        this._panel.add_child(topBar);
        this._panel.add_child(this._errorBanner);
        this._panel.add_child(this._catScroll);
        this._panel.add_child(this._pinnedBox);
        this._panel.add_child(this._scrollView);
        this._panel.add_child(hint);

        this._backdrop.set_child(this._panel);
        Main.uiGroup.add_child(this._backdrop);
    }

    _rebuildTabs() {
        if (!this._catBar) return;
        this._catBar.destroy_all_children();
        this._catButtons = [];

        this._tabs = AppCatalog.buildCategoryTabs(
            this._apps,
            this._store.getFavorites(),
            this._store.getRecent()
        );
        if (!this._tabs.some(t => t.key === this._activeCategory)) {
            this._activeCategory = AppCatalog.CAT_ALL;
        }

        for (const tab of this._tabs) {
            const btn = new St.Button({
                style_class: tab.key === this._activeCategory
                    ? 'ubuntusway-cat-btn ubuntusway-cat-btn-active'
                    : 'ubuntusway-cat-btn',
                label: `${tab.label} (${tab.count})`,
                reactive: true,
                can_focus: false,
                track_hover: true
            });
            const key = tab.key;
            btn.connect('clicked', () => {
                this._activeCategory = key;
                this._selectedIndex = 0;
                this._gridNavActive = true;
                this._rebuildTabs();
                this._rebuildPinnedStrip();
                this._refreshGrid(this._entry ? (this._entry.get_text() || '') : '');
                if (this._entry && this._entry.clutter_text) {
                    this._entry.clutter_text.grab_key_focus();
                }
            });
            this._catBar.add_child(btn);
            this._catButtons.push({ key, btn });
        }

        this._ensureActiveTabVisible();
    }

    _ensureActiveTabVisible() {
        if (!this._catScroll) return;
        const idx = this._catButtons.findIndex(x => x.key === this._activeCategory);
        if (idx < 0) return;
        const hbar = this._catScroll.get_hscroll_bar();
        const adj = hbar ? hbar.get_adjustment() : null;
        if (!adj || !adj.page_size || adj.page_size <= 0) return;
        const estX = idx * 105;
        if (estX < adj.value) adj.value = Math.max(0, estX);
        else if (estX + 110 > adj.value + adj.page_size) adj.value = Math.max(0, estX + 110 - adj.page_size);
    }

    _rebuildPinnedStrip() {
        if (!this._pinnedBox) return;
        this._pinnedBox.destroy_all_children();

        const cfg = this._getConfig();
        const query = this._entry ? (this._entry.get_text() || '').trim() : '';
        if (!cfg.drawerShowFavoritesStrip || query || this._activeCategory !== AppCatalog.CAT_ALL) {
            this._pinnedBox.hide();
            return;
        }

        const favIds = this._store.getFavorites();
        const favApps = this._apps.filter(a => favIds.has(a.id));
        if (favApps.length === 0) {
            this._pinnedBox.hide();
            return;
        }

        this._pinnedBox.add_child(new St.Label({
            style_class: 'ubuntusway-section-label',
            text: `PINNED FAVORITES (${favApps.length})`
        }));

        const strip = new St.BoxLayout({ style_class: 'ubuntusway-app-row', vertical: false });
        const limit = Math.min(favApps.length, this._cols);
        for (let i = 0; i < limit; i++) {
            strip.add_child(this._createTileButton(favApps[i], false, true, true));
        }
        this._pinnedBox.add_child(strip);
        this._pinnedBox.show();
    }

    _createTileButton(app, isSelected, isFav, compact) {
        const iconSize = compact ? Math.min(36, this._iconSize) : this._iconSize;
        const btn = new St.Button({
            style_class: isSelected
                ? 'ubuntusway-app-tile ubuntusway-app-tile-selected'
                : 'ubuntusway-app-tile',
            reactive: true,
            can_focus: false,
            track_hover: true,
            width: this._tileWidth
        });

        const box = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            x_align: Clutter.ActorAlign.CENTER
        });

        const iconActor = _createSafeIcon(app.icon, iconSize);
        iconActor.x_align = Clutter.ActorAlign.CENTER;
        box.add_child(iconActor);

        const maxLen = compact ? 18 : 28;
        const labelText = (isFav && !compact ? '★ ' : '') +
            (app.name.length > maxLen ? app.name.slice(0, maxLen - 1) + '…' : app.name);
        const lbl = new St.Label({
            style_class: 'ubuntusway-app-tile-label',
            text: labelText,
            x_align: Clutter.ActorAlign.CENTER
        });
        lbl.clutter_text.set_line_wrap(!compact);
        box.add_child(lbl);

        btn.set_child(box);

        btn.connect('button-press-event', (_a, event) => {
            const b = event.get_button();
            if (b === 1) {
                this._launchApp(app);
                return Clutter.EVENT_STOP;
            }
            if (b === 3) {
                this._toggleFavorite(app);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        return btn;
    }

    _refreshGrid(query) {
        if (!this._gridBox) return;
        this._gridBox.destroy_all_children();
        this._tileButtons = [];
        this._rowActors = [];

        const favs = this._store.getFavorites();
        const recents = this._store.getRecent();
        this._filtered = AppCatalog.filterApps(this._apps, this._activeCategory, query, favs, recents);

        if (this._countLabel) {
            const q = (query || '').trim();
            if (q || this._activeCategory !== AppCatalog.CAT_ALL) {
                this._countLabel.set_text(`${this._filtered.length} of ${this._apps.length} apps`);
            } else {
                this._countLabel.set_text(`${this._apps.length} apps`);
            }
        }

        if (this._selectedIndex >= this._filtered.length) {
            this._selectedIndex = Math.max(0, this._filtered.length - 1);
        }

        if (this._filtered.length === 0) {
            this._gridBox.add_child(new St.Label({
                style_class: 'ubuntusway-launcher-subtitle',
                text: 'No matching applications found.'
            }));
            return;
        }

        let row = null;
        for (let i = 0; i < this._filtered.length; i++) {
            if (i % this._cols === 0) {
                row = new St.BoxLayout({ style_class: 'ubuntusway-app-row', vertical: false });
                this._gridBox.add_child(row);
                this._rowActors.push(row);
            }
            const app = this._filtered[i];
            const tile = this._createTileButton(app, i === this._selectedIndex, favs.has(app.id), false);
            row.add_child(tile);
            this._tileButtons.push(tile);
        }

        // Reset scroll to top when filtering/switching tabs
        const vbar = this._scrollView ? this._scrollView.get_vscroll_bar() : null;
        const adj = vbar ? vbar.get_adjustment() : null;
        if (adj && this._selectedIndex === 0) {
            adj.value = 0;
        } else {
            this._ensureSelectedVisible();
        }
    }

    _updateSelection(prevIdx) {
        if (prevIdx >= 0 && prevIdx < this._tileButtons.length) {
            this._tileButtons[prevIdx].set_style_class_name('ubuntusway-app-tile');
        }
        if (this._selectedIndex >= 0 && this._selectedIndex < this._tileButtons.length) {
            this._tileButtons[this._selectedIndex].set_style_class_name(
                'ubuntusway-app-tile ubuntusway-app-tile-selected'
            );
            this._ensureSelectedVisible();
        }
    }

    _ensureSelectedVisible() {
        if (!this._scrollView || this._rowActors.length === 0) return;
        const rowIdx = Math.floor(this._selectedIndex / this._cols);
        const vbar = this._scrollView.get_vscroll_bar();
        const adj = vbar ? vbar.get_adjustment() : null;
        if (!adj || !adj.page_size || adj.page_size <= 0) return;

        const rowCount = this._rowActors.length;
        const avgRowH = rowCount > 0 && adj.upper > 0
            ? (adj.upper / rowCount)
            : (this._iconSize + 52);
        const top = rowIdx * avgRowH;
        const bottom = top + avgRowH;
        const cur = adj.value;
        const page = adj.page_size;

        if (top < cur) {
            adj.value = Math.max(0, top);
        } else if (bottom > cur + page) {
            adj.value = Math.min(Math.max(0, adj.upper - page), bottom - page);
        }
    }

    _toggleFavorite(app) {
        if (!app) return;
        const added = this._store.toggleFavorite(app.id);
        this._rebuildTabs();
        this._rebuildPinnedStrip();
        this._refreshGrid(this._entry ? (this._entry.get_text() || '') : '');
        if (this._osd) {
            this._osd.show(added ? `Pinned: ${app.name}` : `Unpinned: ${app.name}`, -1, 750);
        }
    }

    _showError(message) {
        if (this._errorBanner) {
            this._errorBanner.set_text(message);
            this._errorBanner.show();
        }
        if (this._osd) {
            this._osd.show(message, -1, 2200);
        }
    }

    _clearError() {
        if (this._errorBanner && this._errorBanner.visible) {
            this._errorBanner.hide();
        }
    }

    _launchSelected() {
        if (this._filtered.length === 0) return false;
        const idx = Math.max(0, Math.min(this._filtered.length - 1, this._selectedIndex));
        return this._launchApp(this._filtered[idx]);
    }

    _launchApp(app) {
        if (this._launching) return false;
        if (!app || !app.appInfo) {
            this._showError(`Cannot launch invalid entry: ${app ? app.name : 'unknown'}`);
            return false;
        }
        this._launching = true;
        try {
            const ctx = global.create_app_launch_context();
            const ok = app.appInfo.launch([], ctx);
            if (!ok) {
                this._launching = false;
                this._showError(`Failed to launch "${app.name}".`);
                return false;
            }
            this._store.recordLaunch(app.id);
            this.close();
            return true;
        } catch (e) {
            this._launching = false;
            global.logError(`[ubuntusway-tiler@local] Launch failed (${app.name}): ${e.message}`);
            this._showError(`Failed to launch "${app.name}": ${e.message}`);
            return false;
        }
    }

    _cycleCategory(delta) {
        if (this._tabs.length <= 1) return;
        const cur = this._tabs.findIndex(t => t.key === this._activeCategory);
        const next = (cur + delta + this._tabs.length) % this._tabs.length;
        this._activeCategory = this._tabs[next].key;
        this._selectedIndex = 0;
        this._gridNavActive = true;
        this._rebuildTabs();
        this._rebuildPinnedStrip();
        this._refreshGrid(this._entry ? (this._entry.get_text() || '') : '');
    }

    _onCapturedEvent(event) {
        const et = event.type();
        if (et !== Clutter.EventType.KEY_PRESS) {
            return Clutter.EVENT_PROPAGATE;
        }

        const code = event.get_key_code();
        const sym = event.get_key_symbol();
        const state = event.get_state();
        const ctrl = (state & Clutter.ModifierType.CONTROL_MASK) !== 0;
        const shift = (state & Clutter.ModifierType.SHIFT_MASK) !== 0;
        const n = this._filtered.length;
        const query = this._entry ? (this._entry.get_text() || '') : '';

        // Escape: clear search text first if non-empty, otherwise close launcher
        if (code === KEYCODE_ESCAPE || sym === Clutter.KEY_Escape) {
            if (query.length > 0) {
                this._entry.set_text('');
                this._gridNavActive = true;
                return Clutter.EVENT_STOP;
            }
            this.close();
            return Clutter.EVENT_STOP;
        }

        // Ctrl+Tab / Ctrl+Shift+Tab: switch category tab
        if (ctrl && (code === KEYCODE_TAB || sym === Clutter.KEY_Tab || sym === Clutter.KEY_ISO_Left_Tab)) {
            this._cycleCategory(shift ? -1 : 1);
            return Clutter.EVENT_STOP;
        }

        // Ctrl+F: pin/unpin currently selected app
        if (ctrl && (code === KEYCODE_F || sym === Clutter.KEY_f)) {
            if (n > 0) this._toggleFavorite(this._filtered[this._selectedIndex]);
            return Clutter.EVENT_STOP;
        }

        // Enter / KP_Enter: ALWAYS launch the currently selected app!
        if (code === KEYCODE_RETURN || code === KEYCODE_KP_ENTER ||
            sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter) {
            this._launchSelected();
            return Clutter.EVENT_STOP;
        }

        // 2D Grid navigation
        if (n > 0) {
            const prev = this._selectedIndex;

            if (code === KEYCODE_DOWN || sym === Clutter.KEY_Down) {
                this._gridNavActive = true;
                this._selectedIndex = Math.min(n - 1, this._selectedIndex + this._cols);
                this._updateSelection(prev);
                return Clutter.EVENT_STOP;
            }
            if (code === KEYCODE_UP || sym === Clutter.KEY_Up) {
                this._gridNavActive = true;
                this._selectedIndex = Math.max(0, this._selectedIndex - this._cols);
                this._updateSelection(prev);
                return Clutter.EVENT_STOP;
            }
            if (code === KEYCODE_PGDN || sym === Clutter.KEY_Page_Down) {
                this._gridNavActive = true;
                this._selectedIndex = Math.min(n - 1, this._selectedIndex + this._cols * 3);
                this._updateSelection(prev);
                return Clutter.EVENT_STOP;
            }
            if (code === KEYCODE_PGUP || sym === Clutter.KEY_Page_Up) {
                this._gridNavActive = true;
                this._selectedIndex = Math.max(0, this._selectedIndex - this._cols * 3);
                this._updateSelection(prev);
                return Clutter.EVENT_STOP;
            }

            // Left / Right navigate grid whenever search is empty or grid nav is active
            if (this._gridNavActive || query.length === 0) {
                if (code === KEYCODE_RIGHT || sym === Clutter.KEY_Right) {
                    this._selectedIndex = Math.min(n - 1, this._selectedIndex + 1);
                    this._updateSelection(prev);
                    return Clutter.EVENT_STOP;
                }
                if (code === KEYCODE_LEFT || sym === Clutter.KEY_Left) {
                    this._selectedIndex = Math.max(0, this._selectedIndex - 1);
                    this._updateSelection(prev);
                    return Clutter.EVENT_STOP;
                }
            }

            if (ctrl && (code === KEYCODE_HOME || sym === Clutter.KEY_Home)) {
                this._gridNavActive = true;
                this._selectedIndex = 0;
                this._updateSelection(prev);
                return Clutter.EVENT_STOP;
            }
            if (ctrl && (code === KEYCODE_END || sym === Clutter.KEY_End)) {
                this._gridNavActive = true;
                this._selectedIndex = n - 1;
                this._updateSelection(prev);
                return Clutter.EVENT_STOP;
            }

            // Tab (without Ctrl) moves forward through grid items (Shift+Tab backward)
            if (!ctrl && (code === KEYCODE_TAB || sym === Clutter.KEY_Tab || sym === Clutter.KEY_ISO_Left_Tab)) {
                this._gridNavActive = true;
                this._selectedIndex = shift
                    ? (this._selectedIndex - 1 + n) % n
                    : (this._selectedIndex + 1) % n;
                this._updateSelection(prev);
                return Clutter.EVENT_STOP;
            }
        }

        // Route typing straight into the search entry (supports English & Persian!)
        if (this._entry && this._entry.clutter_text && !ctrl) {
            this._entry.clutter_text.grab_key_focus();
        }
        return Clutter.EVENT_PROPAGATE;
    }

    _teardown() {
        this._launching = false;
        if (this._backdrop) {
            const parent = this._backdrop.get_parent();
            if (parent) parent.remove_child(this._backdrop);
            this._backdrop.destroy();
            this._backdrop = null;
            this._panel = null;
            this._entry = null;
            this._countLabel = null;
            this._errorBanner = null;
            this._catScroll = null;
            this._catBar = null;
            this._catButtons = [];
            this._pinnedBox = null;
            this._scrollView = null;
            this._gridBox = null;
            this._tileButtons = [];
            this._rowActors = [];
        }
        this._filtered = [];
    }

    destroy() {
        this.close();
    }
};
