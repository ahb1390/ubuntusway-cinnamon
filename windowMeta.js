// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Canonical Meta.Window metadata helper
 */

const Meta = imports.gi.Meta;

function windowTypeName(win) {
    if (!win) return 'NORMAL';
    const t = win.get_window_type();
    if (t === Meta.WindowType.NORMAL) return 'NORMAL';
    if (t === Meta.WindowType.DIALOG) return 'DIALOG';
    if (t === Meta.WindowType.MODAL_DIALOG) return 'MODAL_DIALOG';
    if (t === Meta.WindowType.UTILITY) return 'UTILITY';
    if (t === Meta.WindowType.MENU) return 'MENU';
    if (t === Meta.WindowType.DROPDOWN_MENU) return 'DROPDOWN_MENU';
    if (t === Meta.WindowType.POPUP_MENU) return 'POPUP_MENU';
    if (t === Meta.WindowType.TOOLBAR) return 'TOOLBAR';
    if (t === Meta.WindowType.SPLASHSCREEN) return 'SPLASHSCREEN';
    if (t === Meta.WindowType.TOOLTIP) return 'TOOLTIP';
    if (t === Meta.WindowType.NOTIFICATION) return 'NOTIFICATION';
    if (t === Meta.WindowType.DESKTOP) return 'DESKTOP';
    if (t === Meta.WindowType.DOCK) return 'DOCK';
    if (t === Meta.WindowType.COMBO) return 'COMBO';
    if (t === Meta.WindowType.DND) return 'DND';
    return 'OVERRIDE_OTHER';
}

function isManageableWindowType(win) {
    const tn = windowTypeName(win);
    return tn === 'NORMAL' || tn === 'DIALOG' || tn === 'MODAL_DIALOG' || tn === 'UTILITY';
}

function extractRuleMeta(win, extraFloatingPatterns = [], ignoreUserExceptions = false) {
    if (!win) return {};
    return {
        wmClass: win.get_wm_class() || '',
        wmClassInstance: win.get_wm_class_instance() || '',
        role: win.get_role() || '',
        title: win.get_title() || '',
        gtkAppId: typeof win.get_gtk_application_id === 'function' ? (win.get_gtk_application_id() || '') : '',
        sandboxedAppId: typeof win.get_sandboxed_app_id === 'function' ? (win.get_sandboxed_app_id() || '') : '',
        windowTypeName: windowTypeName(win),
        isOverrideRedirect: !!win.is_override_redirect(),
        isTransient: win.get_transient_for() !== null,
        isAttachedDialog: !!win.is_attached_dialog(),
        isSkipTaskbar: !!win.is_skip_taskbar(),
        allowsResize: typeof win.allows_resize === 'function' ? win.allows_resize() : true,
        isAbove: !!win.is_above(),
        isOnAllWorkspaces: !!win.is_on_all_workspaces(),
        extraFloatingPatterns,
        ignoreUserExceptions
    };
}

function safeTitle(win) {
    if (!win) return '';
    return (win.get_title() || win.get_wm_class() || 'window').trim();
}
