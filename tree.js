// -*- mode: js; js-indent-level: 4; indent-tabs-mode: nil -*-
/**
 * Ubuntu Sway Cinnamon - Full Sway-compatible container tree engine
 *
 * Pure JS (no GI imports) so it can be unit-tested directly with `cjs`.
 * Supports: splith, splitv, tabbed, stacked, focus parent, autotiling hook,
 * directional move/swap, pixel-step resizing, divider drag resizing, and
 * top-level container switching.
 */

var LAYOUT_SPLITH = 'splith';
var LAYOUT_SPLITV = 'splitv';
var LAYOUT_TABBED = 'tabbed';
var LAYOUT_STACKED = 'stacked';

let _nextNodeId = 1;

function isSplitLayout(layout) {
    return layout === LAYOUT_SPLITH || layout === LAYOUT_SPLITV;
}

function isGroupedLayout(layout) {
    return layout === LAYOUT_TABBED || layout === LAYOUT_STACKED;
}

function oppositeSplit(layout) {
    return layout === LAYOUT_SPLITV ? LAYOUT_SPLITH : LAYOUT_SPLITV;
}

function _createContainer(layout, weight = 1.0, isRoot = false) {
    const valid = isSplitLayout(layout) || isGroupedLayout(layout) ? layout : LAYOUT_SPLITH;
    return {
        id: _nextNodeId++,
        type: 'container',
        layout: valid,
        lastSplitLayout: isSplitLayout(valid) ? valid : LAYOUT_SPLITH,
        weight: weight > 0 ? weight : 1.0,
        parent: null,
        children: [],
        activeChildIndex: 0,
        isRoot: isRoot
    };
}

function _createLeaf(windowRef, weight = 1.0) {
    return {
        id: _nextNodeId++,
        type: 'leaf',
        window: windowRef,
        weight: weight > 0 ? weight : 1.0,
        parent: null
    };
}

function _normalizeWeights(children) {
    const n = children.length;
    if (n === 0) return;
    let total = 0;
    for (let i = 0; i < n; i++) {
        if (!Number.isFinite(children[i].weight) || children[i].weight <= 0) {
            children[i].weight = 1.0;
        }
        total += children[i].weight;
    }
    if (total <= 0) {
        for (let i = 0; i < n; i++) children[i].weight = 1.0;
        return;
    }
    const scale = n / total;
    for (let i = 0; i < n; i++) {
        children[i].weight *= scale;
    }
}

function _insertChild(container, child, index) {
    child.parent = container;
    if (index === undefined || index < 0 || index >= container.children.length) {
        container.children.push(child);
        return container.children.length - 1;
    }
    container.children.splice(index, 0, child);
    return index;
}

function _replaceChild(container, oldChild, newChild) {
    const idx = container.children.indexOf(oldChild);
    if (idx === -1) return false;
    newChild.parent = container;
    newChild.weight = oldChild.weight;
    container.children[idx] = newChild;
    oldChild.parent = null;
    return true;
}

function _rectCenter(r) {
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
}

function _overlap1D(a0, a1, b0, b1) {
    return Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
}

function _clampActiveIndex(container) {
    if (container.children.length === 0) {
        container.activeChildIndex = 0;
        return;
    }
    if (container.activeChildIndex < 0) container.activeChildIndex = 0;
    if (container.activeChildIndex >= container.children.length) {
        container.activeChildIndex = container.children.length - 1;
    }
}

function _markActiveChain(node) {
    let cur = node;
    while (cur && cur.parent) {
        const idx = cur.parent.children.indexOf(cur);
        if (idx !== -1) cur.parent.activeChildIndex = idx;
        cur = cur.parent;
    }
}

var TilingTree = class TilingTree {
    constructor(defaultLayout = LAYOUT_SPLITH) {
        this.defaultLayout = isSplitLayout(defaultLayout) ? defaultLayout : LAYOUT_SPLITH;
        this.root = _createContainer(this.defaultLayout, 1.0, true);
        this.leafMap = new Map();       // windowRef -> leafNode
        this.nodeMap = new Map();       // nodeId -> containerNode | leafNode
        this.nodeMap.set(this.root.id, this.root);
        this.activeNode = null;         // leaf OR container (supports focus parent)
        this.pendingSplit = null;       // null | 'splith' | 'splitv'
        this.lastWorkArea = null;
        this._nodeRects = new Map();    // nodeId -> last computed logical rect
    }

    get size() {
        return this.leafMap.size;
    }

    isEmpty() {
        return this.leafMap.size === 0;
    }

    hasWindow(win) {
        return this.leafMap.has(win);
    }

    getLeaf(win) {
        return this.leafMap.get(win) || null;
    }

    getNodeById(id) {
        return this.nodeMap.get(id) || null;
    }

    getNodeRect(node) {
        if (!node) return null;
        return this._nodeRects.get(node.id) || null;
    }

    getWindows() {
        const out = [];
        this._collectLeaves(this.root, out);
        return out.map(n => n.window);
    }

    _collectLeaves(node, out) {
        if (!node) return;
        if (node.type === 'leaf') {
            out.push(node);
            return;
        }
        for (let i = 0; i < node.children.length; i++) {
            this._collectLeaves(node.children[i], out);
        }
    }

    _registerNode(node) {
        this.nodeMap.set(node.id, node);
    }

    _unregisterNode(node) {
        this.nodeMap.delete(node.id);
        this._nodeRects.delete(node.id);
    }

    _firstLeaf(node) {
        if (!node) return null;
        if (node.type === 'leaf') return node;
        for (let i = 0; i < node.children.length; i++) {
            const leaf = this._firstLeaf(node.children[i]);
            if (leaf) return leaf;
        }
        return null;
    }

    _lastLeaf(node) {
        if (!node) return null;
        if (node.type === 'leaf') return node;
        for (let i = node.children.length - 1; i >= 0; i--) {
            const leaf = this._lastLeaf(node.children[i]);
            if (leaf) return leaf;
        }
        return null;
    }

    _preferredLeaf(node) {
        if (!node) return null;
        if (node.type === 'leaf') return node;
        if (node.children.length === 0) return null;
        _clampActiveIndex(node);
        return this._preferredLeaf(node.children[node.activeChildIndex]);
    }

    setActiveWindow(win) {
        const leaf = this.leafMap.get(win);
        if (!leaf) return false;
        this.activeNode = leaf;
        _markActiveChain(leaf);
        return true;
    }

    /**
     * Activate a node (leaf or container), updating activeChildIndex along ancestors.
     * Returns the preferred leaf window inside that node (for WM focus).
     */
    setActiveNode(node) {
        if (!node || !this.nodeMap.has(node.id)) return null;
        this.activeNode = node;
        _markActiveChain(node);
        const leaf = this._preferredLeaf(node);
        if (leaf) _markActiveChain(leaf);
        return leaf ? leaf.window : null;
    }

    getActiveWindow() {
        if (this.activeNode && this.nodeMap.has(this.activeNode.id)) {
            const leaf = this._preferredLeaf(this.activeNode);
            if (leaf && this.leafMap.has(leaf.window)) return leaf.window;
        }
        const first = this._preferredLeaf(this.root);
        return first ? first.window : null;
    }

    getActiveLeaf() {
        const win = this.getActiveWindow();
        return win ? this.leafMap.get(win) : null;
    }

    isWindowInGroupedContainer(win) {
        let cur = this.leafMap.get(win);
        while (cur && cur.parent) {
            if (isGroupedLayout(cur.parent.layout)) return true;
            cur = cur.parent;
        }
        return false;
    }

    isWindowHiddenByContainer(win) {
        let cur = this.leafMap.get(win);
        if (!cur) return false;
        while (cur.parent) {
            const p = cur.parent;
            if (isGroupedLayout(p.layout)) {
                _clampActiveIndex(p);
                const idx = p.children.indexOf(cur);
                if (idx !== p.activeChildIndex) return true;
            }
            cur = p;
        }
        return false;
    }

    /**
     * Returns the nearest ancestor grouped container (tabbed/stacked) for a leaf or node,
     * or null if none exists.
     */
    getParentContainer(node = null) {
        const target = node || this.activeNode || this.getActiveLeaf();
        if (!target) return this.root;
        if (target.type === 'container') return target;
        return target.parent || this.root;
    }

    /**
     * Sway `focus parent` (Super+A). Returns { node, window }.
     */
    focusParent() {
        if (!this.activeNode) {
            const leaf = this._preferredLeaf(this.root);
            if (leaf) {
                this.activeNode = leaf;
                _markActiveChain(leaf);
                return { node: leaf, window: leaf.window };
            }
            return { node: this.root, window: null };
        }
        if (this.activeNode.parent) {
            this.activeNode = this.activeNode.parent;
            _markActiveChain(this.activeNode);
        }
        const pref = this._preferredLeaf(this.activeNode);
        return { node: this.activeNode, window: pref ? pref.window : null };
    }

    /**
     * Set pending split orientation (`splith` | `splitv`).
     * Honors manual Super+B / Super+V for the next window insertion.
     */
    setPendingSplit(layout) {
        const valid = layout === LAYOUT_SPLITV ? LAYOUT_SPLITV : LAYOUT_SPLITH;
        this.pendingSplit = valid;

        // If active target is a split container with <= 1 child (e.g. empty root or single leaf in root),
        // update immediately just like Sway does.
        if (this.activeNode && this.activeNode.type === 'leaf' && this.activeNode.parent) {
            const p = this.activeNode.parent;
            if (p.isRoot && p.children.length <= 1 && isSplitLayout(p.layout)) {
                p.layout = valid;
                p.lastSplitLayout = valid;
            }
        } else if (this.root.children.length <= 1 && isSplitLayout(this.root.layout)) {
            this.root.layout = valid;
            this.root.lastSplitLayout = valid;
        }
        return valid;
    }

    clearPendingSplit() {
        this.pendingSplit = null;
    }

    /**
     * Switch current container to `tabbed`, `stacked`, `splith`, or `splitv`.
     * If `activeNode` is a leaf inside a split container with >1 children and we
     * switch to `tabbed`/`stacked`, switch its parent container (matches Sway).
     */
    setLayout(layout) {
        const valid = (isSplitLayout(layout) || isGroupedLayout(layout)) ? layout : LAYOUT_SPLITH;
        const target = this.activeNode || this._preferredLeaf(this.root);
        let container;
        if (!target) {
            container = this.root;
        } else if (target.type === 'container') {
            container = target;
        } else {
            container = target.parent || this.root;
        }

        if (isSplitLayout(container.layout)) {
            container.lastSplitLayout = container.layout;
        }
        container.layout = valid;
        if (isSplitLayout(valid)) {
            container.lastSplitLayout = valid;
        }
        _clampActiveIndex(container);
        this.pendingSplit = null;
        return { container, layout: container.layout };
    }

    /**
     * Sway `layout toggle split` (Super+E):
     * - splith -> splitv
     * - splitv -> splith
     * - tabbed/stacked -> restores previous split layout
     */
    toggleSplitLayout(win = null) {
        const target = (win && this.leafMap.get(win)) || this.activeNode || this._preferredLeaf(this.root);
        const container = !target
            ? this.root
            : (target.type === 'container' ? target : (target.parent || this.root));

        let next;
        if (isGroupedLayout(container.layout)) {
            next = isSplitLayout(container.lastSplitLayout) ? container.lastSplitLayout : LAYOUT_SPLITH;
        } else {
            next = oppositeSplit(container.layout);
        }
        container.layout = next;
        container.lastSplitLayout = next;
        this.pendingSplit = null;
        return { container, layout: next };
    }

    /**
     * Insert a window into the tree relative to `activeNode`.
     * - `explicitLayout`: optional `'splith' | 'splitv'`.
     * - `autoLayoutFn`: optional `(logicalRect, activeNode) => 'splith' | 'splitv' | null`
     *   used for Ubuntu Sway hybrid autotiling on odd workspaces (1,3,5,7,9).
     */
    insert(win, explicitLayout = null, autoLayoutFn = null) {
        if (!win || this.leafMap.has(win)) return false;

        const leaf = _createLeaf(win, 1.0);
        this.leafMap.set(win, leaf);
        this._registerNode(leaf);

        const requested = explicitLayout || this.pendingSplit;
        this.pendingSplit = null;

        // First window on workspace
        if (this.root.children.length === 0) {
            if (isSplitLayout(requested)) {
                this.root.layout = requested;
                this.root.lastSplitLayout = requested;
            }
            _insertChild(this.root, leaf, 0);
            this.root.activeChildIndex = 0;
            this.activeNode = leaf;
            return true;
        }

        let target = this.activeNode;
        if (!target || !this.nodeMap.has(target.id)) {
            target = this._preferredLeaf(this.root) || this._lastLeaf(this.root);
        }

        // If user focused a container (Super+A), insert directly inside it!
        if (target && target.type === 'container') {
            if (requested && isSplitLayout(requested) && target.layout !== requested && target.children.length === 1) {
                target.layout = requested;
                target.lastSplitLayout = requested;
            }
            const n = target.children.length;
            if (n > 0 && isSplitLayout(target.layout)) {
                const totalW = target.children.reduce((s, c) => s + c.weight, 0);
                leaf.weight = totalW / n;
            } else {
                leaf.weight = 1.0;
            }
            const insertAt = Math.min(target.children.length, target.activeChildIndex + 1);
            const finalIdx = _insertChild(target, leaf, insertAt);
            target.activeChildIndex = finalIdx;
            if (isSplitLayout(target.layout)) _normalizeWeights(target.children);
            this.activeNode = leaf;
            _markActiveChain(leaf);
            return true;
        }

        if (!target || !target.parent) {
            const idx = _insertChild(this.root, leaf, this.root.children.length);
            this.root.activeChildIndex = idx;
            _normalizeWeights(this.root.children);
            this.activeNode = leaf;
            return true;
        }

        const parent = target.parent;

        // Never auto-split inside tabbed/stacked containers (unless user explicitly pressed Super+B/V)
        let desiredSplit = requested;
        if (!desiredSplit && isSplitLayout(parent.layout) && typeof autoLayoutFn === 'function') {
            const rect = this._nodeRects.get(target.id) || this._nodeRects.get(parent.id) || this.lastWorkArea;
            const auto = autoLayoutFn(rect, target);
            if (isSplitLayout(auto) && auto !== parent.layout) {
                desiredSplit = auto;
            }
        }

        if (desiredSplit && isSplitLayout(desiredSplit)) {
            if (parent.isRoot && parent.children.length === 1 && isSplitLayout(parent.layout)) {
                parent.layout = desiredSplit;
                parent.lastSplitLayout = desiredSplit;
                leaf.weight = 1.0;
                const finalIdx = _insertChild(parent, leaf, 1);
                parent.activeChildIndex = finalIdx;
                _normalizeWeights(parent.children);
            } else {
                const container = _createContainer(desiredSplit, target.weight, false);
                this._registerNode(container);
                _replaceChild(parent, target, container);
                target.weight = 1.0;
                leaf.weight = 1.0;
                _insertChild(container, target, 0);
                _insertChild(container, leaf, 1);
                container.activeChildIndex = 1;
                const cIdx = parent.children.indexOf(container);
                if (cIdx !== -1) parent.activeChildIndex = cIdx;
            }
        } else {
            // Insert as sibling after target in parent (works for splith, splitv, tabbed, stacked)
            const n = parent.children.length;
            if (n > 0 && isSplitLayout(parent.layout)) {
                const totalW = parent.children.reduce((s, c) => s + c.weight, 0);
                leaf.weight = totalW / n;
            } else {
                leaf.weight = 1.0;
            }
            const idx = parent.children.indexOf(target);
            const finalIdx = _insertChild(parent, leaf, idx + 1);
            parent.activeChildIndex = finalIdx;
            if (isSplitLayout(parent.layout)) _normalizeWeights(parent.children);
        }

        this.activeNode = leaf;
        _markActiveChain(leaf);
        return true;
    }

    /**
     * Remove a window from the tree and collapse redundant single-child split containers.
     * Preserves tabbed/stacked containers if they still have >= 1 child? In Sway, removing
     * leaves down to 1 child inside a non-root tabbed/stacked keeps it until user toggles,
     * unless 0 children remain.
     */
    remove(win) {
        const leaf = this.leafMap.get(win);
        if (!leaf) return false;

        this.leafMap.delete(win);
        this._unregisterNode(leaf);

        const parent = leaf.parent;
        let nextActive = null;

        if (parent) {
            const idx = parent.children.indexOf(leaf);
            if (idx !== -1) {
                const neighbor = parent.children[idx + 1] || parent.children[idx - 1] || null;
                if (neighbor) {
                    nextActive = idx + 1 < parent.children.length
                        ? this._preferredLeaf(neighbor)
                        : this._lastLeaf(neighbor);
                }
                parent.children.splice(idx, 1);
                if (parent.activeChildIndex >= parent.children.length) {
                    parent.activeChildIndex = Math.max(0, parent.children.length - 1);
                } else if (idx < parent.activeChildIndex) {
                    parent.activeChildIndex = Math.max(0, parent.activeChildIndex - 1);
                }
            }
            leaf.parent = null;
            this._collapseUpwards(parent);
        }

        if (this.activeNode === leaf || (this.activeNode && !this.nodeMap.has(this.activeNode.id))) {
            if (nextActive && this.leafMap.has(nextActive.window)) {
                this.activeNode = nextActive;
                _markActiveChain(nextActive);
            } else {
                const fallback = this._preferredLeaf(this.root);
                this.activeNode = fallback;
                if (fallback) _markActiveChain(fallback);
            }
        }

        return true;
    }

    _collapseUpwards(container) {
        let cur = container;
        while (cur) {
            if (cur.isRoot) {
                while (cur.children.length === 1 && cur.children[0].type === 'container') {
                    const only = cur.children[0];
                    cur.layout = only.layout;
                    cur.lastSplitLayout = only.lastSplitLayout;
                    cur.children = only.children;
                    cur.activeChildIndex = only.activeChildIndex;
                    for (let i = 0; i < cur.children.length; i++) {
                        cur.children[i].parent = cur;
                    }
                    only.parent = null;
                    only.children = [];
                    this._unregisterNode(only);
                }
                if (cur.children.length > 0) {
                    _clampActiveIndex(cur);
                    if (isSplitLayout(cur.layout)) _normalizeWeights(cur.children);
                } else {
                    cur.layout = this.defaultLayout;
                    cur.lastSplitLayout = this.defaultLayout;
                    cur.activeChildIndex = 0;
                }
                return;
            }

            const parent = cur.parent;
            if (!parent) return;

            if (cur.children.length === 0) {
                const idx = parent.children.indexOf(cur);
                if (idx !== -1) parent.children.splice(idx, 1);
                _clampActiveIndex(parent);
                cur.parent = null;
                this._unregisterNode(cur);
                cur = parent;
            } else if (cur.children.length === 1 && isSplitLayout(cur.layout)) {
                const only = cur.children[0];
                const wasActive = (this.activeNode === cur);
                _replaceChild(parent, cur, only);
                cur.children = [];
                this._unregisterNode(cur);
                if (wasActive) this.activeNode = only;
                cur = parent;
            } else {
                _clampActiveIndex(cur);
                if (isSplitLayout(cur.layout)) _normalizeWeights(cur.children);
                cur = parent;
            }
        }
    }

    /**
     * Cycle active child inside a specific tabbed/stacked container by index.
     */
    selectContainerChild(containerId, childIndex) {
        const container = this.nodeMap.get(containerId);
        if (!container || container.type !== 'container') return null;
        if (childIndex < 0 || childIndex >= container.children.length) return null;
        container.activeChildIndex = childIndex;
        const chosen = container.children[childIndex];
        const leaf = this._preferredLeaf(chosen);
        if (leaf) {
            this.activeNode = leaf;
            _markActiveChain(leaf);
            return leaf.window;
        }
        return null;
    }

    /**
     * Compute complete layout state including visible window rects, hidden leaves,
     * tabbed/stacked container header metadata, and draggable split dividers.
     */
    computeLayout(workArea, opts = {}) {
        const innerGap = Math.max(0, Math.round(opts.innerGap !== undefined ? opts.innerGap : 6));
        const outerGap = Math.max(0, Math.round(opts.outerGap !== undefined ? opts.outerGap : 0));
        const tabBarHeight = Math.max(16, Math.round(opts.tabBarHeight !== undefined ? opts.tabBarHeight : 24));
        const stackRowHeight = Math.max(16, Math.round(opts.stackRowHeight !== undefined ? opts.stackRowHeight : 22));
        const smartGaps = opts.smartGaps !== undefined ? !!opts.smartGaps : true;
        const titleFn = typeof opts.titleFn === 'function' ? opts.titleFn : (w => String(w));
        const urgentFn = typeof opts.urgentFn === 'function' ? opts.urgentFn : (() => false);

        const visibleRects = [];
        const hiddenLeaves = [];
        const containerHeaders = [];
        const dividers = [];

        if (!workArea || this.root.children.length === 0) {
            return {
                visibleRects,
                hiddenLeaves,
                containerHeaders,
                dividers,
                effectiveInnerGap: innerGap,
                effectiveOuterGap: outerGap,
                visibleCount: 0
            };
        }

        this.lastWorkArea = {
            x: workArea.x,
            y: workArea.y,
            width: workArea.width,
            height: workArea.height
        };

        const visibleLeafCount = this._countVisibleLeaves(this.root);
        const effInner = (smartGaps && visibleLeafCount <= 1) ? 0 : innerGap;
        const effOuter = (smartGaps && visibleLeafCount <= 1) ? 0 : outerGap;

        const startRect = {
            x: Math.round(workArea.x + effOuter),
            y: Math.round(workArea.y + effOuter),
            width: Math.max(1, Math.round(workArea.width - 2 * effOuter)),
            height: Math.max(1, Math.round(workArea.height - 2 * effOuter))
        };

        this._nodeRects.clear();
        this._layoutNode(this.root, startRect, {
            innerGap: effInner,
            tabBarHeight,
            stackRowHeight,
            titleFn,
            urgentFn,
            visibleRects,
            hiddenLeaves,
            containerHeaders,
            dividers,
            insideHidden: false
        });

        return {
            visibleRects,
            hiddenLeaves,
            containerHeaders,
            dividers,
            effectiveInnerGap: effInner,
            effectiveOuterGap: effOuter,
            visibleCount: visibleRects.length
        };
    }

    _countVisibleLeaves(node) {
        if (!node) return 0;
        if (node.type === 'leaf') return 1;
        if (node.children.length === 0) return 0;
        if (isGroupedLayout(node.layout)) {
            _clampActiveIndex(node);
            return this._countVisibleLeaves(node.children[node.activeChildIndex]);
        }
        let sum = 0;
        for (let i = 0; i < node.children.length; i++) {
            sum += this._countVisibleLeaves(node.children[i]);
        }
        return sum;
    }

    _nodeLabel(node, titleFn) {
        if (node.type === 'leaf') return titleFn(node.window);
        const pref = this._preferredLeaf(node);
        const tag = node.layout === LAYOUT_TABBED ? 'T'
            : node.layout === LAYOUT_STACKED ? 'S'
                : node.layout === LAYOUT_SPLITV ? 'V' : 'H';
        const inner = pref ? titleFn(pref.window) : '';
        return `${tag}[${node.children.length}] ${inner}`;
    }

    _nodeUrgent(node, urgentFn) {
        if (node.type === 'leaf') return !!urgentFn(node.window);
        for (let i = 0; i < node.children.length; i++) {
            if (this._nodeUrgent(node.children[i], urgentFn)) return true;
        }
        return false;
    }

    _layoutNode(node, rect, ctx) {
        if (!node) return;
        this._nodeRects.set(node.id, {
            x: rect.x,
            y: rect.y,
            width: rect.width,
            height: rect.height
        });

        if (node.type === 'leaf') {
            if (ctx.insideHidden) {
                ctx.hiddenLeaves.push(node);
            } else {
                ctx.visibleRects.push({
                    node,
                    window: node.window,
                    x: rect.x,
                    y: rect.y,
                    width: Math.max(1, rect.width),
                    height: Math.max(1, rect.height)
                });
            }
            return;
        }

        const n = node.children.length;
        if (n === 0) return;

        // Grouped containers: tabbed / stacked
        if (isGroupedLayout(node.layout)) {
            _clampActiveIndex(node);
            const activeIdx = node.activeChildIndex;

            if (ctx.insideHidden) {
                for (let i = 0; i < n; i++) {
                    this._layoutNode(node.children[i], rect, ctx);
                }
                return;
            }

            const headerH = node.layout === LAYOUT_TABBED
                ? ctx.tabBarHeight
                : ctx.stackRowHeight * n;
            const clampedHeaderH = Math.min(headerH, Math.max(0, rect.height - 40));

            const items = [];
            for (let i = 0; i < n; i++) {
                const ch = node.children[i];
                const prefLeaf = this._preferredLeaf(ch);
                items.push({
                    index: i,
                    nodeId: ch.id,
                    window: prefLeaf ? prefLeaf.window : null,
                    title: this._nodeLabel(ch, ctx.titleFn),
                    isActive: i === activeIdx,
                    isUrgent: this._nodeUrgent(ch, ctx.urgentFn)
                });
            }

            ctx.containerHeaders.push({
                containerId: node.id,
                layout: node.layout,
                x: rect.x,
                y: rect.y,
                width: rect.width,
                height: clampedHeaderH,
                rowHeight: node.layout === LAYOUT_TABBED ? clampedHeaderH : ctx.stackRowHeight,
                activeIndex: activeIdx,
                items
            });

            const contentRect = {
                x: rect.x,
                y: rect.y + clampedHeaderH,
                width: Math.max(1, rect.width),
                height: Math.max(1, rect.height - clampedHeaderH)
            };

            for (let i = 0; i < n; i++) {
                if (i === activeIdx) {
                    this._layoutNode(node.children[i], contentRect, ctx);
                } else {
                    const prev = ctx.insideHidden;
                    ctx.insideHidden = true;
                    this._layoutNode(node.children[i], contentRect, ctx);
                    ctx.insideHidden = prev;
                }
            }
            return;
        }

        // Single child inside split container
        if (n === 1) {
            this._layoutNode(node.children[0], rect, ctx);
            return;
        }

        // Split container: splith / splitv
        const isH = node.layout === LAYOUT_SPLITH;
        const totalSize = isH ? rect.width : rect.height;
        const totalGap = ctx.innerGap * (n - 1);
        const avail = Math.max(n, totalSize - totalGap);

        let totalWeight = 0;
        for (let i = 0; i < n; i++) {
            totalWeight += node.children[i].weight > 0 ? node.children[i].weight : 1.0;
        }
        if (totalWeight <= 0) totalWeight = n;

        let cursor = isH ? rect.x : rect.y;
        let used = 0;

        for (let i = 0; i < n; i++) {
            const child = node.children[i];
            const w = child.weight > 0 ? child.weight : 1.0;
            let size;
            if (i === n - 1) {
                size = Math.max(1, avail - used);
            } else {
                size = Math.max(1, Math.round((w / totalWeight) * avail));
                const maxForChild = Math.max(1, avail - used - (n - 1 - i));
                if (size > maxForChild) size = maxForChild;
            }
            used += size;

            const childRect = isH
                ? { x: cursor, y: rect.y, width: size, height: rect.height }
                : { x: rect.x, y: cursor, width: rect.width, height: size };

            this._layoutNode(child, childRect, ctx);

            if (!ctx.insideHidden && i < n - 1) {
                const handleThickness = Math.max(6, ctx.innerGap);
                const gapCenter = cursor + size + ctx.innerGap / 2;
                ctx.dividers.push({
                    containerId: node.id,
                    dividerIndex: i,
                    orientation: node.layout,
                    containerSpanPx: avail,
                    x: isH ? Math.round(gapCenter - handleThickness / 2) : rect.x,
                    y: isH ? rect.y : Math.round(gapCenter - handleThickness / 2),
                    width: isH ? handleThickness : rect.width,
                    height: isH ? rect.height : handleThickness
                });
            }

            cursor += size + ctx.innerGap;
        }
    }

    /**
     * Find next window in `direction` ('left'|'right'|'up'|'down').
     * Respects tabbed (left/right) and stacked (up/down) cycling before escaping,
     * matching Sway's real focus navigation.
     */
    findNeighbor(win, direction, workArea = null, opts = {}) {
        const area = workArea || this.lastWorkArea;
        if (!area) return null;

        const leaf = this.leafMap.get(win) || this.getActiveLeaf();
        if (!leaf) return null;

        // 1. Check enclosing tabbed / stacked containers along the matching axis
        const step = (direction === 'left' || direction === 'up') ? -1 : 1;
        const axisLayout = (direction === 'left' || direction === 'right')
            ? LAYOUT_TABBED : LAYOUT_STACKED;

        let branch = leaf;
        let anc = leaf.parent;
        while (anc) {
            if (anc.layout === axisLayout && anc.children.length > 1) {
                const idx = anc.children.indexOf(branch);
                const targetIdx = idx + step;
                if (targetIdx >= 0 && targetIdx < anc.children.length) {
                    anc.activeChildIndex = targetIdx;
                    const chosen = this._preferredLeaf(anc.children[targetIdx]);
                    if (chosen) {
                        this.activeNode = chosen;
                        _markActiveChain(chosen);
                        return chosen.window;
                    }
                }
            }
            branch = anc;
            anc = anc.parent;
        }

        // 2. Spatial search across visible layout rects
        const layoutResult = this.computeLayout(area, opts);
        const visible = layoutResult.visibleRects;
        if (visible.length > 1) {
            const cur = visible.find(item => item.window === win);
            if (cur) {
                const target = this._spatialPick(cur, visible, direction);
                if (target) return target;
            }
        }

        // 3. Optional wrapping inside innermost matching grouped container (Sway focus_wrapping)
        if (opts.focusWrapping) {
            let wrapBranch = leaf;
            let wrapAnc = leaf.parent;
            while (wrapAnc) {
                if (wrapAnc.layout === axisLayout && wrapAnc.children.length > 1) {
                    const idx = wrapAnc.children.indexOf(wrapBranch);
                    const wrappedIdx = (idx + step + wrapAnc.children.length) % wrapAnc.children.length;
                    if (wrappedIdx !== idx) {
                        wrapAnc.activeChildIndex = wrappedIdx;
                        const chosen = this._preferredLeaf(wrapAnc.children[wrappedIdx]);
                        if (chosen) {
                            this.activeNode = chosen;
                            _markActiveChain(chosen);
                            return chosen.window;
                        }
                    }
                }
                wrapBranch = wrapAnc;
                wrapAnc = wrapAnc.parent;
            }
        }

        return null;
    }

    _spatialPick(cur, candidates, direction) {
        const curCenter = _rectCenter(cur);
        const isH = direction === 'left' || direction === 'right';
        const sign = (direction === 'left' || direction === 'up') ? -1 : 1;

        let best = null;
        let bestScore = Infinity;

        for (let i = 0; i < candidates.length; i++) {
            const cand = candidates[i];
            if (cand.window === cur.window) continue;

            const candCenter = _rectCenter(cand);
            const primaryDist = isH
                ? (candCenter.x - curCenter.x) * sign
                : (candCenter.y - curCenter.y) * sign;
            if (primaryDist <= 1) continue;

            const perpDist = isH
                ? Math.abs(candCenter.y - curCenter.y)
                : Math.abs(candCenter.x - curCenter.x);
            const overlap = isH
                ? _overlap1D(cur.y, cur.y + cur.height, cand.y, cand.y + cand.height)
                : _overlap1D(cur.x, cur.x + cur.width, cand.x, cand.x + cand.width);

            let edgeDist;
            if (direction === 'right') edgeDist = cand.x - (cur.x + cur.width);
            else if (direction === 'left') edgeDist = cur.x - (cand.x + cand.width);
            else if (direction === 'down') edgeDist = cand.y - (cur.y + cur.height);
            else edgeDist = cur.y - (cand.y + cand.height);

            const clampedEdge = Math.max(0, edgeDist);
            const score = overlap > 0
                ? clampedEdge * 10 + perpDist * 0.5
                : 1000000 + clampedEdge * 10 + perpDist * 5;

            if (score < bestScore) {
                bestScore = score;
                best = cand.window;
            }
        }

        return best;
    }

    /**
     * Move/swap a window inside the tree (Sway `move left/down/up/right`).
     * Supports reordering inside tabbed/stacked containers before exiting.
     */
    moveLeaf(win, direction) {
        const leaf = this.leafMap.get(win);
        if (!leaf || !leaf.parent || this.leafMap.size <= 1) return false;

        const isH = direction === 'left' || direction === 'right';
        const axis = isH ? LAYOUT_SPLITH : LAYOUT_SPLITV;
        const groupedAxis = isH ? LAYOUT_TABBED : LAYOUT_STACKED;
        const delta = (direction === 'left' || direction === 'up') ? -1 : 1;

        const parent = leaf.parent;

        // 1. Move within immediate parent if orientation matches (splith/tabbed for H, splitv/stacked for V)
        if (parent.layout === axis || parent.layout === groupedAxis) {
            const idx = parent.children.indexOf(leaf);
            const targetIdx = idx + delta;
            if (targetIdx >= 0 && targetIdx < parent.children.length) {
                const sibling = parent.children[targetIdx];
                if (sibling.type === 'leaf') {
                    parent.children[idx] = sibling;
                    parent.children[targetIdx] = leaf;
                    parent.activeChildIndex = targetIdx;
                } else {
                    parent.children.splice(idx, 1);
                    const insertPos = delta > 0 ? 0 : sibling.children.length;
                    leaf.weight = 1.0;
                    const pos = _insertChild(sibling, leaf, insertPos);
                    sibling.activeChildIndex = pos;
                    if (isSplitLayout(sibling.layout)) _normalizeWeights(sibling.children);
                    this._collapseUpwards(parent);
                }
                this.activeNode = leaf;
                _markActiveChain(leaf);
                return true;
            }
        }

        // 2. Climb ancestors to step out onto a matching ancestor container
        let branch = leaf;
        let anc = leaf.parent;
        while (anc) {
            if (anc.layout === axis || anc.layout === groupedAxis) {
                const bIdx = anc.children.indexOf(branch);
                const canStep = (delta > 0 && bIdx < anc.children.length - 1) || (delta < 0 && bIdx > 0);
                if (canStep) {
                    const oldParent = leaf.parent;
                    const oldIdx = oldParent.children.indexOf(leaf);
                    if (oldIdx !== -1) oldParent.children.splice(oldIdx, 1);
                    leaf.parent = null;

                    let anchor = branch;
                    if (oldParent === branch && oldParent.children.length === 1 && isSplitLayout(oldParent.layout)) {
                        anchor = oldParent.children[0];
                    }
                    this._collapseUpwards(oldParent);

                    const newBIdx = anc.children.indexOf(anchor);
                    const finalIdx = newBIdx !== -1
                        ? (delta > 0 ? newBIdx + 1 : newBIdx)
                        : Math.max(0, Math.min(anc.children.length, delta > 0 ? bIdx + 1 : bIdx));

                    leaf.weight = 1.0;
                    const placed = _insertChild(anc, leaf, finalIdx);
                    anc.activeChildIndex = placed;
                    if (isSplitLayout(anc.layout)) _normalizeWeights(anc.children);
                    this.activeNode = leaf;
                    _markActiveChain(leaf);
                    return true;
                }
            }
            branch = anc;
            anc = anc.parent;
        }

        // 3. Wrap root to pull window to an outer edge on the perpendicular axis
        if (this.root.layout !== axis && this.root.layout !== groupedAxis && this.root.children.length > 1) {
            const oldParent = leaf.parent;
            const oldIdx = oldParent.children.indexOf(leaf);
            if (oldIdx !== -1) oldParent.children.splice(oldIdx, 1);
            leaf.parent = null;
            this._collapseUpwards(oldParent);

            const inner = _createContainer(this.root.layout, 1.0, false);
            inner.lastSplitLayout = this.root.lastSplitLayout;
            inner.children = this.root.children;
            inner.activeChildIndex = this.root.activeChildIndex;
            for (let i = 0; i < inner.children.length; i++) {
                inner.children[i].parent = inner;
            }
            this._registerNode(inner);
            if (isSplitLayout(inner.layout)) _normalizeWeights(inner.children);

            this.root.layout = axis;
            this.root.lastSplitLayout = axis;
            this.root.children = [];
            leaf.weight = 1.0;
            if (delta < 0) {
                _insertChild(this.root, leaf, 0);
                _insertChild(this.root, inner, 1);
                this.root.activeChildIndex = 0;
            } else {
                _insertChild(this.root, inner, 0);
                _insertChild(this.root, leaf, 1);
                this.root.activeChildIndex = 1;
            }
            this.activeNode = leaf;
            _markActiveChain(leaf);
            return true;
        }

        return false;
    }

    /**
     * Resize container/leaf by exact pixel delta (default 10px in Sway resize mode).
     * Directions follow Sway's resize mode:
     *   - left / h: shrink width
     *   - right / l: grow width
     *   - up / k: shrink height
     *   - down / j: grow height
     */
    resizeByPx(win, direction, deltaPx = 10, workArea = null, minPanePx = 60) {
        const startNode = (this.activeNode && this.activeNode.type === 'container' && !this.activeNode.isRoot)
            ? this.activeNode
            : (win ? this.leafMap.get(win) : this.getActiveLeaf());
        if (!startNode) return false;

        const isH = direction === 'left' || direction === 'right';
        const axis = isH ? LAYOUT_SPLITH : LAYOUT_SPLITV;
        // grow (+1) for right/down, shrink (-1) for left/up
        const growSign = (direction === 'right' || direction === 'down') ? 1 : -1;

        let node = startNode;
        while (node && node.parent) {
            const parent = node.parent;
            if (parent.layout === axis && parent.children.length > 1) {
                const children = parent.children;
                const idx = children.indexOf(node);
                if (idx === -1) return false;

                // Choose neighbor sibling to trade size with (prefer next sibling; if last, use previous)
                const siblingIdx = idx < children.length - 1 ? idx + 1 : idx - 1;
                const targetChild = children[idx];
                const siblingChild = children[siblingIdx];

                const pRect = this._nodeRects.get(parent.id) || workArea || this.lastWorkArea;
                const spanPx = pRect ? Math.max(100, isH ? pRect.width : pRect.height) : 1000;

                let totalWeight = 0;
                for (let i = 0; i < children.length; i++) totalWeight += children[i].weight;
                if (totalWeight <= 0) return false;

                const weightDelta = (Math.abs(deltaPx) / spanPx) * totalWeight * growSign;
                const minWeight = Math.max(
                    totalWeight * 0.04,
                    (Math.max(30, minPanePx) / spanPx) * totalWeight
                );

                let newTarget = targetChild.weight + weightDelta;
                let newSibling = siblingChild.weight - weightDelta;

                if (newTarget < minWeight) {
                    const diff = minWeight - newTarget;
                    newTarget = minWeight;
                    newSibling -= diff;
                } else if (newSibling < minWeight) {
                    const diff = minWeight - newSibling;
                    newSibling = minWeight;
                    newTarget -= diff;
                }

                if (Math.abs(newTarget - targetChild.weight) < 1e-6) return false;

                targetChild.weight = newTarget;
                siblingChild.weight = newSibling;
                _normalizeWeights(children);
                return true;
            }
            node = parent;
        }

        return false;
    }

    /**
     * Direct mouse divider drag resizing between children[dividerIndex] and children[dividerIndex+1].
     */
    resizeDividerByPx(containerId, dividerIndex, deltaPx, containerSpanPx, minPanePx = 60) {
        const container = this.nodeMap.get(containerId);
        if (!container || container.type !== 'container' || !isSplitLayout(container.layout)) {
            return false;
        }
        const children = container.children;
        if (dividerIndex < 0 || dividerIndex >= children.length - 1) return false;

        let totalWeight = 0;
        for (let i = 0; i < children.length; i++) totalWeight += children[i].weight;
        if (totalWeight <= 0) return false;

        const span = Math.max(100, containerSpanPx || 1000);
        const weightDelta = (deltaPx / span) * totalWeight;
        const minWeight = Math.max(totalWeight * 0.04, (Math.max(30, minPanePx) / span) * totalWeight);

        const left = children[dividerIndex];
        const right = children[dividerIndex + 1];

        let newLeft = left.weight + weightDelta;
        let newRight = right.weight - weightDelta;

        if (newLeft < minWeight) {
            const diff = minWeight - newLeft;
            newLeft = minWeight;
            newRight -= diff;
        } else if (newRight < minWeight) {
            const diff = minWeight - newRight;
            newRight = minWeight;
            newLeft -= diff;
        }

        if (Math.abs(newLeft - left.weight) < 1e-6) return false;
        left.weight = newLeft;
        right.weight = newRight;
        _normalizeWeights(children);
        return true;
    }

    /**
     * Swap two leaf windows' positions in the tree (used for mouse drag-swap on tiled windows).
     */
    swapWindows(winA, winB) {
        const leafA = this.leafMap.get(winA);
        const leafB = this.leafMap.get(winB);
        if (!leafA || !leafB || leafA === leafB) return false;

        const tmp = leafA.window;
        leafA.window = leafB.window;
        leafB.window = tmp;

        this.leafMap.set(leafA.window, leafA);
        this.leafMap.set(leafB.window, leafB);
        return true;
    }

    /**
     * Top-level container switching (Ubuntu Sway `switch-top-level.py` / Super+[ and Super+]).
     */
    switchTopLevel(delta = 1) {
        if (this.root.children.length <= 1) return null;
        _clampActiveIndex(this.root);
        const n = this.root.children.length;
        const nextIdx = (this.root.activeChildIndex + delta + n) % n;
        this.root.activeChildIndex = nextIdx;
        const target = this.root.children[nextIdx];
        const leaf = this._preferredLeaf(target);
        if (leaf) {
            this.activeNode = leaf;
            _markActiveChain(leaf);
            return leaf.window;
        }
        return null;
    }

    toDebugString(labelFn = w => String(w), node = this.root, indent = 0) {
        const pad = '  '.repeat(indent);
        if (!node) return '';
        if (node.type === 'leaf') {
            const mark = node === this.activeNode ? '*' : '';
            return `${pad}${mark}Leaf(${labelFn(node.window)}, w=${node.weight.toFixed(2)})`;
        }
        const mark = node === this.activeNode ? '*' : '';
        const lines = [
            `${pad}${mark}Container[${node.layout}${node.isRoot ? ',root' : ''}, active=${node.activeChildIndex}, w=${node.weight.toFixed(2)}]`
        ];
        for (let i = 0; i < node.children.length; i++) {
            lines.push(this.toDebugString(labelFn, node.children[i], indent + 1));
        }
        return lines.join('\n');
    }
};
