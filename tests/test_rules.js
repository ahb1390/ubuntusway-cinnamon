#!/usr/bin/env cjs
// Unit tests for rules.js (Ubuntu Sway 26.04 30-applications-defaults.conf parity)

const GLib = imports.gi.GLib;
imports.searchPath.unshift(GLib.get_current_dir());
const Rules = imports.rules;

let passed = 0;
let failed = 0;

function assert(cond, msg) {
    if (!cond) { failed++; print(`FAIL: ${msg}`); } else { passed++; }
}
function assertEq(actual, expected, msg) {
    if (actual !== expected) {
        failed++;
        print(`FAIL: ${msg} (expected=${JSON.stringify(expected)}, actual=${JSON.stringify(actual)})`);
    } else {
        passed++;
    }
}

// Normal app tiles
let d = Rules.evaluateWindow({ wmClass: 'velocitty', title: 'bash', windowTypeName: 'NORMAL' });
assertEq(d.action, 'tile', 'normal terminal tiles');

// Browser mark
d = Rules.evaluateWindow({ wmClass: 'firefox', title: 'Docs', windowTypeName: 'NORMAL' });
assertEq(d.action, 'tile', 'firefox main window tiles');
assertEq(d.mark, 'Browser', 'firefox marked Browser');

// Firefox Library floats
d = Rules.evaluateWindow({ wmClass: 'firefox', title: 'Library', windowTypeName: 'NORMAL' });
assertEq(d.action, 'float', 'firefox Library floats');
assertEq(d.borderWidth, 1, 'firefox Library border 1px');

// Picture-in-Picture floats + sticky
d = Rules.evaluateWindow({ wmClass: 'firefox', title: 'Picture-in-Picture', windowTypeName: 'NORMAL' });
assertEq(d.action, 'float', 'PiP floats');
assertEq(d.sticky, true, 'PiP sticky');

// Sharing Indicator floats + sticky + scratchpad
d = Rules.evaluateWindow({ wmClass: 'firefox', title: 'Firefox — Sharing Indicator', windowTypeName: 'NORMAL' });
assertEq(d.action, 'float', 'Sharing Indicator floats');
assertEq(d.sticky, true, 'Sharing Indicator sticky');
assertEq(d.moveToScratchpad, true, 'Sharing Indicator moves to scratchpad');

// GtkFileChooserDialog (typo fixed!)
d = Rules.evaluateWindow({ wmClass: 'app', role: 'GtkFileChooserDialog', title: 'Open File', windowTypeName: 'DIALOG' });
assertEq(d.action, 'float', 'file chooser floats');
assertEq(d.center, true, 'file chooser centered');
assertEq(d.resize.width, 600, 'file chooser width 600');
assertEq(d.resize.height, 400, 'file chooser height 400');

// Floating utilities
for (const app of ['pavucontrol', 'nm-connection-editor', 'engrampa', 'xfce-polkit', 'qt6ct', 'gnome-calculator']) {
    d = Rules.evaluateWindow({ wmClass: app, title: app, windowTypeName: 'NORMAL' });
    assertEq(d.action, 'float', `${app} floats`);
}

// floating_shell_portrait -> 30x40 ppt sticky
d = Rules.evaluateWindow({ wmClass: 'foot', wmClassInstance: 'floating_shell_portrait', windowTypeName: 'NORMAL' });
assertEq(d.action, 'float', 'floating_shell_portrait floats');
assertEq(d.sticky, true, 'floating_shell_portrait sticky');
assertEq(d.resize.unit, 'ppt', 'floating_shell_portrait uses ppt');
assertEq(d.resize.width, 30, 'width 30 ppt');
assertEq(d.resize.height, 40, 'height 40 ppt');

// Grabbing mark for virt-/Remmina
d = Rules.evaluateWindow({ wmClass: 'Remmina', title: 'RDP', windowTypeName: 'NORMAL' });
assertEq(d.mark, 'Grabbing', 'Remmina marked Grabbing');

// Override-redirect, DOCK, DESKTOP, TOOLTIP ignored
for (const t of ['DOCK', 'DESKTOP', 'TOOLTIP', 'NOTIFICATION', 'MENU', 'POPUP_MENU']) {
    d = Rules.evaluateWindow({ wmClass: 'x', windowTypeName: t });
    assertEq(d.action, 'ignore', `${t} ignored`);
}
d = Rules.evaluateWindow({ wmClass: 'x', isOverrideRedirect: true, windowTypeName: 'NORMAL' });
assertEq(d.action, 'ignore', 'override-redirect ignored');

// Transient & non-resizable float
d = Rules.evaluateWindow({ wmClass: 'app', isTransient: true, windowTypeName: 'NORMAL' });
assertEq(d.action, 'float', 'transient floats');
d = Rules.evaluateWindow({ wmClass: 'app', allowsResize: false, windowTypeName: 'NORMAL' });
assertEq(d.action, 'float', 'non-resizable floats');

// User extra pattern & forced tile override
d = Rules.evaluateWindow({ wmClass: 'mytool', title: 'Debug', extraFloatingPatterns: ['mytool'] });
assertEq(d.action, 'float', 'user extra pattern floats');
d = Rules.evaluateWindow({ wmClass: 'pavucontrol', ignoreUserExceptions: true, windowTypeName: 'NORMAL' });
assertEq(d.action, 'tile', 'forced tile overrides floating rule');

print(`rules tests: ${passed} passed, ${failed} failed`);
if (failed > 0) imports.system.exit(1);
