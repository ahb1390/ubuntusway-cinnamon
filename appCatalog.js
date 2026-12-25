// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Pure Desktop Entry Catalog & Category Engine
 *
 * Zero St/Clutter dependencies (unit-testable directly with `cjs`).
 * Loads ALL visible Desktop Entries via `Gio.AppInfo.get_all()`:
 * - Respects `NoDisplay`, `Hidden`, `OnlyShowIn`, `NotShowIn` via `should_show()`
 * - Deduplicates by desktop ID (and identical display name + exec fallback)
 * - Maps real Freedesktop `Categories=` tags dynamically (never drops uncategorized apps)
 * - Supports Favorites (seeded from `org.cinnamon favorite-apps` + user pins)
 * - Tracks Recent apps launched from the drawer
 * - No artificial 10-item limit anywhere!
 */

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;

var CAT_ALL = 'All';
var CAT_FAVORITES = 'Favorites';
var CAT_RECENT = 'Recent';
var CAT_OTHER = 'Other';

// Mapping from real Freedesktop main/sub Categories -> clean human tab names
var CATEGORY_MAP = [
    { key: 'Accessories', tokens: ['Utility', 'TextEditor', 'Calculator', 'Archiving', 'Compression', 'FileManager', 'Clock', 'Accessibility'] },
    { key: 'Development', tokens: ['Development', 'IDE', 'RevisionControl', 'WebDevelopment', 'Programming', 'Building', 'Debugger', 'Translation'] },
    { key: 'Games', tokens: ['Game', 'ActionGame', 'AdventureGame', 'ArcadeGame', 'BoardGame', 'CardGame', 'LogicGame', 'RolePlaying', 'Simulation', 'StrategyGame'] },
    { key: 'Graphics', tokens: ['Graphics', '2DGraphics', '3DGraphics', 'Photography', 'RasterGraphics', 'VectorGraphics', 'Scanning', 'Viewer', 'OCR'] },
    { key: 'Internet', tokens: ['Network', 'WebBrowser', 'Email', 'InstantMessaging', 'Chat', 'IRCClient', 'FileTransfer', 'P2P', 'RemoteAccess', 'Telephony', 'News'] },
    { key: 'Multimedia', tokens: ['AudioVideo', 'Audio', 'Video', 'Music', 'Player', 'Recorder', 'AudioVideoEditing', 'Mixer', 'Tuner', 'DiscBurning', 'TV'] },
    { key: 'Office', tokens: ['Office', 'WordProcessor', 'Spreadsheet', 'Presentation', 'Calendar', 'ContactManagement', 'Dictionary', 'Finance', 'Publishing', 'ProjectManagement'] },
    { key: 'System', tokens: ['System', 'TerminalEmulator', 'Monitor', 'PackageManager', 'FileTools', 'Filesystem', 'Security', 'Emulator'] },
    { key: 'Settings', tokens: ['Settings', 'HardwareSettings', 'DesktopSettings', 'X-XFCE-SettingsDialog', 'X-XFCE-SystemSettings', 'X-GNOME-Settings-Panel', 'X-GNOME-SystemSettings'] }
];

var TOKEN_TO_CATEGORY = new Map();
for (const entry of CATEGORY_MAP) {
    for (const tok of entry.tokens) {
        TOKEN_TO_CATEGORY.set(tok.toLowerCase(), entry.key);
    }
}

/**
 * Pure categorizer from a raw Freedesktop Categories string (e.g. "Network;WebBrowser;GTK;").
 * Returns a deduplicated list of matching category labels (never empty; falls back to ['Other']).
 */
function mapDesktopCategories(rawCategories) {
    const out = [];
    const seen = new Set();
    const parts = (typeof rawCategories === 'string' ? rawCategories : '')
        .split(';')
        .map(s => s.trim())
        .filter(Boolean);

    for (const part of parts) {
        const mapped = TOKEN_TO_CATEGORY.get(part.toLowerCase());
        if (mapped && !seen.has(mapped)) {
            seen.add(mapped);
            out.push(mapped);
        }
    }

    if (out.length === 0) {
        out.push(CAT_OTHER);
    }
    return out;
}

/**
 * Pure deduplication & normalization over raw app descriptor records.
 * Keeps every distinct visible application (never applies any cap!).
 */
function normalizeAndDedupe(rawApps) {
    const seenIds = new Set();
    const seenNameExec = new Set();
    const out = [];

    for (let i = 0; i < rawApps.length; i++) {
        const a = rawApps[i];
        if (!a) continue;
        const id = (a.id || '').trim();
        const name = (a.name || '').trim();
        const exec = (a.exec || '').trim();
        if (!name || !exec) continue;

        if (id && seenIds.has(id.toLowerCase())) continue;
        const sig = `${name.toLowerCase()}||${exec.toLowerCase()}`;
        if (seenNameExec.has(sig)) continue;

        if (id) seenIds.add(id.toLowerCase());
        seenNameExec.add(sig);

        const categories = mapDesktopCategories(a.rawCategories || '');
        const keywords = Array.isArray(a.keywords) ? a.keywords.filter(Boolean) : [];
        const searchBlob = [
            name,
            a.genericName || '',
            a.description || '',
            exec,
            categories.join(' '),
            a.rawCategories || '',
            keywords.join(' ')
        ].join(' ').toLowerCase();

        out.push({
            id: id || sig,
            name,
            genericName: (a.genericName || '').trim(),
            description: (a.description || '').trim(),
            exec,
            icon: a.icon || null,
            categories,
            rawCategories: a.rawCategories || '',
            keywords,
            searchBlob,
            appInfo: a.appInfo || null
        });
    }

    out.sort((x, y) => x.name.localeCompare(y.name, undefined, { sensitivity: 'base' }));
    return out;
}

/**
 * Return ordered category tabs that actually contain >= 1 installed application.
 */
function buildCategoryTabs(apps, favoriteIds, recentIds) {
    const counts = new Map();
    for (const app of apps) {
        for (const cat of app.categories) {
            counts.set(cat, (counts.get(cat) || 0) + 1);
        }
    }

    const tabs = [{ key: CAT_ALL, label: 'All', count: apps.length }];

    const favCount = favoriteIds ? apps.filter(a => favoriteIds.has(a.id)).length : 0;
    if (favCount > 0) {
        tabs.push({ key: CAT_FAVORITES, label: 'Favorites', count: favCount });
    }

    const recCount = recentIds ? apps.filter(a => recentIds.includes(a.id)).length : 0;
    if (recCount > 0) {
        tabs.push({ key: CAT_RECENT, label: 'Recent', count: recCount });
    }

    const orderedKeys = CATEGORY_MAP.map(c => c.key).concat([CAT_OTHER]);
    for (const key of orderedKeys) {
        const c = counts.get(key) || 0;
        if (c > 0) {
            tabs.push({ key, label: key, count: c });
        }
    }
    return tabs;
}

/**
 * Score match for instant search (supports English & Persian text).
 */
function scoreApp(app, query) {
    const q = (query || '').trim().toLowerCase();
    if (!q) return 1;

    const nameL = app.name.toLowerCase();
    const execL = app.exec.toLowerCase();
    const genL = app.genericName.toLowerCase();

    if (nameL === q) return 2000;
    if (nameL.startsWith(q)) return 1500 - nameL.length;
    const nameIdx = nameL.indexOf(q);
    if (nameIdx > 0) return 1100 - nameIdx * 2 - nameL.length * 0.2;
    if (genL.startsWith(q)) return 900;
    if (execL.startsWith(q)) return 850;
    if (app.searchBlob.includes(q)) return 500;

    // Ordered subsequence fuzzy match against display name
    let qi = 0;
    let score = 0;
    let prev = -1;
    for (let i = 0; i < nameL.length && qi < q.length; i++) {
        if (nameL[i] === q[qi]) {
            score += (i === prev + 1) ? 18 : 6;
            prev = i;
            qi++;
        }
    }
    return qi === q.length ? score : 0;
}

/**
 * Filter & sort apps by active category tab and optional search query.
 * NEVER truncates results!
 */
function filterApps(apps, category, query, favoriteIds, recentIds) {
    const q = (query || '').trim();
    let pool;

    if (q) {
        // When searching, search across ALL apps (or inside explicit non-All category)
        pool = category === CAT_ALL || !category
            ? apps
            : (category === CAT_FAVORITES
                ? apps.filter(a => favoriteIds && favoriteIds.has(a.id))
                : category === CAT_RECENT
                    ? apps.filter(a => recentIds && recentIds.includes(a.id))
                    : apps.filter(a => a.categories.includes(category)));

        const scored = [];
        for (const app of pool) {
            const s = scoreApp(app, q);
            if (s > 0) scored.push({ app, score: s });
        }
        scored.sort((a, b) => b.score - a.score || a.app.name.localeCompare(b.app.name));
        return scored.map(x => x.app);
    }

    if (category === CAT_FAVORITES) {
        return apps.filter(a => favoriteIds && favoriteIds.has(a.id));
    }
    if (category === CAT_RECENT) {
        const order = new Map();
        (recentIds || []).forEach((id, idx) => order.set(id, idx));
        return apps
            .filter(a => order.has(a.id))
            .sort((a, b) => order.get(a.id) - order.get(b.id));
    }
    if (!category || category === CAT_ALL) {
        return apps.slice();
    }
    return apps.filter(a => a.categories.includes(category));
}

/**
 * Load all visible system applications via Gio.AppInfo.
 */
function loadSystemApps() {
    let raw = [];
    let allInfos = [];
    try {
        allInfos = Gio.AppInfo.get_all();
    } catch (e) {
        global.logError(`[ubuntusway-tiler@local] Gio.AppInfo.get_all failed: ${e.message}`);
        return [];
    }

    for (let i = 0; i < allInfos.length; i++) {
        const info = allInfos[i];
        try {
            if (!info || !info.should_show()) continue;
            const id = info.get_id() || '';
            const name = info.get_display_name() || info.get_name() || '';
            const exec = info.get_executable() || info.get_commandline() || '';
            if (!name || !exec) continue;

            const rawCategories = typeof info.get_categories === 'function'
                ? (info.get_categories() || '') : '';
            const genericName = typeof info.get_generic_name === 'function'
                ? (info.get_generic_name() || '') : '';
            const keywords = typeof info.get_keywords === 'function'
                ? (info.get_keywords() || []) : [];

            raw.push({
                id,
                name,
                genericName,
                description: info.get_description() || '',
                exec,
                icon: info.get_icon() || null,
                rawCategories,
                keywords,
                appInfo: info
            });
        } catch (_e) {
            // Skip malformed .desktop entry gracefully
        }
    }

    return normalizeAndDedupe(raw);
}

/**
 * Persistent Favorites & Recent Apps store.
 */
var AppStateStore = class AppStateStore {
    constructor(stateName = 'ubuntusway-tiler') {
        this._dir = GLib.build_filenamev([GLib.get_user_state_dir(), stateName]);
        this._favPath = GLib.build_filenamev([this._dir, 'favorites.json']);
        this._recPath = GLib.build_filenamev([this._dir, 'recent-apps.json']);
        this._favorites = null;
        this._recent = null;
    }

    _readJson(path, fallback) {
        try {
            if (!GLib.file_test(path, GLib.FileTest.EXISTS)) return fallback;
            const [ok, bytes] = GLib.file_get_contents(path);
            if (!ok) return fallback;
            return JSON.parse(imports.byteArray.toString(bytes));
        } catch (_e) {
            return fallback;
        }
    }

    _writeJson(path, data) {
        try {
            GLib.mkdir_with_parents(this._dir, 0o755);
            const tmp = `${path}.tmp`;
            GLib.file_set_contents(tmp, JSON.stringify(data, null, 2));
            Gio.File.new_for_path(tmp).move(
                Gio.File.new_for_path(path),
                Gio.FileCopyFlags.OVERWRITE,
                null,
                null
            );
        } catch (e) {
            global.logWarning(`[ubuntusway-tiler@local] State write failed (${path}): ${e.message}`);
        }
    }

    getFavorites() {
        if (this._favorites) return this._favorites;
        const stored = this._readJson(this._favPath, null);
        if (Array.isArray(stored)) {
            this._favorites = new Set(stored.filter(x => typeof x === 'string'));
            return this._favorites;
        }
        // Seed initial favorites from Cinnamon's existing favorite-apps (read-only!)
        let seeded = [];
        try {
            const source = Gio.SettingsSchemaSource.get_default();
            if (source && source.lookup('org.cinnamon', true)) {
                const gs = new Gio.Settings({ schema_id: 'org.cinnamon' });
                seeded = gs.get_strv('favorite-apps') || [];
            }
        } catch (_e) {
            seeded = [];
        }
        this._favorites = new Set(seeded);
        return this._favorites;
    }

    toggleFavorite(appId) {
        const favs = this.getFavorites();
        let added;
        if (favs.has(appId)) {
            favs.delete(appId);
            added = false;
        } else {
            favs.add(appId);
            added = true;
        }
        this._writeJson(this._favPath, Array.from(favs));
        return added;
    }

    getRecent() {
        if (this._recent) return this._recent;
        const stored = this._readJson(this._recPath, []);
        this._recent = Array.isArray(stored) ? stored.filter(x => typeof x === 'string') : [];
        return this._recent;
    }

    recordLaunch(appId) {
        if (!appId) return;
        const rec = this.getRecent().filter(id => id !== appId);
        rec.unshift(appId);
        this._recent = rec.slice(0, 32);
        this._writeJson(this._recPath, this._recent);
    }
};
