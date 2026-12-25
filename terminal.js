// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Generic Terminal Launcher (Linux Mint 27 Cinnamon)
 *
 * Resolves the terminal command in order:
 * 1. Explicit user setting (`terminal-cmd`)
 * 2. Cinnamon system default (`org.cinnamon.desktop.default-applications.terminal exec`)
 * 3. `x-terminal-emulator`
 * 4. First available standard terminal (`velocitty`, `gnome-terminal`, `xfce4-terminal`, `xterm`)
 */

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;

function resolveTerminalCmd(configuredCmd) {
    const explicit = (configuredCmd || '').trim();
    if (explicit && GLib.find_program_in_path(explicit)) {
        return explicit;
    }

    try {
        const source = Gio.SettingsSchemaSource.get_default();
        if (source && source.lookup('org.cinnamon.desktop.default-applications.terminal', true)) {
            const gs = new Gio.Settings({ schema_id: 'org.cinnamon.desktop.default-applications.terminal' });
            const sysTerm = (gs.get_string('exec') || '').trim();
            if (sysTerm && GLib.find_program_in_path(sysTerm)) {
                return sysTerm;
            }
        }
    } catch (_e) {
        // Fall through
    }

    for (const cand of ['x-terminal-emulator', 'velocitty', 'gnome-terminal', 'xfce4-terminal', 'mate-terminal', 'xterm']) {
        if (GLib.find_program_in_path(cand)) {
            return cand;
        }
    }
    return 'xterm';
}

function _readText(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        if (!ok || !bytes) return null;
        return imports.byteArray.toString(bytes).trim();
    } catch (_e) {
        return null;
    }
}

function _getChildPids(pid) {
    const out = [];
    const taskDir = `/proc/${pid}/task`;
    let dir;
    try {
        dir = GLib.Dir.open(taskDir, 0);
    } catch (_e) {
        return out;
    }
    try {
        let tid;
        while ((tid = dir.read_name()) !== null) {
            const text = _readText(`${taskDir}/${tid}/children`);
            if (!text) continue;
            for (const part of text.split(/\s+/)) {
                const n = parseInt(part, 10);
                if (Number.isInteger(n) && n > 0) out.push(n);
            }
        }
    } finally {
        dir.close();
    }
    return out;
}

function _deepestChildPid(rootPid, maxDepth = 8) {
    let cur = rootPid;
    const seen = new Set([rootPid]);
    for (let depth = 0; depth < maxDepth; depth++) {
        const children = _getChildPids(cur).filter(p => !seen.has(p));
        if (children.length === 0) break;
        cur = children[children.length - 1];
        seen.add(cur);
    }
    return cur;
}

function getWindowCwd(metaWindow) {
    if (!metaWindow) return null;
    let pid = 0;
    try { pid = metaWindow.get_pid(); } catch (_e) { return null; }
    if (!pid || pid <= 0) return null;

    const targetPid = _deepestChildPid(pid);
    for (const candidate of [targetPid, pid]) {
        try {
            const cwd = GLib.file_read_link(`/proc/${candidate}/cwd`);
            if (cwd && GLib.file_test(cwd, GLib.FileTest.IS_DIR)) {
                return cwd;
            }
        } catch (_e) {
            // Permission denied or exited
        }
    }
    return null;
}

function _buildArgv(cmd, cwd) {
    // Resolve symlink (e.g. x-terminal-emulator -> velocitty) so flags match the real binary
    let resolved = cmd;
    try {
        const full = GLib.find_program_in_path(cmd);
        if (full) {
            let cur = full;
            for (let i = 0; i < 4 && GLib.file_test(cur, GLib.FileTest.IS_SYMLINK); i++) {
                cur = GLib.file_read_link(cur);
            }
            resolved = cur;
        }
    } catch (_e) { /* keep cmd */ }

    const base = GLib.path_get_basename(resolved);
    if (base === 'velocitty') {
        const argv = [cmd, '--new-window'];
        if (cwd) argv.push('-d', cwd);
        return argv;
    }
    if (base === 'gnome-terminal' || base === 'xfce4-terminal' || base === 'mate-terminal' || base === 'tilix') {
        const argv = [cmd];
        if (cwd) argv.push(`--working-directory=${cwd}`);
        return argv;
    }
    if (base === 'foot') {
        const argv = [cmd];
        if (cwd) argv.push('-D', cwd);
        return argv;
    }
    if (base === 'kitty' || base === 'alacritty') {
        const argv = [cmd];
        if (cwd) argv.push('--directory', cwd);
        return argv;
    }
    return [cmd];
}

function launchTerminal(configuredCmd, focusWindow = null, useActiveCwd = false) {
    const cmd = resolveTerminalCmd(configuredCmd);
    const home = GLib.get_home_dir() || '/';
    const cwd = useActiveCwd ? (getWindowCwd(focusWindow) || home) : home;
    const argv = _buildArgv(cmd, useActiveCwd ? cwd : null);

    try {
        GLib.spawn_async(
            cwd,
            argv,
            null,
            GLib.SpawnFlags.SEARCH_PATH | GLib.SpawnFlags.DO_NOT_REAP_CHILD,
            null
        );
        return { ok: true, cwd, argv };
    } catch (e) {
        global.logError(`[ubuntusway-tiler@local] Failed to launch terminal (${argv.join(' ')}): ${e.message}`);
        return { ok: false, error: e.message };
    }
}
