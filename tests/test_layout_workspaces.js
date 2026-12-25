#!/usr/bin/env cjs
// Unit tests for layout.js and workspaces.js

const GLib = imports.gi.GLib;
imports.searchPath.unshift(GLib.get_current_dir());
const Layout = imports.layout;
const Workspaces = imports.workspaces;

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

// Layout orientation
assertEq(Layout.computeAutoSplitOrientation({ width: 1366, height: 740 }), 'splith', 'wide -> splith');
assertEq(Layout.computeAutoSplitOrientation({ width: 680, height: 740 }), 'splitv', 'tall -> splitv');
assertEq(Layout.computeAutoSplitOrientation({ width: 500, height: 500 }), 'splith', 'square -> splith (matches autotiling)');

// smart_borders
const cfg = { showBorder: true, smartBorders: true, borderFloating: true, borderWidth: 2 };
assertEq(Layout.shouldShowBorder(cfg, false, true, 1), false, 'smartBorders hides border on single tiled window');
assertEq(Layout.shouldShowBorder(cfg, false, true, 2), true, 'smartBorders shows border on 2 tiled windows');
assertEq(Layout.shouldShowBorder(cfg, true, true, 2), false, 'fullscreen hides border');
assertEq(Layout.shouldShowBorder(cfg, false, false, 1), true, 'floating shows border when borderFloating=true');

// Border frame padding at outerGap=0 vs outerGap=4, innerGap=6
const f0 = Layout.computeBorderFrame({ x: 100, y: 100, width: 500, height: 400 }, 2, 6, 0);
assertEq(f0.inset, true, 'outerGap=0 uses inset mode safely');
assertEq(f0.x, 100, 'no negative expansion outside screen edge');
const f4 = Layout.computeBorderFrame({ x: 100, y: 100, width: 500, height: 400 }, 2, 6, 4);
assertEq(f4.inset, false, 'outerGap=4 draws outward into gap');
assertEq(f4.x, 98, 'expanded outward by 2px');
assertEq(f4.width, 504, 'width expanded by 4px');

// Autotiling hybrid policy (exact Ubuntu Sway 26.04: odd 1,3,5,7,9 auto; even 2,4,6,8,10 manual)
for (let wsNum = 1; wsNum <= 10; wsNum++) {
    const idx = Workspaces.workspaceNumberToIndex(wsNum);
    const expected = (wsNum % 2 === 1);
    assertEq(
        Workspaces.isAutotilingWorkspace(idx, 'ubuntu-sway-hybrid'),
        expected,
        `WS ${wsNum} hybrid autotiling = ${expected}`
    );
    assertEq(Workspaces.isAutotilingWorkspace(idx, 'always'), true, `WS ${wsNum} always policy`);
    assertEq(Workspaces.isAutotilingWorkspace(idx, 'never'), false, `WS ${wsNum} never policy`);
}

// WorkspaceTracker back_and_forth & first-empty-workspace
const wt = new Workspaces.WorkspaceTracker(0);
assertEq(wt.getBackAndForthTarget(10), null, 'no previous ws initially');
wt.onSwitched(3);
assertEq(wt.getBackAndForthTarget(10), 0, 'back_and_forth returns 0');
wt.onSwitched(0);
assertEq(wt.getBackAndForthTarget(10), 3, 'back_and_forth toggles back to 3');

assertEq(wt.findFirstEmpty(new Set([0, 1, 2]), 10), 3, 'first empty is index 3 (WS 4)');
assertEq(wt.findFirstEmpty(new Set([1, 2]), 10), 0, 'first empty is index 0 (WS 1)');
assertEq(wt.findFirstEmpty(new Set([0,1,2,3,4,5,6,7,8,9]), 10), 0, 'all full returns currentIndex');

print(`layout & workspaces tests: ${passed} passed, ${failed} failed`);
if (failed > 0) imports.system.exit(1);
