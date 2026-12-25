// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Pure workspace policy engine (no GI imports)
 *
 * Implements Ubuntu Sway Remix 26.04 defaults:
 * - 10 workspaces (1..10 mapped to 0-based indices 0..9)
 * - Autotiling hybrid: odd workspaces (1, 3, 5, 7, 9) auto, even (2, 4, 6, 8, 10) manual
 * - Back-and-forth tracking (Super+Tab)
 * - First empty workspace selection (matches first-empty-workspace.py)
 */

var NUM_WORKSPACES = 10;

var ODD_AUTOTILE_NUMBERS = new Set([1, 3, 5, 7, 9]);

function workspaceIndexToNumber(index) {
    return index + 1;
}

function workspaceNumberToIndex(num) {
    return num - 1;
}

function isAutotilingWorkspace(wsIndex, policy = 'ubuntu-sway-hybrid') {
    if (policy === 'always') return true;
    if (policy === 'never') return false;
    // Exact Ubuntu Sway 26.04: `autotiling -w 1 3 5 7 9`
    const num = workspaceIndexToNumber(wsIndex);
    return ODD_AUTOTILE_NUMBERS.has(num);
}

var WorkspaceTracker = class WorkspaceTracker {
    constructor(initialIndex = 0) {
        this.currentIndex = Math.max(0, initialIndex);
        this.previousIndex = null;
    }

    onSwitched(newIndex) {
        if (newIndex === undefined || newIndex === null || newIndex < 0) return;
        if (newIndex === this.currentIndex) return;
        this.previousIndex = this.currentIndex;
        this.currentIndex = newIndex;
    }

    getBackAndForthTarget(maxWorkspaces = NUM_WORKSPACES) {
        if (this.previousIndex === null) return null;
        if (this.previousIndex === this.currentIndex) return null;
        if (this.previousIndex < 0 || this.previousIndex >= maxWorkspaces) return null;
        return this.previousIndex;
    }

    /**
     * Find lowest-numbered empty workspace in 0..(total-1).
     * Mirrors Ubuntu Sway's `/usr/share/sway/scripts/first-empty-workspace.py`.
     */
    findFirstEmpty(occupiedIndicesSet, total = NUM_WORKSPACES) {
        const count = Math.max(1, total);
        for (let i = 0; i < count; i++) {
            if (!occupiedIndicesSet.has(i)) {
                return i;
            }
        }
        return this.currentIndex;
    }
};
