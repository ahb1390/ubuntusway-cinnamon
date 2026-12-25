#!/usr/bin/env cjs
// Unit tests for appCatalog.js (verifies ALL real system apps, zero 10-item cap, real categories)

const GLib = imports.gi.GLib;
const Gio = imports.gi.Gio;
imports.searchPath.unshift(GLib.get_current_dir());
const AppCatalog = imports.appCatalog;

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

// 1. Category mapping
assertEq(AppCatalog.mapDesktopCategories('Network;WebBrowser;GTK;')[0], 'Internet', 'WebBrowser -> Internet');
assertEq(AppCatalog.mapDesktopCategories('Office;Calendar;')[0], 'Office', 'Calendar -> Office');
assertEq(AppCatalog.mapDesktopCategories('AudioVideo;Player;')[0], 'Multimedia', 'AudioVideo -> Multimedia');
assertEq(AppCatalog.mapDesktopCategories('Development;IDE;')[0], 'Development', 'IDE -> Development');
assertEq(AppCatalog.mapDesktopCategories('Utility;Archiving;')[0], 'Accessories', 'Utility -> Accessories');
assertEq(AppCatalog.mapDesktopCategories('System;TerminalEmulator;')[0], 'System', 'Terminal -> System');
assertEq(AppCatalog.mapDesktopCategories('Settings;HardwareSettings;')[0], 'Settings', 'Settings -> Settings');
assertEq(AppCatalog.mapDesktopCategories('')[0], 'Other', 'Empty category -> Other');

// 2. Deduplication & invalid entry filtering
const raw = [
    { id: 'a.desktop', name: 'Alpha', exec: 'alpha', rawCategories: 'Utility;' },
    { id: 'a.desktop', name: 'Alpha Duplicate', exec: 'alpha', rawCategories: 'Utility;' },
    { id: 'b.desktop', name: 'Beta', exec: 'beta', rawCategories: 'Network;' },
    { id: 'c.desktop', name: 'Alpha', exec: 'alpha', rawCategories: 'Utility;' },
    { id: 'bad.desktop', name: '', exec: 'bad', rawCategories: '' },
    { id: 'bad2.desktop', name: 'NoExec', exec: '', rawCategories: '' }
];
const norm = AppCatalog.normalizeAndDedupe(raw);
assertEq(norm.length, 2, 'deduplicates identical id/name+exec and drops invalid entries');

// 3. Large catalog test (250 synthetic apps — zero cap!)
const bigRaw = [];
for (let i = 0; i < 250; i++) {
    bigRaw.push({
        id: `app-${i}.desktop`,
        name: `App ${String(i).padStart(3, '0')}`,
        exec: `app-${i}`,
        description: i % 2 === 0 ? 'فارسی تست' : 'English tool',
        rawCategories: i % 3 === 0 ? 'Development;' : (i % 3 === 1 ? 'Office;' : 'Graphics;')
    });
}
const big = AppCatalog.normalizeAndDedupe(bigRaw);
assertEq(big.length, 250, 'All 250 apps kept');
assertEq(AppCatalog.filterApps(big, AppCatalog.CAT_ALL, '', new Set(), []).length, 250, 'filterApps NEVER truncates All view');
assertEq(AppCatalog.filterApps(big, AppCatalog.CAT_ALL, 'فارسی', new Set(), []).length, 125, 'Persian search returns all 125 matching apps');

// 4. Real system Desktop Entries verification
const expectedSystemCount = Gio.AppInfo.get_all().filter(a => {
    try {
        return a && a.should_show() && (a.get_display_name() || a.get_name()) && (a.get_executable() || a.get_commandline());
    } catch (_e) { return false; }
}).length;
const loaded = AppCatalog.loadSystemApps();
assert(loaded.length > 50, `Loaded many real apps (count=${loaded.length})`);
assert(loaded.length >= expectedSystemCount - 5 && loaded.length <= expectedSystemCount,
    `Loaded catalog matches Gio.AppInfo should_show (${loaded.length} vs ${expectedSystemCount})`);
assertEq(AppCatalog.filterApps(loaded, AppCatalog.CAT_ALL, '', new Set(), []).length, loaded.length,
    'ALL system apps shown with zero cap');

const tabs = AppCatalog.buildCategoryTabs(loaded, new Set([loaded[0].id]), [loaded[1].id, loaded[0].id]);
assert(tabs.some(t => t.key === 'All' && t.count === loaded.length), 'All tab has exact total count');
assert(tabs.some(t => t.key === 'Favorites' && t.count === 1), 'Favorites tab populated');
assert(tabs.some(t => t.key === 'Recent' && t.count === 2), 'Recent tab populated');
assert(tabs.some(t => t.key === 'Settings'), 'Settings category tab discovered from real .desktop files');
assert(tabs.some(t => t.key === 'System' || t.key === 'Accessories'), 'System/Accessories tab discovered');

// Recent order preserved
const recList = AppCatalog.filterApps(loaded, AppCatalog.CAT_RECENT, '', new Set(), [loaded[1].id, loaded[0].id]);
assertEq(recList[0].id, loaded[1].id, 'Recent list ordered most-recent first');

print(`appCatalog tests: ${passed} passed, ${failed} failed (system apps=${loaded.length}, tabs=${tabs.map(t=>t.label+':'+t.count).join(', ')})`);
if (failed > 0) imports.system.exit(1);
