#!/usr/bin/env bash
set -euo pipefail

# Official supported target: Linux Mint 27 Cinnamon (Cinnamon 6.8.x, Muffin 6.8.x, X11)
SUPPORTED_OS_ID="linuxmint"
SUPPORTED_MINT_VERSION="27"
SUPPORTED_CINNAMON_PREFIX="6.8"
SUPPORTED_MUFFIN_PREFIX="6.8"
SUPPORTED_SESSION="x11"

UUID="ubuntusway-tiler@local"
SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_BASE="${HOME}/.local/share/cinnamon/extensions"
DEST_DIR="${EXT_BASE}/${UUID}"
STATE_BACKUP="${XDG_STATE_HOME:-${HOME}/.local/state}/ubuntusway-tiler/backup.json"

REQUIRED_FILES=(
    metadata.json
    settings-schema.json
    stylesheet.css
    extension.js
    backup.js
    windowMeta.js
    appCatalog.js
    panel.js
    panelWidgets.js
    cheatsheet.js
    tree.js
    layout.js
    tiler.js
    workspaces.js
    scratchpad.js
    rules.js
    decorations.js
    keybindings.js
    modal.js
    launcher.js
    switcher.js
    powermenu.js
    mouse.js
    osd.js
    terminal.js
    install.sh
)

MODE="symlink"
EXPLICIT_MODE=false
ACTION="install"
AUTO_ENABLE=false
FORCE=false

usage() {
    cat <<EOF
Ubuntu Sway Cinnamon (${UUID}) installer
Official target: Linux Mint ${SUPPORTED_MINT_VERSION} Cinnamon (Cinnamon ${SUPPORTED_CINNAMON_PREFIX}.x, Muffin ${SUPPORTED_MUFFIN_PREFIX}.x, ${SUPPORTED_SESSION})

Usage: $0 [OPTION]

Options:
  --check             Check OS, versions, session type, and required dependencies only
  --symlink           Symlink project into ${DEST_DIR} (default)
  --copy              Copy files into ${DEST_DIR}
  --enable            Enable extension in Cinnamon after installing
  --disable           Disable extension in Cinnamon (triggers full restore when running)
  --uninstall         Disable, remove ${DEST_DIR}, and restore backed-up settings
  --restore-defaults  Restore backed-up Cinnamon/Muffin/panel/input-source settings
  --status            Print installation and backup status
  --force             Bypass Mint/Cinnamon/Muffin/session version guard (unsupported!)
  -h, --help          Show this help
EOF
}

check_environment() {
    local errors=0
    local warnings=0

    echo "=== Environment Check (Target: Linux Mint ${SUPPORTED_MINT_VERSION} Cinnamon) ==="

    # 1. OS check (/etc/os-release)
    local os_id="" os_ver=""
    if [[ -f /etc/os-release ]]; then
        # shellcheck disable=SC1091
        os_id="$(. /etc/os-release && printf '%s' "${ID:-}")"
        os_ver="$(. /etc/os-release && printf '%s' "${VERSION_ID:-}")"
    fi
    if [[ "${os_id}" != "${SUPPORTED_OS_ID}" ]]; then
        echo "ERROR: Unsupported OS '${os_id:-unknown}' (expected '${SUPPORTED_OS_ID}')."
        errors=$((errors + 1))
    elif [[ "${os_ver}" != "${SUPPORTED_MINT_VERSION}" ]]; then
        echo "ERROR: Unsupported Linux Mint version '${os_ver:-unknown}' (official target: '${SUPPORTED_MINT_VERSION}')."
        errors=$((errors + 1))
    else
        echo "OK   : OS is Linux Mint ${os_ver}"
    fi

    # 2. Required binaries
    local required_bins=(cinnamon muffin cjs python3 gsettings gdbus)
    for bin in "${required_bins[@]}"; do
        if command -v "${bin}" >/dev/null 2>&1; then
            echo "OK   : found ${bin}"
        else
            echo "ERROR: missing required command '${bin}'"
            errors=$((errors + 1))
        fi
    done

    # 3. Python GI check (needed for installer checks; extension itself uses CJS)
    if command -v python3 >/dev/null 2>&1; then
        if python3 -c "import json, ast, subprocess" >/dev/null 2>&1; then
            echo "OK   : python3 stdlib ready"
        else
            echo "ERROR: python3 standard library incomplete"
            errors=$((errors + 1))
        fi
    fi

    # 4. Optional tools
    if command -v xprop >/dev/null 2>&1; then
        echo "OK   : optional xprop found (enables X11 SSD titlebar stripping)"
    else
        echo "WARN : optional 'xprop' (package: x11-utils) not found; SSD titlebar stripping disabled"
        warnings=$((warnings + 1))
    fi

    # 5. Cinnamon version
    local cin_ver=""
    if command -v cinnamon >/dev/null 2>&1; then
        cin_ver="$(cinnamon --version 2>/dev/null | awk '{print $2}' || true)"
    fi
    if [[ "${cin_ver}" == ${SUPPORTED_CINNAMON_PREFIX}.* ]]; then
        echo "OK   : Cinnamon ${cin_ver}"
    else
        echo "ERROR: Untested Cinnamon version '${cin_ver:-unknown}' (official target: ${SUPPORTED_CINNAMON_PREFIX}.x)"
        errors=$((errors + 1))
    fi

    # 6. Muffin version
    local muf_ver=""
    if command -v muffin >/dev/null 2>&1; then
        muf_ver="$(muffin --version 2>/dev/null | head -n 1 | awk '{print $2}' || true)"
    fi
    if [[ "${muf_ver}" == ${SUPPORTED_MUFFIN_PREFIX}.* ]]; then
        echo "OK   : Muffin ${muf_ver}"
    else
        echo "ERROR: Untested Muffin version '${muf_ver:-unknown}' (official target: ${SUPPORTED_MUFFIN_PREFIX}.x)"
        errors=$((errors + 1))
    fi

    # 7. Session type
    local sess="${XDG_SESSION_TYPE:-}"
    if [[ "${sess}" == "${SUPPORTED_SESSION}" ]]; then
        echo "OK   : Session type is x11"
    elif [[ -z "${sess}" ]]; then
        echo "WARN : XDG_SESSION_TYPE is unset (TTY or non-graphical shell)"
        warnings=$((warnings + 1))
    else
        echo "ERROR: Session type '${sess}' is unsupported (official target: '${SUPPORTED_SESSION}')"
        errors=$((errors + 1))
    fi

    echo "Summary: ${errors} error(s), ${warnings} warning(s)"
    if [[ "${errors}" -gt 0 ]]; then
        if [[ "${FORCE}" == "true" ]]; then
            echo "WARNING: --force specified; continuing on unsupported environment."
            return 0
        fi
        echo "Refusing to proceed on unsupported environment. Re-run with --force only for testing." >&2
        return 1
    fi
    return 0
}

restore_backup() {
    if [[ ! -f "${STATE_BACKUP}" ]]; then
        echo "No backup file found at ${STATE_BACKUP}"
        return 0
    fi
    python3 - "${STATE_BACKUP}" <<'PY'
import json, subprocess, sys, os
path = sys.argv[1]
with open(path, 'r', encoding='utf-8') as f:
    data = json.load(f)

def fmt_strv(arr):
    if not arr:
        return '@as []'
    return '[' + ', '.join("'" + s.replace("'", "\\'") + "'" for s in arr) + ']'

for key_id, val in data.get('keys', {}).items():
    schema, key = key_id.split('::', 1)
    subprocess.run(['gsettings', 'set', schema, key, fmt_strv(val)], check=False)
    print(f"Restored {schema} {key} -> {val}")

for key_id, val in data.get('strvs', {}).items():
    schema, key = key_id.split('::', 1)
    subprocess.run(['gsettings', 'set', schema, key, fmt_strv(val)], check=False)
    print(f"Restored {schema} {key} -> {val}")

for key_id, val in data.get('bools', {}).items():
    schema, key = key_id.split('::', 1)
    subprocess.run(['gsettings', 'set', schema, key, 'true' if val else 'false'], check=False)
    print(f"Restored {schema} {key} -> {val}")

for key_id, val in data.get('ints', {}).items():
    schema, key = key_id.split('::', 1)
    subprocess.run(['gsettings', 'set', schema, key, str(int(val))], check=False)
    print(f"Restored {schema} {key} -> {val}")

for key_id, val in data.get('strings', {}).items():
    schema, key = key_id.split('::', 1)
    subprocess.run(['gsettings', 'set', schema, key, str(val)], check=False)
    print(f"Restored {schema} {key} -> {val}")

if data.get('xkbOptions') is not None:
    subprocess.run(['gsettings', 'set', 'org.cinnamon.desktop.input-sources', 'xkb-options', fmt_strv(data['xkbOptions'])], check=False)
    print(f"Restored org.cinnamon.desktop.input-sources xkb-options -> {data['xkbOptions']}")

for spice_id, val in data.get('spices', {}).items():
    if '::' not in spice_id:
        continue
    file_path, key = spice_id.rsplit('::', 1)
    if not os.path.exists(file_path):
        continue
    with open(file_path, 'r', encoding='utf-8') as sf:
        sdata = json.load(sf)
    if key in sdata and isinstance(sdata[key], dict) and 'value' in sdata[key]:
        sdata[key]['value'] = val
        tmp = file_path + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as sf:
            json.dump(sdata, sf, indent=4)
        os.replace(tmp, file_path)
        print(f"Restored spice {spice_id} -> {val}")

os.remove(path)
print("Removed backup file:", path)
PY
}

set_extension_enabled() {
    local want="$1"
    python3 - "${UUID}" "${want}" <<'PY'
import ast, subprocess, sys
uuid, want = sys.argv[1], sys.argv[2] == 'true'
raw = subprocess.check_output(['gsettings', 'get', 'org.cinnamon', 'enabled-extensions'], text=True).strip()
cur = [] if raw in ('@as []', '[]', '') else list(ast.literal_eval(raw.replace('@as ', '')))
if want and uuid not in cur:
    cur.append(uuid)
elif not want and uuid in cur:
    cur = [x for x in cur if x != uuid]
gv = '@as []' if not cur else '[' + ', '.join("'" + s + "'" for s in cur) + ']'
subprocess.run(['gsettings', 'set', 'org.cinnamon', 'enabled-extensions', gv], check=True)
print(f"enabled-extensions -> {gv}")
PY
}

verify_install() {
    for f in "${REQUIRED_FILES[@]}"; do
        if [[ ! -f "${DEST_DIR}/${f}" ]]; then
            echo "ERROR: post-install check failed, missing ${DEST_DIR}/${f}" >&2
            exit 1
        fi
    done
    python3 - "${DEST_DIR}/metadata.json" "${DEST_DIR}/settings-schema.json" "${UUID}" <<'PY'
import json, sys
meta = json.load(open(sys.argv[1], encoding='utf-8'))
assert meta.get('uuid') == sys.argv[3], "UUID mismatch"
json.load(open(sys.argv[2], encoding='utf-8'))
PY
    echo "OK   : post-install verification passed (${#REQUIRED_FILES[@]} files valid in ${DEST_DIR})"
}

for arg in "$@"; do
    case "${arg}" in
        --check) ACTION="check" ;;
        --symlink) MODE="symlink"; EXPLICIT_MODE=true ;;
        --copy) MODE="copy"; EXPLICIT_MODE=true ;;
        --enable) AUTO_ENABLE=true ;;
        --disable) ACTION="disable" ;;
        --uninstall) ACTION="uninstall" ;;
        --restore-defaults) ACTION="restore" ;;
        --status) ACTION="status" ;;
        --force) FORCE=true ;;
        -h|--help) usage; exit 0 ;;
        *) echo "Unknown option: ${arg}" >&2; usage; exit 1 ;;
    esac
done

case "${ACTION}" in
    check)
        check_environment
        exit $?
        ;;
    status)
        echo "Extension dir: ${DEST_DIR} ($( [[ -L "${DEST_DIR}" || -d "${DEST_DIR}" ]] && echo 'installed' || echo 'not installed' ))"
        echo "Enabled list : $(gsettings get org.cinnamon enabled-extensions 2>/dev/null || echo 'unknown')"
        echo "Backup file  : ${STATE_BACKUP} ($( [[ -f "${STATE_BACKUP}" ]] && echo 'present' || echo 'absent' ))"
        exit 0
        ;;
    disable)
        set_extension_enabled false
        exit 0
        ;;
    restore)
        restore_backup
        exit 0
        ;;
    uninstall)
        set_extension_enabled false || true
        sleep 1 || true
        if [[ -L "${DEST_DIR}" || -d "${DEST_DIR}" ]]; then
            rm -rf "${DEST_DIR}"
            echo "Removed ${DEST_DIR}"
        fi
        restore_backup
        echo "Uninstall complete. Restart Cinnamon (Alt+F2 -> r -> Enter) on X11 if currently running."
        exit 0
        ;;
esac

# If user ran `./install.sh --enable` alone on an existing install, enable without overwriting copy/symlink
if [[ "${AUTO_ENABLE}" == "true" && "${EXPLICIT_MODE}" == "false" ]] && [[ -L "${DEST_DIR}" || -d "${DEST_DIR}" ]]; then
    check_environment
    set_extension_enabled true
    exit 0
fi

# Validate target OS/versions/dependencies BEFORE touching any files or settings
check_environment

# Validate source tree files & JSON schemas
for f in "${REQUIRED_FILES[@]}"; do
    if [[ ! -f "${SRC_DIR}/${f}" ]]; then
        echo "ERROR: missing required file ${SRC_DIR}/${f}" >&2
        exit 1
    fi
done

python3 - "${SRC_DIR}/metadata.json" "${SRC_DIR}/settings-schema.json" "${UUID}" <<'PY'
import json, sys
meta = json.load(open(sys.argv[1], encoding='utf-8'))
assert meta.get('uuid') == sys.argv[3], f"UUID mismatch: {meta.get('uuid')} != {sys.argv[3]}"
json.load(open(sys.argv[2], encoding='utf-8'))
print("OK   : validated metadata.json and settings-schema.json")
PY

mkdir -p "${EXT_BASE}"
if [[ "${SRC_DIR}" == "${DEST_DIR}" ]]; then
    echo "OK   : already running from ${DEST_DIR}; skipping overwrite."
else
    if [[ -L "${DEST_DIR}" || -e "${DEST_DIR}" ]]; then
        rm -rf "${DEST_DIR}"
    fi

    if [[ "${MODE}" == "symlink" ]]; then
        ln -s "${SRC_DIR}" "${DEST_DIR}"
        echo "OK   : symlinked ${DEST_DIR} -> ${SRC_DIR}"
    else
        mkdir -p "${DEST_DIR}"
        for f in "${REQUIRED_FILES[@]}"; do
            cp -a "${SRC_DIR}/${f}" "${DEST_DIR}/"
        done
        echo "OK   : copied ${#REQUIRED_FILES[@]} files to ${DEST_DIR}"
    fi
fi

verify_install

if [[ "${AUTO_ENABLE}" == "true" ]]; then
    set_extension_enabled true
fi

cat <<EOF

=== Ubuntu Sway Cinnamon installed ===

1) Enable extension:
   ${SRC_DIR}/install.sh --enable
   (or via GUI: cinnamon-settings extensions -> Ubuntu Sway Cinnamon)

2) Restart Cinnamon on X11 so panel layout and stylesheet cache refresh cleanly:
   Press Alt+F2, type 'r', press Enter

3) Uninstall and restore original Cinnamon settings:
   ${DEST_DIR}/install.sh --uninstall

4) Emergency TTY recovery (if needed):
   Switch to TTY (Ctrl+Alt+F3), run:
     ${DEST_DIR}/install.sh --uninstall
     DISPLAY=:0 nohup cinnamon --replace >/dev/null 2>&1 &
EOF
