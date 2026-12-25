// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Pure layout & autotiling helpers (no GI imports)
 *
 * Implements Ubuntu Sway Remix 26.04 defaults:
 * - innerGap: 6px, outerGap: 0px
 * - smartGaps: true, smartBorders: true
 * - autotiling orientation matching nwg-piotr/autotiling (splitratio = 1.0):
 *     height > width -> splitv, else splith
 */

/**
 * Compute desired split orientation from a container's logical rectangle.
 * Exact match to Ubuntu Sway's `autotiling` script (splitratio = 1.0).
 */
function computeAutoSplitOrientation(rect) {
    if (!rect || rect.width <= 0 || rect.height <= 0) {
        return 'splith';
    }
    return rect.height > rect.width ? 'splitv' : 'splith';
}

/**
 * Compute whether focused active border should be visible under smart_borders.
 */
function shouldShowBorder(config, isFullscreen, isTiled, visibleTiledCount) {
    if (!config || !config.showBorder || config.borderWidth <= 0) {
        return false;
    }
    if (isFullscreen) {
        return false;
    }
    if (!isTiled) {
        return !!config.borderFloating;
    }
    if (config.smartBorders && visibleTiledCount <= 1) {
        return false;
    }
    return true;
}

/**
 * Compute border padding so border draws outward into available gap whenever possible,
 * and falls back cleanly without negative coords or crashing at outerGap = 0.
 */
function computeBorderFrame(rect, borderWidth, effectiveInnerGap, effectiveOuterGap) {
    const bw = Math.max(0, Math.round(borderWidth));
    const maxPad = Math.max(0, Math.floor(Math.min(effectiveInnerGap / 2, effectiveOuterGap)));
    const pad = Math.min(bw, maxPad);
    return {
        x: Math.round(rect.x - pad),
        y: Math.round(rect.y - pad),
        width: Math.max(1, Math.round(rect.width + pad * 2)),
        height: Math.max(1, Math.round(rect.height + pad * 2)),
        inset: pad === 0 && bw > 0
    };
}

/**
 * Wrapper invoking TilingTree.computeLayout with Ubuntu Sway config options.
 */
function computeTreeLayout(tree, workArea, config = {}, callbacks = {}) {
    if (!tree || !workArea) {
        return {
            visibleRects: [],
            hiddenLeaves: [],
            containerHeaders: [],
            dividers: [],
            effectiveInnerGap: 0,
            effectiveOuterGap: 0,
            visibleCount: 0
        };
    }

    return tree.computeLayout(workArea, {
        innerGap: config.innerGap !== undefined ? config.innerGap : 6,
        outerGap: config.outerGap !== undefined ? config.outerGap : 0,
        smartGaps: config.smartGaps !== undefined ? !!config.smartGaps : true,
        tabBarHeight: config.tabBarHeight !== undefined ? config.tabBarHeight : 24,
        stackRowHeight: config.stackRowHeight !== undefined ? config.stackRowHeight : 22,
        focusWrapping: config.focusWrapping !== undefined ? !!config.focusWrapping : true,
        titleFn: callbacks.titleFn,
        urgentFn: callbacks.urgentFn
    });
}
