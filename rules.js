// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Window Rules Engine (pure JS, no GI imports)
 *
 * Ports Ubuntu Sway Remix 26.04 `30-applications-defaults.conf` rules and fixes
 * the upstream `GtkFiileChooserDialog` typo. Evaluates canonical window metadata
 * (wmClass, wmClassInstance, role, title, windowType, gtkAppId, sandboxedAppId)
 * rather than display names alone.
 */

// Meta.WindowType numeric fallback constants for headless unit testing
var DEFAULT_NORMAL_TYPE = 0;

var FLOATING_APP_IDS = new Set([
    'xsensors',
    'qt5ct',
    'qt6ct',
    'nm-connection-editor',
    'pavucontrol',
    'nwg-look',
    'engrampa',
    'software-properties-gtk',
    'wdisplays',
    'gpk-update-viewer',
    'gpk-application',
    'nwg-displays',
    'calamares',
    'sway-input-config',
    'xarchiver',
    'xfce-polkit',
    // Common Linux Mint / Cinnamon dialog & utility apps
    'gnome-calculator',
    'galculator',
    'mate-calc',
    'kcalc',
    'qalculate-gtk',
    'polkit-gnome-authentication-agent-1',
    'policykit',
    'lxpolkit',
    'gcr-prompter',
    'pinentry',
    'xdg-desktop-portal-gtk',
    'xdg-desktop-portal-gnome',
    'zenity',
    'yad',
    'gnome-screenshot',
    'xfce4-screenshooter',
    'flameshot',
    'ulauncher',
    'rofi',
    'albert',
    'krunner',
    'blueman-manager'
]);

var IGNORE_APP_IDS = new Set([
    'nemo-desktop',
    'desktop_window',
    'conky',
    'plank'
]);

var FLOATING_ROLES = new Set([
    'pop-up',
    'bubble',
    'dialog',
    'task_dialog',
    'preferences',
    'gtkfilechooserdialog'
]);

var BROWSER_CLASS_RE = /^(chromium-browser|brave-browser|librewolf|firefox|firefox-esr|google-chrome)$/i;
var GRABBING_CLASS_RE = /^(virt-|remmina|org\.remmina\.remmina)/i;
var OPEN_SAVE_TITLE_RE = /(?:Open|Save) (?:File|Folder|As)/i;
var SHARING_INDICATOR_RE = /firefox .*— sharing indicator/i;
var SCREEN_SHARE_RE = /is sharing your screen\.?$/i;
var PIP_TITLE_RE = /^picture[- ]in[- ]picture$/i;
var FIREFOX_LIB_RE = /^(firefox|librewolf)/i;

function _norm(val) {
    return (typeof val === 'string' ? val : '').trim();
}

function _normLower(val) {
    return _norm(val).toLowerCase();
}

/**
 * Evaluate window rules against metadata.
 *
 * @param {Object} meta
 *   - wmClass, wmClassInstance, role, title, gtkAppId, sandboxedAppId
 *   - windowTypeName ('NORMAL'|'DIALOG'|'MODAL_DIALOG'|'MENU'|'UTILITY'|...)
 *   - isOverrideRedirect, isTransient, isAttachedDialog, isSkipTaskbar
 *   - allowsResize, isAbove, isOnAllWorkspaces
 *   - extraFloatingPatterns: array of string patterns (from user settings)
 *   - ignoreUserExceptions: boolean (when user explicitly forces tiling)
 * @returns {Object} rule decision:
 *   { action: 'ignore'|'float'|'tile', sticky, moveToScratchpad, resize, center, borderWidth, mark, reason }
 */
function evaluateWindow(meta = {}) {
    const wmClass = _norm(meta.wmClass);
    const wmInstance = _norm(meta.wmClassInstance);
    const role = _normLower(meta.role);
    const title = _norm(meta.title);
    const gtkAppId = _norm(meta.gtkAppId);
    const sandboxedAppId = _norm(meta.sandboxedAppId);
    const typeName = _norm(meta.windowTypeName || 'NORMAL').toUpperCase();

    const lcClass = wmClass.toLowerCase();
    const lcInstance = wmInstance.toLowerCase();
    const lcGtk = gtkAppId.toLowerCase();
    const lcSandbox = sandboxedAppId.toLowerCase();

    const decision = {
        action: 'tile',
        sticky: false,
        moveToScratchpad: false,
        resize: null,
        center: false,
        borderWidth: null,
        mark: null,
        reason: 'default-tile'
    };

    // Marks (Ubuntu Sway 30-applications-defaults.conf)
    if (BROWSER_CLASS_RE.test(wmClass) || BROWSER_CLASS_RE.test(gtkAppId) || BROWSER_CLASS_RE.test(sandboxedAppId)) {
        decision.mark = 'Browser';
    } else if (GRABBING_CLASS_RE.test(wmClass) || GRABBING_CLASS_RE.test(gtkAppId)) {
        decision.mark = 'Grabbing';
    }

    // Never manage override-redirect, desktop, dock, tooltips, notifications, menus, splash, etc.
    if (meta.isOverrideRedirect) {
        decision.action = 'ignore';
        decision.reason = 'override-redirect';
        return decision;
    }

    if (typeName !== 'NORMAL' && typeName !== 'DIALOG' && typeName !== 'MODAL_DIALOG' && typeName !== 'UTILITY') {
        decision.action = 'ignore';
        decision.reason = `window-type-${typeName.toLowerCase()}`;
        return decision;
    }

    if (title === 'JavaEmbeddedFrame' || IGNORE_APP_IDS.has(lcClass) || IGNORE_APP_IDS.has(lcInstance)) {
        decision.action = 'ignore';
        decision.reason = 'system-ignored';
        return decision;
    }

    // Keep desktop/panel/sticky helper windows untouched unless explicit PiP/sharing rule applies
    if (meta.isSkipTaskbar && !PIP_TITLE_RE.test(title) && !SHARING_INDICATOR_RE.test(title)) {
        decision.action = 'ignore';
        decision.reason = 'skip-taskbar';
        return decision;
    }

    // If user explicitly forced tiling via Super+Shift+Space, bypass floating heuristics
    // (still respect override-redirect and non-window types above)
    if (meta.ignoreUserExceptions) {
        decision.action = 'tile';
        decision.reason = 'forced-tile';
        return decision;
    }

    // System/transient dialogs & utility windows float automatically
    if (typeName === 'DIALOG' || typeName === 'MODAL_DIALOG' || typeName === 'UTILITY') {
        decision.action = 'float';
        decision.reason = `window-type-${typeName.toLowerCase()}`;
    } else if (meta.isAttachedDialog || meta.isTransient) {
        decision.action = 'float';
        decision.reason = 'transient-or-attached-dialog';
    } else if (meta.allowsResize === false) {
        decision.action = 'float';
        decision.reason = 'fixed-size';
    } else if (meta.isAbove) {
        decision.action = 'float';
        decision.reason = 'always-above';
    }

    // Ubuntu Sway role rules
    if (FLOATING_ROLES.has(role)) {
        decision.action = 'float';
        decision.reason = `role-${role}`;
        if (role === 'gtkfilechooserdialog') {
            decision.resize = { width: 600, height: 400, unit: 'px' };
            decision.center = true;
        }
    }

    // Ubuntu Sway special floating_shell rules
    if (lcInstance === 'floating_shell_portrait' || lcClass === 'floating_shell_portrait' || lcGtk === 'floating_shell_portrait') {
        decision.action = 'float';
        decision.sticky = true;
        decision.borderWidth = 1;
        decision.resize = { width: 30, height: 40, unit: 'ppt' };
        decision.center = true;
        decision.reason = 'floating-shell-portrait';
        return decision;
    }
    if (lcInstance === 'floating_shell' || lcClass === 'floating_shell' || lcGtk === 'floating_shell' || lcInstance === 'around') {
        decision.action = 'float';
        decision.sticky = true;
        decision.borderWidth = 1;
        decision.reason = 'floating-shell';
        return decision;
    }

    // Firefox / Librewolf Library
    if ((FIREFOX_LIB_RE.test(wmClass) || FIREFOX_LIB_RE.test(gtkAppId)) && /^library$/i.test(title)) {
        decision.action = 'float';
        decision.borderWidth = 1;
        decision.reason = 'browser-library';
        return decision;
    }

    // Thunderbird Reminder
    if ((lcClass.includes('thunderbird') || lcGtk.includes('thunderbird')) && /reminder/i.test(title)) {
        decision.action = 'float';
        decision.reason = 'thunderbird-reminder';
        return decision;
    }

    // Picture-in-Picture
    if (PIP_TITLE_RE.test(title)) {
        decision.action = 'float';
        decision.sticky = true;
        decision.reason = 'picture-in-picture';
        return decision;
    }

    // Firefox Sharing Indicator -> floating + sticky + scratchpad
    if (SHARING_INDICATOR_RE.test(title)) {
        decision.action = 'float';
        decision.sticky = true;
        decision.moveToScratchpad = true;
        decision.reason = 'sharing-indicator';
        return decision;
    }

    if (SCREEN_SHARE_RE.test(title)) {
        decision.action = 'float';
        decision.reason = 'screen-share-dialog';
        return decision;
    }

    // File chooser / save / open titles
    if (OPEN_SAVE_TITLE_RE.test(title)) {
        decision.action = 'float';
        decision.resize = { width: 600, height: 400, unit: 'px' };
        decision.center = true;
        decision.reason = 'open-save-dialog';
    } else if (/^(save file|choose an application|removable medium is inserted)$/i.test(title)) {
        decision.action = 'float';
        decision.reason = 'title-dialog';
    }

    // Floating app list
    const ids = [lcClass, lcInstance, lcGtk, lcSandbox].filter(Boolean);
    for (let i = 0; i < ids.length; i++) {
        if (FLOATING_APP_IDS.has(ids[i])) {
            decision.action = 'float';
            decision.reason = `app-${ids[i]}`;
            break;
        }
    }

    // User-configured extra floating patterns
    const extras = Array.isArray(meta.extraFloatingPatterns) ? meta.extraFloatingPatterns : [];
    const haystack = [lcClass, lcInstance, lcGtk, lcSandbox, role, title.toLowerCase()];
    for (let i = 0; i < extras.length; i++) {
        const raw = extras[i];
        const pat = _normLower(typeof raw === 'string' ? raw : (raw && raw.pattern ? raw.pattern : ''));
        if (!pat) continue;
        if (haystack.some(h => h.includes(pat))) {
            decision.action = 'float';
            decision.reason = `user-pattern-${pat}`;
            break;
        }
    }

    // Non-sticky on-all-workspaces windows stay unmanaged unless explicit rule matched above
    if (meta.isOnAllWorkspaces && !decision.sticky && decision.action === 'tile') {
        decision.action = 'float';
        decision.reason = 'on-all-workspaces';
    }

    return decision;
}
