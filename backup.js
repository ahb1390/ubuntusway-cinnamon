// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Atomic Backup & Restore Manager
 *
 * Single source of truth for backing up and restoring:
 * - gsettings strv / bool / int / string keys (WM, keybindings, Muffin, panel)
 * - org.cinnamon.desktop.input-sources xkb-options
 * - Cinnamon spice JSON settings (grouped-window-list, notifications, network, calendar)
 *
 * Preserves the original snapshot across `Super+Shift+C` reloads so disabling
 * or uninstalling always restores the user's exact pre-install desktop state.
 */

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;

function emptyBackup() {
    return {
        keys: {},
        bools: {},
        ints: {},
        strings: {},
        strvs: {},
        xkbOptions: null,
        spices: {}
    };
}

var BackupManager = class BackupManager {
    constructor(stateName = 'ubuntusway-tiler') {
        this._backupPath = GLib.build_filenamev([
            GLib.get_user_state_dir(),
            stateName,
            'backup.json'
        ]);
        this._cache = null;
    }

    getPath() {
        return this._backupPath;
    }

    _getSettings(schemaId) {
        const source = Gio.SettingsSchemaSource.get_default();
        if (!source || !source.lookup(schemaId, true)) return null;
        return new Gio.Settings({ schema_id: schemaId });
    }

    load() {
        if (this._cache) return this._cache;
        try {
            if (!GLib.file_test(this._backupPath, GLib.FileTest.EXISTS)) {
                this._cache = emptyBackup();
                return this._cache;
            }
            const [ok, bytes] = GLib.file_get_contents(this._backupPath);
            if (!ok) {
                this._cache = emptyBackup();
                return this._cache;
            }
            const parsed = JSON.parse(imports.byteArray.toString(bytes));
            this._cache = {
                keys: parsed.keys || {},
                bools: parsed.bools || {},
                ints: parsed.ints || {},
                strings: parsed.strings || {},
                strvs: parsed.strvs || {},
                xkbOptions: parsed.xkbOptions !== undefined ? parsed.xkbOptions : null,
                spices: parsed.spices || {}
            };
        } catch (e) {
            global.logWarning(`[ubuntusway-tiler@local] Backup load warning: ${e.message}`);
            this._cache = emptyBackup();
        }
        return this._cache;
    }

    saveAtomic() {
        if (!this._cache) return;
        try {
            const dir = GLib.path_get_dirname(this._backupPath);
            GLib.mkdir_with_parents(dir, 0o755);
            const tmp = `${this._backupPath}.tmp`;
            GLib.file_set_contents(tmp, JSON.stringify(this._cache, null, 2));
            Gio.File.new_for_path(tmp).move(
                Gio.File.new_for_path(this._backupPath),
                Gio.FileCopyFlags.OVERWRITE,
                null,
                null
            );
        } catch (e) {
            global.logWarning(`[ubuntusway-tiler@local] Atomic backup save failed: ${e.message}`);
        }
    }

    setBool(schema, key, value) {
        const gs = this._getSettings(schema);
        if (!gs) return false;
        const b = this.load();
        const id = `${schema}::${key}`;
        const cur = gs.get_boolean(key);
        let dirty = false;
        if (!(id in b.bools)) {
            b.bools[id] = cur;
            dirty = true;
        }
        if (cur !== value) gs.set_boolean(key, value);
        if (dirty) this.saveAtomic();
        return true;
    }

    setInt(schema, key, value) {
        const gs = this._getSettings(schema);
        if (!gs) return false;
        const b = this.load();
        const id = `${schema}::${key}`;
        const cur = gs.get_int(key);
        let dirty = false;
        if (!(id in b.ints)) {
            b.ints[id] = cur;
            dirty = true;
        }
        if (cur !== value) gs.set_int(key, value);
        if (dirty) this.saveAtomic();
        return true;
    }

    setString(schema, key, value) {
        const gs = this._getSettings(schema);
        if (!gs) return false;
        const b = this.load();
        const id = `${schema}::${key}`;
        const cur = gs.get_string(key);
        let dirty = false;
        if (!(id in b.strings)) {
            b.strings[id] = cur;
            dirty = true;
        }
        if (cur !== value) gs.set_string(key, value);
        if (dirty) this.saveAtomic();
        return true;
    }

    setStrv(schema, key, valueArray) {
        const gs = this._getSettings(schema);
        if (!gs) return false;
        const b = this.load();
        const id = `${schema}::${key}`;
        const cur = gs.get_strv(key);
        let dirty = false;
        if (!(id in b.strvs)) {
            b.strvs[id] = cur.slice();
            dirty = true;
        }
        if (JSON.stringify(cur) !== JSON.stringify(valueArray)) {
            gs.set_strv(key, valueArray);
        }
        if (dirty) this.saveAtomic();
        return true;
    }

    setKeybindingStrv(schema, key, filteredArray) {
        const gs = this._getSettings(schema);
        if (!gs) return false;
        const b = this.load();
        const id = `${schema}::${key}`;
        const cur = gs.get_strv(key);
        if (filteredArray.length === cur.length) return false;
        if (!(id in b.keys)) {
            b.keys[id] = cur.slice();
            this.saveAtomic();
        }
        gs.set_strv(key, filteredArray);
        return true;
    }

    appendXkbOption(option) {
        const inp = this._getSettings('org.cinnamon.desktop.input-sources');
        if (!inp) return false;
        const b = this.load();
        const cur = inp.get_strv('xkb-options');
        let dirty = false;
        if (b.xkbOptions === null) {
            b.xkbOptions = cur.slice();
            dirty = true;
        }
        if (!cur.includes(option)) {
            const next = cur.slice();
            next.push(option);
            inp.set_strv('xkb-options', next);
        }
        if (dirty) this.saveAtomic();
        return true;
    }

    patchSpiceJson(filePath, key, newVal, shouldPatchFn) {
        try {
            if (!GLib.file_test(filePath, GLib.FileTest.EXISTS)) return false;
            const [ok, bytes] = GLib.file_get_contents(filePath);
            if (!ok) return false;
            const raw = imports.byteArray.toString(bytes).trim();
            if (!raw) return false;
            const data = JSON.parse(raw);
            if (!data || !data[key] || !('value' in data[key])) return false;
            const curVal = data[key].value;
            if (typeof shouldPatchFn === 'function' && !shouldPatchFn(curVal)) return false;

            const b = this.load();
            const id = `${filePath}::${key}`;
            let dirty = false;
            if (!(id in b.spices)) {
                b.spices[id] = curVal;
                dirty = true;
            }
            if (JSON.stringify(curVal) !== JSON.stringify(newVal)) {
                data[key].value = newVal;
                const tmp = `${filePath}.tmp`;
                GLib.file_set_contents(tmp, JSON.stringify(data, null, 4));
                Gio.File.new_for_path(tmp).move(
                    Gio.File.new_for_path(filePath),
                    Gio.FileCopyFlags.OVERWRITE,
                    null,
                    null
                );
            }
            if (dirty) this.saveAtomic();
            return true;
        } catch (e) {
            global.logWarning(`[ubuntusway-tiler@local] Spice patch warning (${filePath}::${key}): ${e.message}`);
            return false;
        }
    }

    restoreAll() {
        const b = this.load();
        let hadAny = false;

        for (const id of Object.keys(b.keys)) {
            const [schema, key] = id.split('::');
            const gs = this._getSettings(schema);
            if (gs) gs.set_strv(key, b.keys[id]);
            hadAny = true;
        }
        for (const id of Object.keys(b.strvs)) {
            const [schema, key] = id.split('::');
            const gs = this._getSettings(schema);
            if (gs) gs.set_strv(key, b.strvs[id]);
            hadAny = true;
        }
        for (const id of Object.keys(b.bools)) {
            const [schema, key] = id.split('::');
            const gs = this._getSettings(schema);
            if (gs) gs.set_boolean(key, !!b.bools[id]);
            hadAny = true;
        }
        for (const id of Object.keys(b.ints)) {
            const [schema, key] = id.split('::');
            const gs = this._getSettings(schema);
            if (gs) gs.set_int(key, b.ints[id]);
            hadAny = true;
        }
        for (const id of Object.keys(b.strings)) {
            const [schema, key] = id.split('::');
            const gs = this._getSettings(schema);
            if (gs) gs.set_string(key, b.strings[id]);
            hadAny = true;
        }
        if (b.xkbOptions !== null) {
            const inp = this._getSettings('org.cinnamon.desktop.input-sources');
            if (inp) inp.set_strv('xkb-options', b.xkbOptions);
            hadAny = true;
        }
        for (const id of Object.keys(b.spices)) {
            const sep = id.lastIndexOf('::');
            if (sep === -1) continue;
            const filePath = id.slice(0, sep);
            const key = id.slice(sep + 2);
            try {
                if (!GLib.file_test(filePath, GLib.FileTest.EXISTS)) continue;
                const [ok, bytes] = GLib.file_get_contents(filePath);
                if (!ok) continue;
                const data = JSON.parse(imports.byteArray.toString(bytes));
                if (data && data[key] && ('value' in data[key])) {
                    data[key].value = b.spices[id];
                    const tmp = `${filePath}.tmp`;
                    GLib.file_set_contents(tmp, JSON.stringify(data, null, 4));
                    Gio.File.new_for_path(tmp).move(
                        Gio.File.new_for_path(filePath),
                        Gio.FileCopyFlags.OVERWRITE,
                        null,
                        null
                    );
                }
            } catch (e) {
                global.logWarning(`[ubuntusway-tiler@local] Spice restore warning (${id}): ${e.message}`);
            }
            hadAny = true;
        }

        if (hadAny || GLib.file_test(this._backupPath, GLib.FileTest.EXISTS)) {
            try {
                if (GLib.file_test(this._backupPath, GLib.FileTest.EXISTS)) {
                    Gio.File.new_for_path(this._backupPath).delete(null);
                }
            } catch (_e) {
                // Ignore
            }
        }
        this._cache = emptyBackup();
    }
};
