#!/usr/bin/env cjs
// Unit tests for tree.js (run directly with: cjs tests/test_tree.js)

const GLib = imports.gi.GLib;
imports.searchPath.unshift(GLib.get_current_dir());
const Tree = imports.tree;

let passed = 0;
let failed = 0;

function assert(cond, msg) {
    if (!cond) {
        failed++;
        print(`FAIL: ${msg}`);
    } else {
        passed++;
    }
}

function assertEq(actual, expected, msg) {
    if (actual !== expected) {
        failed++;
        print(`FAIL: ${msg} (expected=${JSON.stringify(expected)}, actual=${JSON.stringify(actual)})`);
    } else {
        passed++;
    }
}

function makeWin(id, title = null) {
    return { id, title: title || `win-${id}` };
}

const WA = { x: 0, y: 0, width: 1366, height: 740 };

// 1. Basic insertion & smart_gaps (1 window -> 0 gaps, 2 windows -> 6px inner gap)
{
    const t = new Tree.TilingTree(Tree.LAYOUT_SPLITH);
    const w1 = makeWin(1);
    const w2 = makeWin(2);
    t.insert(w1);
    let r = t.computeLayout(WA, { innerGap: 6, outerGap: 0, smartGaps: true });
    assertEq(r.visibleCount, 1, '1 window visible');
    assertEq(r.effectiveInnerGap, 0, 'smart_gaps zeroes inner gap for single window');
    assertEq(r.visibleRects[0].width, 1366, 'single window takes full width');
    assertEq(r.visibleRects[0].height, 740, 'single window takes full height');

    t.insert(w2);
    r = t.computeLayout(WA, { innerGap: 6, outerGap: 0, smartGaps: true });
    assertEq(r.visibleCount, 2, '2 windows visible');
    assertEq(r.effectiveInnerGap, 6, 'smart_gaps restores 6px gap for 2 windows');
    assertEq(r.visibleRects[0].width + r.visibleRects[1].width + 6, 1366, 'widths + innerGap sum exactly to workArea');
    assertEq(r.dividers.length, 1, '1 split divider exposed');
}

// 2. Hybrid autotiling callback (splits relative to focused container dimensions)
{
    const t = new Tree.TilingTree(Tree.LAYOUT_SPLITH);
    const autoFn = rect => (rect && rect.height > rect.width ? Tree.LAYOUT_SPLITV : Tree.LAYOUT_SPLITH);
    const w1 = makeWin(1), w2 = makeWin(2), w3 = makeWin(3), w4 = makeWin(4);

    t.insert(w1, null, autoFn);
    t.computeLayout(WA, { innerGap: 6, outerGap: 0, smartGaps: true });

    // w1 is 1366x740 (wide) -> split H -> w1, w2 side-by-side (~680x740 each)
    t.insert(w2, null, autoFn);
    let r = t.computeLayout(WA, { innerGap: 6, outerGap: 0, smartGaps: true });
    assertEq(r.visibleRects.length, 2, 'autotile 2 windows');
    assertEq(t.root.layout, Tree.LAYOUT_SPLITH, 'wide root splits horizontally');

    // w2 is ~680x740 (tall!) -> inserting w3 while w2 focused must wrap w2+w3 in splitv!
    t.setActiveWindow(w2);
    t.insert(w3, null, autoFn);
    r = t.computeLayout(WA, { innerGap: 6, outerGap: 0, smartGaps: true });
    const rw1 = r.visibleRects.find(x => x.window === w1);
    const rw2 = r.visibleRects.find(x => x.window === w2);
    const rw3 = r.visibleRects.find(x => x.window === w3);
    assert(rw1.height === 740, 'w1 keeps full height when splitting w2 vertically');
    assert(rw2.x === rw3.x, 'w2 and w3 share left edge (vertical stack on right)');
    assert(rw3.y > rw2.y, 'w3 is below w2');

    // w3 is ~680x367 (wide!) -> inserting w4 while w3 focused wraps w3+w4 horizontally!
    t.setActiveWindow(w3);
    t.insert(w4, null, autoFn);
    r = t.computeLayout(WA, { innerGap: 6, outerGap: 0, smartGaps: true });
    const rw3b = r.visibleRects.find(x => x.window === w3);
    const rw4b = r.visibleRects.find(x => x.window === w4);
    assert(rw3b.y === rw4b.y, 'w3 and w4 share top edge (horizontal split inside w3)');
    assert(rw4b.x > rw3b.x, 'w4 is right of w3');
}

// 3. Manual mode (even workspaces): sibling insertion unless Super+B/V pressed
{
    const t = new Tree.TilingTree(Tree.LAYOUT_SPLITH);
    const w1 = makeWin(1), w2 = makeWin(2), w3 = makeWin(3);
    t.insert(w1);
    t.insert(w2);
    t.insert(w3);
    assertEq(t.root.children.length, 3, 'manual mode keeps 3 siblings in root splith');
    assertEq(t.root.layout, Tree.LAYOUT_SPLITH, 'root stays splith');

    // Explicit splitv on w2
    t.setActiveWindow(w2);
    t.setPendingSplit(Tree.LAYOUT_SPLITV);
    const w4 = makeWin(4);
    t.insert(w4);
    const r = t.computeLayout(WA, { innerGap: 6, outerGap: 0, smartGaps: true });
    const rw2 = r.visibleRects.find(x => x.window === w2);
    const rw4 = r.visibleRects.find(x => x.window === w4);
    assertEq(rw2.x, rw4.x, 'manual splitv wraps w2 and w4 vertically');
}

// 4. Focus parent (Super+A)
{
    const t = new Tree.TilingTree(Tree.LAYOUT_SPLITH);
    const w1 = makeWin(1), w2 = makeWin(2), w3 = makeWin(3);
    t.insert(w1);
    t.setPendingSplit(Tree.LAYOUT_SPLITV);
    t.insert(w2);
    t.insert(w3); // wait: w2 focused, parent is root? Let's force nested container first
    t.setActiveWindow(w2);
    const fp1 = t.focusParent();
    assertEq(fp1.node.type, 'container', 'focusParent selects container');
    const w4 = makeWin(4);
    t.insert(w4);
    assert(t.hasWindow(w4), 'inserting while container focused adds window into container');
}

// 5. Tabbed container: hidden leaves, header metadata, left/right cycling & escape, move reorder
{
    const t = new Tree.TilingTree(Tree.LAYOUT_SPLITH);
    const w1 = makeWin(1, 'Editor'), w2 = makeWin(2, 'Term'), w3 = makeWin(3, 'Browser');
    t.insert(w1);
    t.insert(w2);
    t.setLayout(Tree.LAYOUT_TABBED);
    t.insert(w3); // Should join tabbed container as active 3rd tab!

    let r = t.computeLayout(WA, { innerGap: 6, outerGap: 0, tabBarHeight: 24, smartGaps: true, titleFn: w => w.title });
    assertEq(r.visibleCount, 1, 'tabbed shows only active child');
    assertEq(r.visibleRects[0].window, w3, 'newest tab w3 is active');
    assertEq(r.hiddenLeaves.length, 2, '2 sibling tabs hidden');
    assertEq(r.containerHeaders.length, 1, '1 tab bar header generated');
    assertEq(r.containerHeaders[0].height, 24, 'tab bar height is 24px');
    assertEq(r.visibleRects[0].y, 24, 'content starts below tab bar');
    assertEq(r.visibleRects[0].height, 716, 'content height reduced by tab bar');

    // Cycle left inside tabbed container
    const prev = t.findNeighbor(w3, 'left', WA, { innerGap: 6, outerGap: 0, tabBarHeight: 24 });
    assertEq(prev, w2, 'left inside tabbed selects previous tab w2');
    const prev2 = t.findNeighbor(w2, 'left', WA, { innerGap: 6, outerGap: 0, tabBarHeight: 24 });
    assertEq(prev2, w1, 'left again selects w1');

    // Move right reorders tabs inside tabbed container
    assert(t.moveLeaf(w1, 'right'), 'move right reorders tab inside tabbed');
    assertEq(t.root.children[1].window, w1, 'w1 moved to index 1');

    // Toggle split restores split layout
    const toggled = t.toggleSplitLayout(w1);
    assertEq(toggled.layout, Tree.LAYOUT_SPLITH, 'Super+E exits tabbed back to splith');
    r = t.computeLayout(WA, { innerGap: 6, outerGap: 0, smartGaps: true });
    assertEq(r.visibleCount, 3, 'all 3 windows visible after leaving tabbed');
    assertEq(r.containerHeaders.length, 0, 'tab bar cleared after leaving tabbed');
}

// 6. Stacked container: row heights, up/down cycling
{
    const t = new Tree.TilingTree(Tree.LAYOUT_SPLITH);
    const w1 = makeWin(1, 'A'), w2 = makeWin(2, 'B'), w3 = makeWin(3, 'C');
    t.insert(w1);
    t.insert(w2);
    t.setLayout(Tree.LAYOUT_STACKED);
    t.insert(w3);

    const r = t.computeLayout(WA, { innerGap: 6, outerGap: 0, stackRowHeight: 22, smartGaps: true, titleFn: w => w.title });
    assertEq(r.containerHeaders[0].height, 66, 'stacked header = 3 * 22px = 66px');
    assertEq(r.visibleRects[0].y, 66, 'content starts at y=66');

    const up = t.findNeighbor(w3, 'up', WA, { stackRowHeight: 22 });
    assertEq(up, w2, 'up cycles stacked to w2');
    const down = t.findNeighbor(w2, 'down', WA, { stackRowHeight: 22 });
    assertEq(down, w3, 'down cycles stacked back to w3');
}

// 7. Resize by exact 10px & minimum pane size clamp
{
    const t = new Tree.TilingTree(Tree.LAYOUT_SPLITH);
    const w1 = makeWin(1), w2 = makeWin(2);
    t.insert(w1);
    t.insert(w2);
    let r = t.computeLayout(WA, { innerGap: 0, outerGap: 0, smartGaps: true });
    const initialW1 = r.visibleRects.find(x => x.window === w1).width;

    assert(t.resizeByPx(w1, 'right', 10, WA, 60), 'grow w1 right by 10px');
    r = t.computeLayout(WA, { innerGap: 0, outerGap: 0, smartGaps: true });
    const afterGrow = r.visibleRects.find(x => x.window === w1).width;
    assert(Math.abs((afterGrow - initialW1) - 10) <= 2, `grow delta ~10px (got ${afterGrow - initialW1})`);

    assert(t.resizeByPx(w1, 'left', 10, WA, 60), 'shrink w1 left by 10px');
    r = t.computeLayout(WA, { innerGap: 0, outerGap: 0, smartGaps: true });
    const afterShrink = r.visibleRects.find(x => x.window === w1).width;
    assert(Math.abs(afterShrink - initialW1) <= 2, 'shrink returns back near initial width');

    // Clamp at minPanePx = 60
    for (let i = 0; i < 200; i++) t.resizeByPx(w1, 'left', 20, WA, 60);
    r = t.computeLayout(WA, { innerGap: 0, outerGap: 0, smartGaps: true });
    assert(r.visibleRects.find(x => x.window === w1).width >= 58, 'pane clamped near minPanePx');
}

// 8. Swap windows & Top-level container switching & clean remove/collapse
{
    const t = new Tree.TilingTree(Tree.LAYOUT_SPLITH);
    const w1 = makeWin(1), w2 = makeWin(2), w3 = makeWin(3);
    t.insert(w1);
    t.insert(w2);
    t.swapWindows(w1, w2);
    assertEq(t.root.children[0].window, w2, 'swap puts w2 at index 0');
    assertEq(t.root.children[1].window, w1, 'swap puts w1 at index 1');

    t.setActiveWindow(w1);
    t.setPendingSplit(Tree.LAYOUT_SPLITV);
    t.insert(w3);
    const nextTop = t.switchTopLevel(1);
    assert(nextTop !== null, 'switchTopLevel cycles between top-level containers');

    t.remove(w3);
    assert(!t.hasWindow(w3), 'w3 removed');
    assertEq(t.root.children.length, 2, 'single-child split container collapsed cleanly');
    assertEq(t.size, 2, '2 windows remain');
    t.remove(w1);
    t.remove(w2);
    assert(t.isEmpty(), 'tree empty after removing all windows');
}

// 9. Divider drag resize
{
    const t = new Tree.TilingTree(Tree.LAYOUT_SPLITH);
    const w1 = makeWin(1), w2 = makeWin(2);
    t.insert(w1);
    t.insert(w2);
    const r0 = t.computeLayout(WA, { innerGap: 6, outerGap: 0, smartGaps: true });
    const d = r0.dividers[0];
    assert(t.resizeDividerByPx(d.containerId, d.dividerIndex, 50, d.containerSpanPx, 60), 'divider drag +50px');
    const r1 = t.computeLayout(WA, { innerGap: 6, outerGap: 0, smartGaps: true });
    const diff = r1.visibleRects[0].width - r0.visibleRects[0].width;
    assert(Math.abs(diff - 50) <= 2, `divider drag changes width by ~50px (got ${diff})`);
}

print(`tree tests: ${passed} passed, ${failed} failed`);
if (failed > 0) imports.system.exit(1);
