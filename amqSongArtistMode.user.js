// ==UserScript==
// @name               AMQ Song Artist Mode
// @namespace          http://tampermonkey.net/
// @version            2.8
// @description        Makes you able to play song/artist with other people who have this script installed
// @author             Liferoge
// @match              https://animemusicquiz.com/*
// @resource           songDb https://files.catbox.moe/ipxfxz.json
// @resource           artistBaseDb https://github.com/Liferoge/my-scripts/raw/refs/heads/main/databases/groupversion.json
// @resource           charactersDb https://raw.githubusercontent.com/Liferoge/my-scripts/refs/heads/main/databases/characters_novo.json
// @resource           groupDb https://github.com/Liferoge/my-scripts/raw/refs/heads/main/databases/groups.json
// @resource           seiyuusDb https://raw.githubusercontent.com/Liferoge/my-scripts/refs/heads/main/databases/seiyuus.json
// @grant              GM_getResourceText
// @grant              GM_getValue
// @grant              GM_setValue
// @grant              unsafeWindow
// @downloadURL        https://raw.githubusercontent.com/Liferoge/my-scripts/refs/heads/main/amqSongArtistMode.user.js
// @updateURL          https://raw.githubusercontent.com/Liferoge/my-scripts/refs/heads/main/amqSongArtistMode.user.js
// @require            https://github.com/Liferoge/my-scripts/raw/refs/heads/main/databases/emojiHelper.js
// ==/UserScript==

(() => {
    const SCRIPT_VERSION =
          (typeof GM_info !== "undefined" && GM_info.script?.version) ||
          "0.0.0";

    // =========================
    // S/A STANDINGS (layout do amqSA_Itzame)
    // =========================
    const SA_SCOREBOARD_ID = "sam-standings";
    const SA_SCOREBOARD_ENTRIES_ID = "sam-standings-entries";
    const SA_SCOREBOARD_GAP_PX = 12;
    let enableScript = false, saScoreboardResizeObserver = null,
        saObservedScoreboardEl = null, saPositionRafId = null, saOrigElements = null;
    const saRowCache = new Map();
const ROUND_STATE_CLASSES = ["rightAnswer", "wrongAnswer", "correct", "incorrect"];
const PAD_PROPS = ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"];
const MARGIN_PROPS = ["marginTop", "marginRight", "marginBottom", "marginLeft"];
const FONT_PROPS = ["fontFamily", "fontSize", "fontStyle", "lineHeight", "letterSpacing"];
const CELL_TEXT_PROPS = [...FONT_PROPS, ...PAD_PROPS, ...MARGIN_PROPS, "minWidth"];
const ENTRIES_STYLE_PROPS = [
    ...PAD_PROPS,
    ...MARGIN_PROPS,
    "overflowY",
    "color",
    "fontFamily",
    "fontSize",
    "textAlign",
    "lineHeight",
];
const SUBTREE_STYLE_PROPS = [
    "backgroundColor",
    "color",
    ...FONT_PROPS,
    "fontWeight",
    "textAlign",
    "textShadow",
    ...PAD_PROPS,
    ...MARGIN_PROPS,
    "borderRadius",
    "borderBottom",
    "overflowY",
    "display",
    "flexDirection",
    "alignItems",
    "justifyContent",
];
const SHELL_STYLE_PROPS = [
    "backgroundColor",
    "backgroundImage",
    "borderRadius",
    "borderTop",
    "borderRight",
    "borderBottom",
    "borderLeft",
    "boxShadow",
    ...PAD_PROPS,
    "color",
    "fontFamily",
    "fontSize",
    "textShadow",
    "textAlign",
    "zIndex",
    "overflowX",
    "overflowY",
];
const ROW_STYLE_PROPS = [
    "display",
    "alignItems",
    "justifyContent",
    "gap",
    ...PAD_PROPS,
    ...MARGIN_PROPS,
    "lineHeight",
    "backgroundColor",
    "borderBottom",
    "textAlign",
    "fontFamily",
    "fontSize",
];

function clearStyleProps(el, props) {
    for (const prop of props) {
        el.style.removeProperty(prop);
    }
}

function copyComputedStyles(src, dest, props) {
    const cs = window.getComputedStyle(src);
    for (const prop of props) {
        if (cs[prop]) {
            dest.style[prop] = cs[prop];
        }
    }
    return cs;
}

function getOriginalScoreboardElements() {
    const quiz = unsafeWindow.quiz;
    if (!quiz?.scoreboard?.playerEntries) {
        saOrigElements = null;
        return null;
    }

    const entryEls = [];
    for (const entryId in quiz.scoreboard.playerEntries) {
        const el = quiz.scoreboard.playerEntries[entryId]?.$entry?.[0];
        if (el && el.isConnected) {
            entryEls.push(el);
        }
    }
    if (entryEls.length === 0) {
        saOrigElements = null;
        return null;
    }

    // Reuse cached references while all current player rows remain inside the same container
    if (
        saOrigElements?.origContainerEl?.isConnected &&
        saOrigElements?.entriesContainerEl?.isConnected &&
        saOrigElements.origContainerEl.contains(saOrigElements.entriesContainerEl) &&
        entryEls.every((el) => saOrigElements.entriesContainerEl.contains(el))
    ) {
        return saOrigElements;
    }

    // Nearest common ancestor holding all player rows
    let entriesContainerEl = entryEls[0].parentElement;
    while (entriesContainerEl && !entryEls.every((el) => entriesContainerEl.contains(el))) {
        entriesContainerEl = entriesContainerEl.parentElement;
    }
    if (!entriesContainerEl) {
        saOrigElements = null;
        return null;
    }

    const isTransparent = (color) => !color || color === "transparent" || color === "rgba(0, 0, 0, 0)";
    const containsStandingsLabel = (el) => {
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            if (node.textContent?.trim().toLowerCase() === "standings") {
                return true;
            }
        }
        return false;
    };
    const isUnsafeRoot = (el) =>
        !el ||
        el === document.body ||
        el === document.documentElement ||
        Boolean(el.querySelector?.("#qpAnswerInputContainer, video"));

    let origContainerEl = null;
    const knownContainer = document.getElementById("qpStandingContainer");
    if (knownContainer && knownContainer.contains(entriesContainerEl) && !isUnsafeRoot(knownContainer)) {
        const cs = window.getComputedStyle(knownContainer);
        if (!isTransparent(cs.backgroundColor) || cs.boxShadow !== "none") {
            origContainerEl = knownContainer;
        }
    }

    if (!origContainerEl) {
        let curr = entriesContainerEl;
        let bgFallback = null;
        for (let depth = 0; depth < 5 && curr && !isUnsafeRoot(curr); depth++) {
            const cs = window.getComputedStyle(curr);
            const hasCardBg = !isTransparent(cs.backgroundColor) || cs.boxShadow !== "none";
            if (hasCardBg && !bgFallback) {
                bgFallback = curr;
            }
            if (hasCardBg && containsStandingsLabel(curr)) {
                origContainerEl = curr;
                break;
            }
            curr = curr.parentElement;
        }
        origContainerEl = origContainerEl || bgFallback || knownContainer || entriesContainerEl;
    }

    saOrigElements = { origContainerEl, entriesContainerEl };
    return saOrigElements;
}

function getNodePath(root, target) {
    if (!root || !target || !root.contains(target)) {
        return null;
    }
    const path = [];
    let curr = target;
    while (curr && curr !== root) {
        const parent = curr.parentElement;
        if (!parent) {
            return null;
        }
        path.unshift(Array.prototype.indexOf.call(parent.children, curr));
        curr = parent;
    }
    return curr === root ? path : null;
}

function followNodePath(root, path) {
    if (!root || !path) {
        return null;
    }
    let curr = root;
    for (const idx of path) {
        curr = curr?.children?.[idx];
        if (!curr) {
            return null;
        }
    }
    return curr;
}

function copySubtreeIdStyles(origRoot, cloneRoot, skipEl) {
    const origChildren = origRoot.children;
    const cloneChildren = cloneRoot.children;
    for (let i = 0; i < Math.min(origChildren.length, cloneChildren.length); i++) {
        const origChild = origChildren[i];
        const cloneChild = cloneChildren[i];
        if (cloneChild === skipEl) {
            continue;
        }
        if (origChild.id) {
            const cs = copyComputedStyles(origChild, cloneChild, SUBTREE_STYLE_PROPS);
            if (cs.maxHeight && cs.maxHeight !== "none") {
                cloneChild.style.maxHeight = cs.maxHeight;
            }
        }
        copySubtreeIdStyles(origChild, cloneChild, skipEl);
    }
}

function buildSaScoreboardShell(origContainerEl, entriesContainerEl) {
    const shell = document.createElement("div");
    shell.id = SA_SCOREBOARD_ID;
    shell.className = "sa-scoreboard-container";

    const shellCs = copyComputedStyles(origContainerEl, shell, SHELL_STYLE_PROPS);
    if (shellCs.maxHeight && shellCs.maxHeight !== "none") {
        shell.style.maxHeight = shellCs.maxHeight;
    }
    shell.style.display = "flex";
    shell.style.flexDirection = "column";
    shell.style.height = "auto";
    shell.style.minHeight = "0";
    shell.style.boxSizing = "border-box";

    // Find and clone ONLY the header element (no team wrappers or intermediate entry containers)
    let origHeaderEl = null;
    const walker = document.createTreeWalker(origContainerEl, NodeFilter.SHOW_TEXT);
    let textNode;
    while ((textNode = walker.nextNode())) {
        if (textNode.textContent?.trim().toLowerCase() === "standings") {
            let candidate = textNode.parentElement;
            while (
                candidate &&
                candidate !== origContainerEl &&
                window.getComputedStyle(candidate).display === "inline"
            ) {
                candidate = candidate.parentElement;
            }
            if (candidate && candidate !== origContainerEl) {
                origHeaderEl = candidate;
            }
            break;
        }
    }

    if (origHeaderEl) {
        const headerClone = origHeaderEl.cloneNode(true);
        copySubtreeIdStyles(origHeaderEl, headerClone, null);
        copyComputedStyles(origHeaderEl, headerClone, SUBTREE_STYLE_PROPS);
        headerClone.style.flexShrink = "0";
        headerClone.removeAttribute("id");
        headerClone.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
        clearStyleProps(headerClone, ["top", "right", "bottom", "left", "height"]);
        headerClone.style.position = "static";
        headerClone.style.transform = "none";
        headerClone.dataset.saHeader = "1";

        const headerWalker = document.createTreeWalker(headerClone, NodeFilter.SHOW_TEXT);
        let hNode;
        while ((hNode = headerWalker.nextNode())) {
            if (hNode.textContent?.trim().toLowerCase() === "standings") {
                hNode.textContent = hNode.textContent.replace(/standings/i, "S/A Standings");
                break;
            }
        }
        shell.appendChild(headerClone);
    } else {
        const header = document.createElement("div");
        header.className = "sa-scoreboard-fallback-header";
        header.dataset.saHeader = "1";
        header.textContent = "S/A Standings";
        shell.appendChild(header);
    }

    const saEntriesEl = document.createElement("div");
    saEntriesEl.id = SA_SCOREBOARD_ENTRIES_ID;
    saEntriesEl.className = "sa-scoreboard-entries";
    const entriesCs = copyComputedStyles(entriesContainerEl, saEntriesEl, ENTRIES_STYLE_PROPS);
    const shellPadBottom = Number.parseFloat(shellCs.paddingBottom) || 0;
    const entriesPadBottom = Number.parseFloat(entriesCs.paddingBottom) || 0;
    if (shellPadBottom + entriesPadBottom < 4) {
        saEntriesEl.style.paddingBottom = "6px";
    }
    if (entriesCs.maxHeight && entriesCs.maxHeight !== "none") {
        saEntriesEl.style.maxHeight = entriesCs.maxHeight;
    }
    saEntriesEl.style.display = "flex";
    saEntriesEl.style.flexDirection = "column";
    saEntriesEl.style.position = "relative";
    saEntriesEl.style.height = "auto";
    saEntriesEl.style.minHeight = "0";
    shell.appendChild(saEntriesEl);

    return shell;
}

function findOriginalRowParts(entry, origEntryEl) {
    const nameEl =
        entry?.$name?.[0] && origEntryEl.contains(entry.$name[0])
            ? entry.$name[0]
            : origEntryEl.querySelector(".qpsPlayerName");

    let scoreEl =
        entry?.$score?.[0] && origEntryEl.contains(entry.$score[0])
            ? entry.$score[0]
            : origEntryEl.querySelector(".qpsPlayerScore, .qpsPlayerPoints");

    if (!scoreEl) {
        for (const el of origEntryEl.querySelectorAll("[data-content], [data-original-title], [title]")) {
            const hint = `${el.getAttribute("data-content") || ""} ${el.getAttribute("data-original-title") || ""} ${el.getAttribute("title") || ""}`
                .trim()
                .toLowerCase();
            if (hint === "points" || hint.includes("points")) {
                scoreEl = el;
                break;
            }
        }
    }

    let rankEl =
        (entry?.$rank?.[0] && origEntryEl.contains(entry.$rank[0]) ? entry.$rank[0] : null) ||
        (entry?.$position?.[0] && origEntryEl.contains(entry.$position[0]) ? entry.$position[0] : null) ||
        origEntryEl.querySelector(".qpsPlayerRank, .qpsPlayerPosition");

    // Fallback by visual leaf order before the name: [Rank] [Points] ([extra script cols...]) [Name]
    if ((!rankEl || !scoreEl) && nameEl) {
        const leaves = [];
        origEntryEl.querySelectorAll("*").forEach((el) => {
            if (
                el.children.length === 0 &&
                el !== nameEl &&
                (el.compareDocumentPosition(nameEl) & Node.DOCUMENT_POSITION_FOLLOWING) &&
                (el.textContent?.trim() ?? "") !== ""
            ) {
                leaves.push(el);
            }
        });
        if (!rankEl && leaves.length >= 1) {
            rankEl = leaves[0];
        }
        if (!scoreEl) {
            scoreEl = leaves.find((el) => el !== rankEl) ?? null;
        }
    }

    return { rankEl, scoreEl, nameEl };
}

function buildSaScoreboardRow({ entry, origEntryEl, name }) {
    const { rankEl: origRankEl, scoreEl: origScoreEl, nameEl: origNameEl } = findOriginalRowParts(entry, origEntryEl);
    const rankPath = getNodePath(origEntryEl, origRankEl);
    const scorePath = getNodePath(origEntryEl, origScoreEl);
    const namePath = getNodePath(origEntryEl, origNameEl);

    const rowClone = origEntryEl.cloneNode(true);
    rowClone.removeAttribute("id");
    rowClone.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
    rowClone
        .querySelectorAll("[data-toggle], [data-content], [data-original-title], [aria-describedby], [title]")
        .forEach((el) => {
            el.removeAttribute("data-toggle");
            el.removeAttribute("data-content");
            el.removeAttribute("data-original-title");
            el.removeAttribute("aria-describedby");
            el.removeAttribute("title");
        });

    const clonedRankEl = followNodePath(rowClone, rankPath);
    const clonedScoreEl = followNodePath(rowClone, scorePath);
    const clonedNameEl = followNodePath(rowClone, namePath);

    // Strip anime guess right/wrong state classes while preserving .self glow
    const hadRoundStateClass = [origEntryEl, origNameEl].some(
        (el) => el && ROUND_STATE_CLASSES.some((cls) => el.classList.contains(cls))
    );
    rowClone.classList.remove(...ROUND_STATE_CLASSES);
    clonedNameEl?.classList.remove(...ROUND_STATE_CLASSES);

    // Copy row & cell typography/spacing while unconditionally neutralizing positioning/sorting rules
    const origEntryCs = copyComputedStyles(origEntryEl, rowClone, ROW_STYLE_PROPS);
    clearStyleProps(rowClone, ["top", "right", "bottom", "left", "inset", "transform", "translate", "order"]);
    rowClone.style.position = "relative";
    rowClone.style.inset = "auto";
    rowClone.style.top = "auto";
    rowClone.style.right = "auto";
    rowClone.style.bottom = "auto";
    rowClone.style.left = "auto";
    rowClone.style.transform = "none";
    rowClone.style.translate = "none";
    rowClone.style.float = "none";
    rowClone.style.height = "auto";
    rowClone.style.width = "auto";
    rowClone.style.flexShrink = "0";
    rowClone.style.boxSizing = "border-box";
    if (origEntryCs.display === "inline") {
        rowClone.style.display = "flex";
        rowClone.style.alignItems = "center";
    }
    if (origEntryCs.height && origEntryCs.height !== "auto") {
        rowClone.style.minHeight = origEntryCs.height;
    }

    if (origRankEl && clonedRankEl) {
        copyComputedStyles(origRankEl, clonedRankEl, [...CELL_TEXT_PROPS, "color", "textShadow", "fontWeight"]);
        clonedRankEl.style.whiteSpace = "nowrap";
    }

    let scoreCs = null;
    if (origScoreEl && clonedScoreEl) {
        scoreCs = copyComputedStyles(origScoreEl, clonedScoreEl, [...CELL_TEXT_PROPS, "color", "textShadow"]);
        const innerWeightEl = origScoreEl.querySelector("b, strong") || origScoreEl;
        clonedScoreEl.style.fontWeight = window.getComputedStyle(innerWeightEl).fontWeight;
        clonedScoreEl.style.whiteSpace = "nowrap";
        
    }

    let nameCs = null;
    if (origNameEl && clonedNameEl) {
        const nameProps =
            hadRoundStateClass && !origNameEl.classList.contains("self")
                ? [...CELL_TEXT_PROPS, "fontWeight"]
                : [...CELL_TEXT_PROPS, "color", "textShadow", "fontWeight"];
        nameCs = copyComputedStyles(origNameEl, clonedNameEl, nameProps);
        clonedNameEl.style.overflow = "hidden";
        clonedNameEl.style.textOverflow = "ellipsis";
        clonedNameEl.style.whiteSpace = "nowrap";
    }

    // Ensure clean breathing room between S/A points and player name once extra columns are removed
    if (clonedScoreEl && clonedNameEl && scoreCs && nameCs) {
        const gap = (Number.parseFloat(scoreCs.marginRight) || 0) + (Number.parseFloat(nameCs.marginLeft) || 0);
        if (gap < 4) {
            clonedScoreEl.style.marginRight = "6px";
        }
    }

    // Remove extra injected text columns (e.g. cloned third-party rig counts)
    const keepSet = new Set([clonedRankEl, clonedScoreEl, clonedNameEl].filter(Boolean));
    const isProtected = (el) => {
        for (const kept of keepSet) {
            if (el.contains(kept) || kept.contains(el)) {
                return true;
            }
        }
        return false;
    };
    rowClone.querySelectorAll("*").forEach((el) => {
        if (rowClone.contains(el) && !isProtected(el) && (el.textContent?.trim() ?? "") !== "") {
            el.remove();
        }
    });

    return {
        origEntryEl,
        name,
        rowEl: rowClone,
        rankEl: clonedRankEl,
        scoreEl: clonedScoreEl,
    };
}

function positionSaScoreboard() {
    const saContainer = document.getElementById(SA_SCOREBOARD_ID);
    if (!saContainer) {
        return;
    }

    const found = getOriginalScoreboardElements();
    if (!found) {
        saContainer.style.display = "none";
        return;
    }

    const { origContainerEl } = found;
    const origCs = window.getComputedStyle(origContainerEl);
    const origRect = origContainerEl.getBoundingClientRect();
    const origVisible =
        origCs.display !== "none" &&
        origCs.visibility !== "hidden" &&
        origRect.width > 0 &&
        origRect.height > 0;

    if (!enableScript || !origVisible) {
        saContainer.style.display = "none";
        return;
    }

    saContainer.style.display = "flex";
    saContainer.style.boxSizing = "border-box";
    saContainer.style.height = "auto";
    saContainer.style.width = `${Math.round(origRect.width)}px`;
    saContainer.style.right = "auto";
    saContainer.style.bottom = "auto";
    saContainer.style.transform = "none";
    saContainer.style.translate = "none";
    saContainer.style.float = "none";
    saContainer.style.marginTop = "0";
    saContainer.style.marginRight = "0";
    saContainer.style.marginBottom = "0";
    saContainer.style.marginLeft = "0";

    const targetTop = origRect.bottom + SA_SCOREBOARD_GAP_PX;
    const targetLeft = origRect.left;

    if (origCs.position === "fixed") {
        saContainer.style.position = "fixed";
        saContainer.style.top = `${Math.round(targetTop)}px`;
        saContainer.style.left = `${Math.round(targetLeft)}px`;
    } else {
        saContainer.style.position = "absolute";
        const refEl = saContainer.offsetParent || origContainerEl.parentElement || document.body;
        const refRect = refEl.getBoundingClientRect();
        const refCs = window.getComputedStyle(refEl);
        const refTop = refRect.top + (Number.parseFloat(refCs.borderTopWidth) || 0);
        const refLeft = refRect.left + (Number.parseFloat(refCs.borderLeftWidth) || 0);

        saContainer.style.top = `${Math.round(targetTop - refTop + refEl.scrollTop)}px`;
        saContainer.style.left = `${Math.round(targetLeft - refLeft + refEl.scrollLeft)}px`;
    }

    // Cancel out any remaining offset from transformed/scaled ancestors or containing-block quirks
    const saRect = saContainer.getBoundingClientRect();
    const dx = targetLeft - saRect.left;
    const dy = targetTop - saRect.top;
    if (Math.abs(dx) > 0.5) {
        const curLeft = Number.parseFloat(saContainer.style.left) || 0;
        const scaleX = saContainer.offsetWidth > 0 ? saRect.width / saContainer.offsetWidth : 1;
        saContainer.style.left = `${Math.round(curLeft + dx / (scaleX || 1))}px`;
    }
    if (Math.abs(dy) > 0.5) {
        const curTop = Number.parseFloat(saContainer.style.top) || 0;
        const scaleY = saContainer.offsetHeight > 0 ? saRect.height / saContainer.offsetHeight : 1;
        saContainer.style.top = `${Math.round(curTop + dy / (scaleY || 1))}px`;
    }

    // Slightly scale "S/A Standings" down only if the card is too narrow to keep it on one line
    const headerEl = saContainer.querySelector("[data-sa-header='1']");
    if (headerEl) {
        if (!headerEl.dataset.saOrigFontSize) {
            headerEl.dataset.saOrigFontSize = window.getComputedStyle(headerEl).fontSize;
        }
        headerEl.style.whiteSpace = "nowrap";
        headerEl.style.fontSize = headerEl.dataset.saOrigFontSize;
        const baseSize = Number.parseFloat(headerEl.dataset.saOrigFontSize);
        if (baseSize > 10 && headerEl.clientWidth > 0 && headerEl.scrollWidth > headerEl.clientWidth) {
            const scale = Math.max(0.7, headerEl.clientWidth / headerEl.scrollWidth);
            headerEl.style.fontSize = `${Math.floor(baseSize * scale * 10) / 10}px`;
        }
    }
}

function scheduleSaScoreboardPosition() {
    if (saPositionRafId !== null) {
        return;
    }
    saPositionRafId = requestAnimationFrame(() => {
        saPositionRafId = null;
        positionSaScoreboard();
    });
}

function ensureScoreboard(shouldPosition = true) {
    const found = getOriginalScoreboardElements();
    if (!found) {
        return false;
    }

    const { origContainerEl, entriesContainerEl } = found;
    let saContainer = document.getElementById(SA_SCOREBOARD_ID);

    if (
        !saContainer ||
        !saContainer.isConnected ||
        saContainer.previousElementSibling !== origContainerEl ||
        saObservedScoreboardEl !== origContainerEl
    ) {
        saContainer?.remove();
        saRowCache.clear();
        saContainer = buildSaScoreboardShell(origContainerEl, entriesContainerEl);
        origContainerEl.after(saContainer);

        if (typeof ResizeObserver !== "undefined") {
            saScoreboardResizeObserver?.disconnect();
            saScoreboardResizeObserver = new ResizeObserver(scheduleSaScoreboardPosition);
            saScoreboardResizeObserver.observe(origContainerEl);
        }
        saObservedScoreboardEl = origContainerEl;
    }

    if (shouldPosition) {
        positionSaScoreboard();
    }
    return true;
}

function clearScoreboard() {
    if (saPositionRafId !== null) {
        cancelAnimationFrame(saPositionRafId);
        saPositionRafId = null;
    }
    document.getElementById(SA_SCOREBOARD_ID)?.remove();
    saScoreboardResizeObserver?.disconnect();
    saScoreboardResizeObserver = null;
    saObservedScoreboardEl = null;
    saOrigElements = null;
    saRowCache.clear();
}


// =========================
// PERSONAGENS (validação do amqCharacters2)
// =========================
/* --- Normalization (matching lifebot) --- */
function norm(s) {
    return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

/* Romanization normalization: collapses common Japanese romanization variants
   so different spellings validate interchangeably — e.g. souma/soma,
   saitou/saito, oohara/ohara (long vowels ou/oo/ee/aa/uu/ei/ii -> single), and
   shinon/sinon (sh -> s). Applied to BOTH the guess and the stored name so
   either side's spelling is accepted. */
function romaji(s) {
    s = String(s).toLowerCase();
    s = s.replace(/ou/g, 'o')
         .replace(/oo/g, 'o')
         .replace(/ee/g, 'e')
         .replace(/aa/g, 'a')
         .replace(/uu/g, 'u')
         .replace(/ei/g, 'e')
         .replace(/ii/g, 'i')
         .replace(/sh/g, 's');
    return s;
}
function normalizeWords(s) {
    s = String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    // Merge decorative punctuation (apostrophe/dot/period) so "c.c" -> "cc" and
    // "o'sullivan" -> "osullivan"; other punctuation still becomes a space.
    s = s.replace(/['’\.·]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    return romaji(s);
}


// Common English words that appear in character aliases (e.g. "The Hero",
// "The Captain") but also in normal English chat conversation. Treating them
// as match tokens causes constant false positives, so they're dropped from the
// token set. The remaining real-name tokens still match (typing "the hero"
// still validates on "hero"). Extend this list if more filler words misbehave.
const CHAR_STOPWORDS = new Set(['the', 'and', 'for', 'you', 'are', 'her', 'him', 'his']);
/* Character-name match tokens (CH mode). Strips apostrophes/periods (so
   "No.2" -> "no 2", not the standalone tokens "no"/"2") and keeps only
   meaningful fragments:
     - words of length >= 3, and
     - 2-letter name words (e.g. "Ai" in "Ai Kizuna", callsigns "2b"/"9s").
   Single isolated letters/digits and filler like "no"/"de" are dropped so they can't
   false-match a normal guess (e.g. "no" is a substring of "nome", "personagem").
   Abbreviated/dotted names like "C.C." collapse to a short token "cc" (only
   when the original contained decoration) so "cc" / "c.c" matches C.C.
   This is what makes "aceite qualquer parte do nome" safe. */
function charTokens(s) {
    const raw = String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const spaced = raw.replace(/['’\.·]/g, ' ').replace(/[^a-z0-9 ]/g, ' ')
        .replace(/\s+/g, ' ').trim();
    // Keep meaningful fragments (>=3 chars, or 2-char name words/callsigns),
    // then romaji-normalize so "souma"/"soma", "shinon"/"sinon" collapse to one
    // comparable token. Normalizing AFTER length filtering means a name that was
    // 3 chars ("you") isn't dropped just because ou->o shortened it to "yo".
    const tokens = spaced.split(' ').filter(w =>
        w.length >= 3 || (w.length === 2 && /[a-z]/.test(w)))
        .map(romaji)
        .filter(w => !CHAR_STOPWORDS.has(w));
    // Collapsed form for dotted/abbreviated names (e.g. "C.C." -> "cc"). Only
    // when the name actually had decoration, and only for short results, so we
    // don't reintroduce loose tokens from normal multi-word names.
    const collapsed = romaji(raw).replace(/[^a-z0-9]/g, '');
    if (collapsed.length >= 2 && collapsed.length <= 4 && /[^a-z0-9]/.test(romaji(raw)))
        tokens.push(collapsed);
    // Collapsed token for each short whitespace-group that carried decoration, so a
    // hyphenated callsign like "To-Y" yields "toy" and validates on "To-Y" / "toy" /
    // "to y". Short-only (<=4 chars) to avoid loose tokens from long names.
    for (const group of raw.split(' ')) {
        const g = romaji(group).replace(/[^a-z0-9]/g, '');
        if (g.length >= 2 && g.length <= 4 && /[^a-z0-9]/.test(group)) tokens.push(g);
    }
    return tokens;
}
/* Character name match. By default accepts ANY meaningful token of the name
   (e.g. "Souma Saito" validates on "souma" OR "saito"; "2B" on "yorha" or "2b") —
   looser than S/A, to speed up guessing full names by any of their parts.
   When `strict` (the name contains a hyphen, e.g. "kiss-shot", "haru-nee"), a
   multi-word name requires at least 2 of its words in the guess, so a single
   fragment can't false-validate it ("haru" alone must NOT validate "haru-nee";
   "haru nee" does). Plain multi-word names stay loose ("joey" validates "Joey Wheeler").

   Tokens match as WHOLE WORDS only, never as substrings of a longer word — otherwise
   short tokens like "ai" (Ai Kizuna) would false-positive on "Taiju" (tai<u>ai</u>). So
   "Ai" and "ejjejs Ai jsjejs" validate Ai Kizuna, but "Taiju" does not. */
function matchAnyWord(guess, answer, strict, allowSingle) {
    const gWords = normalizeWords(guess).split(' ').filter(w => w !== '');
    const tokens = [...new Set(charTokens(answer))];
    const wordMatch = (t) => gWords.includes(t);
    if (tokens.length === 0) {
        // Name that yields no tokens (very short). A single-letter name (e.g. "A")
        // validates on that letter ONLY when it has no alternatives (allowSingle),
        // to avoid ambiguity. A two-letter name (e.g. "Jo") validates either way —
        // it's specific enough. Whole-word match so a short name can't be a substring
        // of a longer word ("a" must not validate on "sakura").
        const lone = normalizeWords(answer);
        if ((lone.length === 1 && allowSingle) || lone.length === 2) {
            const loneW = lone.split(' ').filter(w => w !== '');
            return loneW.every(w => gWords.includes(w));
        }
        return false;
    }
    let matched = 0;
    for (let t of tokens)
        if (wordMatch(t)) matched++;
    const need = (strict && tokens.length >= 2) ? 2 : 1;
    return matched >= need;
}
/* Whether a hyphenated name is "strict" (matchAnyWord requires >=2 of its tokens).
   Only names with at least two genuinely multi-character parts qualify — e.g.
   "kiss-shot", "haru-nee", "kiss-shot-acerola". A callsign with a single-letter
   segment (e.g. "To-Y", "2-B") is treated as loose, so its short form validates on
   any of its parts (otherwise "To-Y" alone could never reach the 2-token threshold). */
function isStrictName(name) {
    if (typeof name !== 'string' || !name.includes('-')) return false;
    let realSeg = 0;
    for (const seg of name.split('-')) {
        const cleaned = seg.replace(/[^a-z0-9]/g, '');
        if (cleaned.length >= 2 && !/\s/.test(seg)) realSeg++;
    }
    return realSeg >= 2;
}
function validCharName(guess, names) {
    // A STRICT hyphenated name (e.g. "kiss-shot", "haru-nee") requires 2+ of its
    // words, so a single fragment can't false-validate it. A plain multi-word name
    // (e.g. "Joey Wheeler", "the witch girl") validates on ANY word, as before.
    // A lone single/double-letter name (no alternatives) validates on that letter(s).
    const allowSingle = names.length === 1;
    for (let name of names)
        if (matchAnyWord(guess, name, isStrictName(name), allowSingle)) return true;
    return false;
}




const CHAT_BURST = 13;
const CHAT_MAX_LEN = 140;

/* Remove kanji/kana/hangul/cirílico etc. dos apelidos:
   "Levi Ackerman (リヴァイ・アッカーマン)" -> "Levi Ackerman".
   Retorna "" quando não sobra nada em alfabeto latino. */
const NON_LATIN = /(?![\u02B0-\u02FF])(?!\p{Script=Latin})\p{L}/u;
function latinName(name) {
    let s = String(name ?? '').trim();
    if (!NON_LATIN.test(s)) return s;
    // tira os parênteses/colchetes que contêm outra escrita
    s = s.replace(/[(（\[【][^()（）\[\]【】]*[)）\]】]/g, m => NON_LATIN.test(m) ? ' ' : m);
    // e o que sobrar fora deles
    s = s.replace(new RegExp(NON_LATIN.source, 'gu'), ' ')
        .replace(/[\u3000-\u303F\u30A0\u30FB\uFF65]/g, ' ')
        .replace(/[(（\[【]\s*[)）\]】]/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^[\s\/,;:・\-]+|[\s\/,;:・\-]+$/g, '');
    return /[\p{Script=Latin}\d]/u.test(s) ? s : '';
}

function charMessageLines(found, names) {
    const marker = found ? '✅ ' : '❌ ';
    const cont = '↳ ';                              // continuation prefix for overflow lines
    const splitBudget = CHAT_MAX_LEN - marker.length; // only used to hard-split one over-long alias
    const clean = (names && names.length) ? names : ['?'];
    const out = [];
    let chunk = '', firstLine = true;
    const prefix = () => firstLine ? marker : cont;
    const lineBudget = () => CHAT_MAX_LEN - prefix().length;
    for (const raw of clean) {
        const segs = raw.length > splitBudget
            ? raw.match(new RegExp('.{1,' + splitBudget + '}', 'g')) : [raw];
        for (const n of segs) {
            const add = chunk ? '/' + n : n;
            if (chunk && (chunk.length + add.length) > lineBudget()) {
                out.push(prefix() + chunk);
                chunk = n;
                firstLine = false;
            } else {
                chunk += add;
            }
        }
    }
    if (chunk) out.push(prefix() + chunk);
    return out;
}

    // =========================
    // AUTOCOMPLETE (/sam dd)
    // =========================
    const DD_KEY = "sam_dropdowns";
    // /sam autotitle: envia o anime quando música e artista estiverem completos
    const AUTOTITLE_KEY = "sam_autotitle";
    const ANIME_NAMES_KEY = "sa_anime_names"; // grafia atual revelada pelo AMQ
    let autoTitle = GM_getValue(AUTOTITLE_KEY, false);
    // /sam chimg: imagens dos personagens do anime digitado (certo ou errado)
    const CHIMG_KEY = "sam_chimg";
    let showCharImages = GM_getValue(CHIMG_KEY, false);

    // Compara nomes de anime ignorando caixa, espaços e enfeites (pontuação conta: K-On! ≠ K-On!!)
    function animeFold(text) {
        return String(text ?? "").replace(/&amp;/g, "&").replace(/&#0?39;/g, "'")
            .normalize("NFKC").toLowerCase().replace(/[’‘]/g, "'").replace(/[\s☆★♡♥♪・·]/g, "");
    }
    const fileName = url => String(url ?? "").split("/").pop();
    const ddCatalogs = { song: [], artist: [], character: [] };
    let ddEnabled = GM_getValue(DD_KEY, true);
    const ddFold = t => String(t).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    function setDdCatalog(kind, names) {
        ddCatalogs[kind] = [...new Set(names.filter(n => typeof n === "string" && n.trim()))]
            .map(name => ({
                name,
                key: ddFold(name),
                words: kind === "song" ? null : normalizeWords(name).split(" ")
            }))
            .sort((a, b) => a.key.length - b.key.length);
    }

    async function loadDdCatalog(kind, endpoint, fallback, extras = []) {
        setDdCatalog(kind, [...fallback, ...extras]); // usa o banco local até o anisongdb responder
        try {
            const response = await fetch(`https://anisongdb.com/api/${endpoint}`);
            if (!response.ok) throw new Error(response.status);
            const data = await response.json();
            if (Array.isArray(data) && data.length) {
                setDdCatalog(kind, [...data, ...extras]);
            }
        } catch (e) {
            console.warn(`S/A: autocomplete ${kind} usando o banco local`, e);
        }
    }

    // Mesmo visual do dropdown do AMQ usado no amqSA_Itzame
    function addDdStyle() {
        if (document.getElementById("sam-dd-style")) return;
        const style = document.createElement("style");
        style.id = "sam-dd-style";
        style.textContent = `
            .sam-dropdown-list { position: absolute; top: 100%; left: 0; width: 100%; max-height: 190px; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; z-index: 9999; margin: .2em 0 0; padding: 0; list-style: none; background: #424242; color: #d9d9d9; border-radius: .3em; box-shadow: 0 0 10px 2px rgb(0 0 0); box-sizing: border-box; text-align: left; text-shadow: none; scrollbar-width: thin; scrollbar-color: #6f6f6f #333; }
            .sam-dropdown-list li { padding: .2em .5em; cursor: pointer; }
            .sam-dropdown-list li:hover, .sam-dropdown-list li[aria-selected="true"] { background: #3d6d8f; }
            .sam-dropdown-match { color: #4497ea; }
            .sam-dropdown-list li[aria-selected="true"] .sam-dropdown-match { color: #9dc8f5; }
        `;
        document.head.appendChild(style);
    }

    // Cada palavra digitada precisa iniciar uma palavra diferente do nome, em qualquer ordem
    function ddWordsMatch(words, tokens) {
        const free = [...words];
        return tokens.every(token => {
            const i = free.findIndex(word => word.startsWith(token));
            if (i >= 0) free.splice(i, 1);
            return i >= 0;
        });
    }

    function attachDropdown(input, kind) {
        if (input.dataset.samDd) return;
        input.dataset.samDd = "1";
        input.autocomplete = "off";
        let list = null, items = [], index = -1, picking = false;
        const close = () => { list?.remove(); list = null; items = []; index = -1; };

        // Em artista/personagens, completa só o trecho depois da última vírgula
        const split = () => {
            const cut = kind === "song" ? 0 : input.value.lastIndexOf(",") + 1;
            return [input.value.slice(0, cut), input.value.slice(cut).trim()];
        };
        const pick = name => {
            const [head] = split();
            picking = true;
            input.value = (head ? head + " " : "") + name;
            input.dispatchEvent(new Event("input", { bubbles: true }));
            picking = false;
            close();
        };
        const highlight = () => [...list.children].forEach((row, i) => {
            row.setAttribute("aria-selected", String(i === index));
            if (i === index) row.scrollIntoView({ block: "nearest" });
        });

        input.addEventListener("input", () => {
            close();
            if (picking || !ddEnabled) return;
            const query = ddFold(split()[1]);
            if (query.length < 2) return;
            const roman = kind === "song" ? "" : normalizeWords(query);
            const tokens = roman.split(" ").filter(Boolean);
            // Prioridade: nome igual ao digitado > começa igual > romaji/outra ordem/meio do nome
            const exact = [], starts = [], romaji = [], contains = [];
            for (const entry of ddCatalogs[kind]) {
                const at = entry.key.indexOf(query);
                if (entry.key === query) exact.push(entry.name);
                else if (at === 0) { if (starts.length < 20) starts.push(entry.name); }
                else if (tokens.length && entry.words.join(" ").startsWith(roman)) { if (romaji.length < 20) romaji.push(entry.name); }
                else if (contains.length < 20 &&
                    (at > 0 || (tokens.length && ddWordsMatch(entry.words, tokens)))) contains.push(entry.name);
            }
            exact.sort().sort((a, b) => (b === split()[1]) - (a === split()[1]));
            items = [...exact, ...starts, ...romaji, ...contains].slice(0, 20);
            if (!items.length) return;
            addDdStyle();
            const host = input.parentElement;
            host.style.position = "relative";
            list = document.createElement("ul");
            list.className = "sam-dropdown-list";
            items.forEach((name, i) => {
                const row = document.createElement("li");
                const mark = (before, matched, after) => {
                    const span = document.createElement("span");
                    span.className = "sam-dropdown-match";
                    span.textContent = matched;
                    row.append(before, span, after);
                };
                const at = ddFold(name).indexOf(query);
                if (at >= 0) {
                    mark(name.slice(0, at), name.slice(at, at + query.length), name.slice(at + query.length));
                } else {
                    // Outra ordem ou grafia: destaca as palavras que combinaram
                    name.split(/(\s+)/).forEach(part => {
                        const word = normalizeWords(part);
                        if (word && tokens.some(t => word.startsWith(t))) mark("", part, "");
                        else row.append(part);
                    });
                }
                row.addEventListener("mousedown", e => { e.preventDefault(); pick(items[i]); });
                list.appendChild(row);
            });
            host.appendChild(list);
            index = 0; // Enter escolhe a primeira opção
            highlight();
        });
        // Enter em artista/personagens: já separa para o próximo nome
        const addComma = () => {
            const value = input.value.replace(/[\s,]+$/, "");
            if (!value) return;
            picking = true;
            input.value = value + ", ";
            input.dispatchEvent(new Event("input", { bubbles: true }));
            picking = false;
            close();
        };
        input.addEventListener("keydown", e => {
            if (e.key === "Enter" && kind !== "song" && !e.isComposing) {
                if (list && index >= 0) pick(items[index]);
                addComma();
                e.preventDefault();
                e.stopImmediatePropagation();
                return;
            }
            if (!list) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                index = (index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
                highlight();
            } else if (e.key === "Enter" && index >= 0) {
                pick(items[index]);
            } else {
                if (e.key === "Escape" || e.key === "Enter" || e.key === "Tab") close();
                return;
            }
            e.preventDefault();
            e.stopImmediatePropagation();
        }, true);
        input.addEventListener("blur", close);
    }

    // =========================
    // MODO 2: cobra maiúsculas e símbolos (/sam mode 1|2)
    // =========================
    const MODE_KEY = "sam_mode";
    let samMode = GM_getValue(MODE_KEY, 1) === 2 ? 2 : 1;

    // Mantém caixa e símbolos; só iguala as variações de romaji
    function strictFold(text) {
        return String(text ?? "")
            .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
            .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'")
            .normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC")
            .replace(/[’‘]/g, "'")
            .replace(/ou|oo|ee|aa|uu|ei|ii|sh/gi, pair => pair[0])
            .replace(/\s+/g, " ").trim();
    }

    // O nome inteiro precisa aparecer na resposta, na ordem normal ou invertida
    function strictContains(answer, name) {
        const text = strictFold(answer);
        const words = strictFold(name).split(" ");
        return [words.join(" "), [...words].reverse().join(" ")].some(phrase => {
            if (!phrase) return false;
            const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u").test(text);
        });
    }

    // =========================
    // 🎤 quem canta: cruza os artistas da música com o seiyuus.json
    // =========================
    function voiceKey(name) {
        return normalizeWords(String(name ?? "").replace(/oh(?![aeiou])/gi, "o"))
            .split(" ").filter(Boolean).sort().join(" ");
    }

    // id do personagem -> nomes (normalizados) de todas as vozes dele
    function loadCharacterVoices() {
        const voices = new Map();
        try {
            const data = JSON.parse(GM_getResourceText("seiyuusDb") || "{}");
            const staffKeys = new Map();
            for (const [id, names] of Object.entries(data.staff ?? {})) {
                // apelidos de uma palavra só ficam de fora, para não confundir pessoas
                staffKeys.set(id, names.filter((n, i) => i === 0 || /\s/.test(n)).map(voiceKey).filter(Boolean));
            }
            for (const [animeId, anime] of Object.entries(data.animes ?? {})) {
                for (const [character, value] of Object.entries(anime)) {
                    const ids = typeof value === "object" ? value.vozes.map(v => v.id) : [value];
                    const keys = voices.get(character) ?? new Set();
                    const own = new Set(ids.flatMap(id => staffKeys.get(String(id)) ?? []));
                    own.forEach(key => keys.add(key));
                    voices.set(`${animeId}/${character}`, own); // vozes só deste anime
                    voices.set(character, keys);
                }
            }
        } catch (e) {
            console.warn("S/A: seiyuus.json não carregado", e);
        }
        return voices;
    }

    // =========================
    // 🖼️ foto do personagem ao passar o mouse (busca no AniList)
    // =========================
    const IMAGES_KEY = "sa_char_images";
    const characterImages = new Map(Object.entries(GM_getValue(IMAGES_KEY, {}))); // id -> url
    let imageRequest = null; // um pedido por vez
    let imageTip = null;
    let imageTimer = null;

    function hideCharacterImage() {
        clearInterval(imageTimer);
        imageTip?.remove();
        imageTip = null;
    }

    // Busca de uma vez a foto do personagem e as dos outros da lista (até 50 por pedido)
    async function loadCharacterImage(id, listIds) {
        while (imageRequest) await imageRequest.catch(() => {});
        if (characterImages.has(id)) return characterImages.get(id);

        const ids = [...new Set([id, ...listIds])].filter(x => !characterImages.has(x)).slice(0, 50);
        imageRequest = (async () => {
            const res = await fetch("https://graphql.anilist.co", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    query: "query($ids:[Int]){Page(perPage:50){characters(id_in:$ids){id image{large}}}}",
                    variables: { ids: ids.map(Number) }
                })
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            for (const c of (await res.json()).data?.Page?.characters ?? []) {
                if (c.image?.large) characterImages.set(String(c.id), c.image.large);
            }
            // guarda os 3000 links mais recentes
            GM_setValue(IMAGES_KEY, Object.fromEntries([...characterImages].slice(-3000)));
        })();
        try {
            await imageRequest;
        } finally {
            imageRequest = null;
        }
        return characterImages.get(id);
    }

    async function showCharacterImage(id, row, listIds) {
        hideCharacterImage();
        const tip = imageTip = document.createElement("div");
        tip.style.cssText = "position:fixed;z-index:100000;pointer-events:none;background:#222;border:1px solid #6f6f6f;border-radius:4px;padding:4px;color:#fff;font-size:13px;width:150px;text-align:center";
        tip.textContent = "Carregando…";
        const rect = row.getBoundingClientRect();
        tip.style.left = `${rect.left >= 170 ? rect.left - 165 : rect.right + 8}px`;
        tip.style.top = `${Math.max(8, Math.min(rect.top, window.innerHeight - 250))}px`;
        document.body.appendChild(tip);
        imageTimer = setInterval(() => {
            if (!row.isConnected || !row.matches(":hover")) hideCharacterImage();
        }, 300);

        try {
            let url = characterImages.get(id);
            if (!url) {
                // espera um instante, para não pedir só porque o mouse passou por cima
                await new Promise(resolve => setTimeout(resolve, 250));
                if (imageTip !== tip) return;
                url = await loadCharacterImage(id, listIds);
                if (!url) throw new Error("sem imagem");
            }
            if (imageTip !== tip) return; // o mouse já saiu
            const img = document.createElement("img");
            img.style.cssText = "display:block;width:100%";
            img.onerror = () => { tip.textContent = "Imagem bloqueada"; };
            img.src = url;
            tip.replaceChildren(img);
        } catch (e) {
            console.warn("S/A: foto do personagem", e);
            if (imageTip !== tip) return;
            tip.textContent = e instanceof TypeError
                ? "AniList não respondeu. Tente de novo em 1 minuto."
                : `Erro: ${e.message}`;
        }
    }

    class SongArtistMode {
        // =========================
        // CONSTANTS
        // =========================
        #SIGNATURE = "sa-";
        #HEADERS = Object.freeze({
            song: "s",
            artist: "a",
            character: "c",
            reveal: "r",
            team: "t",
            hash: "h",
            preview: "p",
            hint: "i"
        });


#HISTORY_KEY = "sa_answer_history";
#SCOREBOARD_KEY = "sa_scoreboard";
#updateRequired = false;
#updateNoticeShown = false;
#updateNoticeAnnounced = false;
#latestVersion = "";
#downloadURL = "";

        // =========================
        // STATE
        // =========================
        #processedRound = new Map();
        #scored = { song: new Set(), artist: new Set(), character: new Set() };
        #charactersDb = {};
        #charactersByMal = new Map();
        #charUnits = [];      // personagens da música revelada
        #roundUnits = [];     // personagens do anime da rodada
        #unitsByOwner = new Map(); // time/jogador -> personagens do anime que digitou
        #unitsByKey = new Map();
        #animeList = [];      // todos os animes que têm a música atual
        #animeSongKey = "";
        #animeAnswers = new Map(); // jogador -> anime respondido
        #songIndex = null;
        #gridUnits = null;    // personagens mostrados em imagens
        #imagesAsked = new Set();
        #nameIndex = null;        // nome de anime -> ids do AniList (songDb)
        #nameCache = new Map();   // nome -> animes
        #amqNames = null;         // nomes da lista de autocomplete do AMQ
        #unitsCache = new Map();  // nome -> personagens
        #typed = { text: "", since: 0, stable: "" }; // meu campo de anime
        #gridChoices = [];        // animes disponíveis na grade
        #gridPick = null;         // escolhido no botão ⇄
        #pointParts = new Map();
        #syncReplyTimer = null;
        #lastVersionAsk = new Map();
        #creditBlocks = new Map(); // crédito -> artistas separados
        #characterVoices = new Map();
        #charLastCmd = "";
        #charLastCmdAt = 0;
        #charPending = null;  // { lines, idx }
        #enabled = false;

        #interfaceContainer = null;
        #scoreboardElement = null;
        #hintButton = null;
        #splitHintButton = null;
        #hintStatusElement = null;
        #answerAreaRetry = null;
        #hintVisibilityInterval = null;

        #songField = null;
        #artistField = null;
        #characterField = null;
        #currentCharacter = "";

        #currentSong = "";
        #currentArtist = "";
        #receivedFromOthers = 0;
        #officialInfo = null; // nome/artista enviados pelo AMQ no resultado
        #titleSent = false;

        // Unified containers: song/artist
        #playerContainers = new Map();
        #playerTeams = new Map();
        #playerAnswers = { song: new Map(), artist: new Map(), character: new Map() };
        #playerScores = { song: new Map(), artist: new Map(), character: new Map() };
        #playerHashes = { song: new Map(), artist: new Map(), character: new Map() };
        #playerHashesLocked = { song: new Map(), artist: new Map(), character: new Map() };
        #pendingReveals = { song: new Map(), artist: new Map(), character: new Map() };
        #revealFlushed = { song: false, artist: false, character: false };

        #selfHintedArtists = new Map();
        #teamHintedArtists = new Map();
        #selfDetectedArtists = new Set();

        #lastDraftSent = { song: "", artist: "", character: "" };
        #draftSendTimer = { song: null, artist: null, character: null };

        #songDb = {};
        #groupDb = {};
        #localDb = {};
        #artistBaseDb = {};
        #answerHistory = { songs: {}, artists: {} };

        #artistEntryCache = { round: "", entries: [] };
        #artistClusterCache = { answer: "", round: "", value: null };

        // =========================
        // CONSTRUCTOR
        // =========================
        constructor() {
            this.#patchChatFilters();
            this.#bindGameListeners();
            void this.#init();   // <-- continua chamando #init()
        }

        // =========================
        // INIT & DATABASES
        // =========================
        async #init() {
    try { this.#createScoreboard(); } catch (e) {}

    await this.#loadDatabases();

    if (unsafeWindow.quiz?.players) {
        await this.#setupPlayers();
    }

    this.#setupSAMButton();

    this.#hintVisibilityInterval = setInterval(() => {
        this.#syncHintButtonVisibility();
        this.#recoverRuntime();
    }, 500);
    setInterval(() => this.#watchAnimeInput(), 50);

    this.#ensurePartialAnswerStyle();
}

        async #loadDatabases() {
            const readJson = (text) => {
                try { return JSON.parse(text || "{}"); } catch { return {}; }
            };

            const loadResource = ({ resourceName, cacheKey }) => {
                const text = GM_getResourceText(resourceName);
                if (text) {
                    const parsed = readJson(text);
                    if (Object.keys(parsed || {}).length) {
                        GM_setValue(cacheKey, text);
                        return parsed;
                    }
                }
                const cached = GM_getValue(cacheKey, "");
                return cached ? readJson(cached) : {};
            };

            this.#localDb = GM_getValue("local", {});
            this.#songDb = loadResource({ resourceName: "songDb", cacheKey: "sa_songDbRaw" });
            this.#artistBaseDb = loadResource({ resourceName: "artistBaseDb", cacheKey: "sa_artistBaseDbRaw" });
            this.#groupDb = loadResource({ resourceName: "groupDb", cacheKey: "sa_groupDbRaw" });
            try {
                this.#charactersDb = JSON.parse(GM_getResourceText("charactersDb") || "{}");
                for (const e of Object.values(this.#charactersDb)) {
                    if (e?.ok && e.mal != null) this.#charactersByMal.set(Number(e.mal), e);
                }
            } catch (err) {
                console.error("S/A: falha ao carregar characters.json", err);
            }
            const songs = Object.values(this.#songDb).filter(Array.isArray);
            this.#characterVoices = loadCharacterVoices();
            // O songDb já traz cada artista separado: [anime, música, crédito, [[artista], ...]]
            for (const x of songs) {
                this.#creditBlocks.set(String(x[2]).toLowerCase(), x[3] ?? []);
            }
            const artists = [
                ...songs.flatMap(x => [x[2], ...(x[3] ?? []).flat()]),
                ...Object.values(this.#groupDb).flat(2),
                // membros que só existem no groupversion.json (ex.: KIHOW)
                ...Object.values(this.#artistBaseDb).flat()
                    .flatMap(b => b.members ?? []).flat()
            ];
            void loadDdCatalog("song", "song_name_autocomplete",
                songs.map(x => x[1]));
            void loadDdCatalog("artist", "artist_autocomplete", songs.map(x => x[2]), artists);
            setDdCatalog("character", Object.values(this.#charactersDb)
                .flatMap(e => e?.characters ?? [])
                .flatMap(c => [c.name?.full, ...(c.name?.alternative ?? [])].map(latinName)));
        }

        // =========================
        // SOCKET
        // =========================
        #compareVersions(leftVersion, rightVersion) {
            const left = String(leftVersion ?? "")
            .trim()
            .split(".")
            .map((part) => Number.parseInt(part, 10) || 0);

            const right = String(rightVersion ?? "")
            .trim()
            .split(".")
            .map((part) => Number.parseInt(part, 10) || 0);

            const length = Math.max(left.length, right.length);
            for (let i = 0; i < length; i++) {
                const diff = (left[i] ?? 0) - (right[i] ?? 0);
                if (diff !== 0) return diff;
            }
            return 0;
        }

#handleVersionStatus(payload = {}) {
    const latestVersion = String(payload?.latestVersion ?? "").trim();
    const clientVersion = String(payload?.clientVersion ?? SCRIPT_VERSION).trim();
    const downloadURL = String(payload?.downloadURL ?? "").trim();

    if (!latestVersion) return;

    const updateRequired = Boolean(payload?.updateRequired) || this.#compareVersions(clientVersion, latestVersion) < 0;
    if (!updateRequired) return;

    this.#showUpdateRequired(latestVersion, downloadURL);
}

#showUpdateRequired(latestVersion, downloadURL = "") {
    this.#updateRequired = true;
    this.#updateNoticeShown = true;
    this.#latestVersion = latestVersion;
    this.#downloadURL = downloadURL;

    this.#enabled = false;
    this.#clearDraftTimers();

    if (this.#interfaceContainer) this.#interfaceContainer.style.display = "none";
    if (this.#scoreboardElement) this.#scoreboardElement.style.display = "none";
    if (this.#songField) this.#songField.disabled = true;
    if (this.#artistField) this.#artistField.disabled = true;
    if (this.#characterField) this.#characterField.disabled = true;
    if (this.#hintButton) this.#hintButton.disabled = true;

    this.#syncHintButtonVisibility();

    // Avisa o usuário assim que soubermos que o update é necessário,
    // em vez de esperar o próximo /sam (evita a corrida em que o
    // primeiro /sam chega antes da resposta "version:status" do servidor).
    void this.#announceUpdateRequired();
}

#announceUpdateRequired = async () => {
    if (this.#updateNoticeAnnounced) return;
    this.#updateNoticeAnnounced = true;
    await new Promise((resolve) => setTimeout(resolve, 50));

    if (this.#latestVersion) {
        unsafeWindow.gameChat?.systemMessage?.(
            `S/A: update required. Your version is ${SCRIPT_VERSION} and the latest version is ${this.#latestVersion}. Please update the script to continue.`
        );
    }

    if (this.#downloadURL) {
        unsafeWindow.gameChat?.systemMessage?.(
            `<a href="${this.#downloadURL}" target="_blank" rel="noopener noreferrer">${this.#downloadURL}</a>`
        );
    }
};

        // =========================
        // CHAT & GAME LISTENERS
        // =========================
        #patchChatFilters() {
            const chat = unsafeWindow.gameChat;
            if (!chat) return;

            const patch = (key, filterFn) => {
                const listener = chat[key];
                if (!listener?.callback || listener.__saPatched) return;
                const original = listener.callback;
                listener.callback = (payload) => {
                    try { if (filterFn(payload) === false) return; } catch {}
                    return original.call(listener, payload);
                };
                listener.__saPatched = true;
            };

            patch("_chatUpdateListener", (payload) => {
                if (!Array.isArray(payload?.messages)) return true;
                payload.messages = payload.messages.filter(
                    ({ message }) => !String(message ?? "").startsWith(this.#SIGNATURE)
                );
                return true;
            });

            patch("_newMessageListner", (payload) => {
                return !String(payload?.message ?? "").startsWith(this.#SIGNATURE);
            });
        }

        #bindGameListeners() {
            if (this._gameListenersBound) return;
            this._gameListenersBound = true;

            const bind = (event, handler) => {
                new unsafeWindow.Listener(event, handler).bindListener();
            };

            bind("game chat update", ({ messages }) => this.#handleMessages(messages));
            bind("Game Chat Message", (message) => this.#handleMessages([message]));
            bind("answer results", ({ songInfo }) => this.#answerResults(songInfo));
            bind("guess phase over", () => this.#autoSubmit());
            bind("player answers", (payload) => {
                this.#storeAnimeAnswers(payload?.answers);
                this.#answerReveal(payload);
            });
            bind("team member answer", (data) => this.#storeAnimeAnswers([data]));
            bind("get all song names", ({ names }) => { this.#amqNames = new Set((names ?? []).map(animeFold)); });
            bind("quiz ready", () => this.#reset());
            bind("Game Starting", (payload) => this.#handleGameStartOrJoin(payload));
            bind("Join Game", (payload) => this.#handleGameStartOrJoin(payload));
            bind("play next song", () => this.#reset());
        }

        async #handleGameStartOrJoin(payload = {}) {
            this.#patchChatFilters();
            this.#reset();
            this.#rebuildScoreboard();

            const quizState = payload.quizState ?? payload;
            await this.#setupPlayers(quizState ?? {});
        }

        async #setupPlayers({ players } = {}) {
            while (unsafeWindow.quiz?.players === undefined || unsafeWindow.quiz?.players === null) {
                await this.#wait(250);
            }

            const list = Array.isArray(players)
            ? players
            : Object.entries(unsafeWindow.quiz.players ?? {}).map(([id, p]) => ({
                gamePlayerId: id,
                name: p?.name ?? p?.playerName ?? p?.username ?? String(id)
            }));

            // Limpa containers antigos
            this.#playerContainers.forEach((slot) => {
                slot.$songAnswerContainer?.remove?.();
                slot.$artistAnswerContainer?.remove?.();
                slot.$characterAnswerContainer?.remove?.();
            });
            this.#playerContainers.clear();
            this.#playerTeams.clear();

            list.forEach(({ gamePlayerId, name }) => {
                const player = unsafeWindow.quiz.players?.[gamePlayerId];
                if (!player) return;

                const team = Number(player.teamNumber ?? 1);
                this.#playerTeams.set(name, team);
                this.#ensurePlayerInScoreboard(name);

                const avatarSlot = player.avatarSlot;
                if (!avatarSlot) return;

                const animeContainer = avatarSlot.$answerContainer?.[0];
                if (!animeContainer) return;

                // Cria display para Song
                const songEl = animeContainer.cloneNode(true);
                songEl.style.top = "15%";
                avatarSlot.$innerContainer[0].appendChild(songEl);
                const $song = $(songEl);
                $song.addClass("hide");
                avatarSlot.$songAnswerContainer = $song;
                avatarSlot.$songAnswerContainerText = $song.find(".qpAvatarAnswerText");

                // Cria display para Artist
                const artistEl = animeContainer.cloneNode(true);
                artistEl.style.top = "40%";
                avatarSlot.$innerContainer[0].appendChild(artistEl);
                const $artist = $(artistEl);
                $artist.addClass("hide");
                avatarSlot.$artistAnswerContainer = $artist;
                avatarSlot.$artistAnswerContainerText = $artist.find(".qpAvatarAnswerText");

                // Display para Characters
                const characterEl = animeContainer.cloneNode(true);
                characterEl.style.top = "65%";
                avatarSlot.$innerContainer[0].appendChild(characterEl);
                const $character = $(characterEl);
                $character.addClass("hide");
                avatarSlot.$characterAnswerContainer = $character;
                avatarSlot.$characterAnswerContainerText = $character.find(".qpAvatarAnswerText");

                this.#playerContainers.set(name, avatarSlot);
            });

            this.#updateScoreboard();
        }

        #recoverRuntime() {
            this.#patchChatFilters();
            this.#animeTick();
            this.#updateScoreboard();

            if (!this.#interfaceContainer?.isConnected ||
                !this.#songField?.isConnected ||
                !this.#artistField?.isConnected ||
                !this.#characterField?.isConnected) {
                this.#interfaceContainer = null;
                this.#songField = null;
                this.#artistField = null;
                this.#characterField = null;
                this.#setupAnswerArea();
                this.#setupTabNavigation();
            }

            // NOVO: Se o jogo está ativo mas ainda não temos containers de jogador, cria agora
            if (this.#playerContainers.size === 0 && unsafeWindow.quiz?.players) {
                void this.#setupPlayers();
                this.#setupTabNavigation();
                return; // evita checagens desnecessárias logo após a criação
            }

            let uiLost = false;
            this.#playerContainers.forEach((slot) => {
                if (!slot?.$songAnswerContainer?.[0]?.isConnected ||
                    !slot?.$artistAnswerContainer?.[0]?.isConnected ||
                    !slot?.$characterAnswerContainer?.[0]?.isConnected) {
                    uiLost = true;
                }
            });
            if (uiLost && unsafeWindow.quiz?.players) void this.#setupPlayers();
        }

        #reset() {
            this.#clearDraftTimers();

            this.#playerHashes.song.clear();
            this.#playerHashes.artist.clear();
            this.#playerHashes.character.clear();
            this.#playerHashesLocked.song.clear();
            this.#playerHashesLocked.artist.clear();
            this.#playerHashesLocked.character.clear();
            this.#playerAnswers.song.clear();
            this.#playerAnswers.artist.clear();
            this.#playerAnswers.character.clear();
            this.#pendingReveals.song.clear();
            this.#pendingReveals.artist.clear();
            this.#pendingReveals.character.clear();
            this.#revealFlushed.song = false;
            this.#revealFlushed.artist = false;
            this.#revealFlushed.character = false;

            this.#selfHintedArtists.clear();
            this.#teamHintedArtists.clear();
            this.#selfDetectedArtists = new Set();
            this.#invalidateArtistCache();

            this.#currentSong = "";
            this.#currentArtist = "";
            this.#currentCharacter = "";
            this.#officialInfo = null;
            this.#titleSent = false;
            this.#gridUnits = null;
            this.#animeList = [];
            this.#animeSongKey = "";
            this.#animeAnswers.clear();
            this.#typed = { text: "", since: 0, stable: "" };
            this.#gridPick = null;
            this.#processedRound.clear();
            this.#scored.song.clear();
            this.#scored.artist.clear();
            this.#scored.character.clear();

            this.#setupAnswerArea();

            if (this.#songField && this.#artistField) {
                this.#songField.disabled = false;
                this.#artistField.disabled = false;
                this.#characterField.disabled = false;
                this.#songField.value = "";
                this.#artistField.value = "";
                this.#characterField.value = "";
            }
            if (this.#hintButton) this.#hintButton.disabled = false;
            this.#renderHintStatus("Hint: -");

            // Limpa avatares
            this.#playerContainers.forEach((slot) => {
                [
                    slot.$songAnswerContainer,
                    slot.$artistAnswerContainer,
                    slot.$characterAnswerContainer
                ].forEach(($cont, idx) => {
                    if (!$cont?.[0]) return;
                    const $text = idx === 0
                    ? slot.$songAnswerContainerText
                    : idx === 1 ? slot.$artistAnswerContainerText : slot.$characterAnswerContainerText;

                    $cont[0].classList.add("hide");
                    $cont[0].classList.remove(
                        "wrongAnswer", "rightAnswer",
                        "partialAnswer", "memberCompleteAnswer", "typingAnswer"
                    );
                    if ($text?.[0]) {
                        $text[0].textContent = "";
                        $text[0].classList.remove(
                            "wrongAnswer", "rightAnswer",
                            "partialAnswer", "memberCompleteAnswer", "typingAnswer"
                        );
                    }
                });
            });

            this.#syncHintButtonVisibility();
        }

        // =========================
        // UI: ANSWER INPUTS
        // =========================
        #setupAnswerArea() {
            try {
                const existing = document.getElementById("songartist");
                if (existing?.isConnected) {
                    const songInput = existing.querySelector("#song input");
                    const artistInput = existing.querySelector("#artist input");
                    const characterInput = existing.querySelector("#character input");
                    if (songInput && artistInput && characterInput) {
                        this.#characterField = characterInput;
                        this.#interfaceContainer = existing;
                        this.#songField = songInput;
                        this.#artistField = artistInput;
                        existing.style.display = this.#enabled ? "" : "none";
                        return true;
                    }
                    existing.remove();
                }

                const answerInput = document.getElementById("qpAnswerInputContainer");
                const parent = document.getElementById("qpAnimeCenterContainer");
                if (!answerInput || !parent) {
                    this.#answerAreaRetry = setTimeout(() => {
                        this.#answerAreaRetry = null;
                        this.#setupAnswerArea();
                    }, 250);
                    return false;
                }

                const container = document.createElement("div");
                container.id = "songartist";

                // Artist e Characters lado a lado, para não encolher os avatares
                if (!document.getElementById("sam-layout")) {
                    const style = document.createElement("style");
                    style.id = "sam-layout";
                    style.textContent = `
                        #songartist { display: flex; flex-wrap: wrap; justify-content: center; }
                        #songartist > #song { flex: 0 0 100%; }
                        #songartist > #artist, #songartist > #character { flex: 0 0 50%; min-width: 0; }
                        #songartist > #artist > div, #songartist > #character > div { width: 100% !important; min-width: 0; margin-left: 0 !important; margin-right: 0 !important; }
                        #songartist > #artist input, #songartist > #character input { width: 100%; }
                    `;
                    document.head.appendChild(style);
                }

                const createField = (placeholder, id) => {
                    const wrapper = document.createElement("div");
                    wrapper.id = id;
                    const clone = answerInput.cloneNode(true);
                    const input = clone.querySelector("input");
                    input.placeholder = placeholder;
                    input.maxLength = String(150 - this.#SIGNATURE.length - 2);
                    clone.removeChild(clone.childNodes[1]); // remove button
                    wrapper.appendChild(clone);
                    container.appendChild(wrapper);
                    return input;
                };

                this.#songField = createField("Song Name", "song");
                this.#artistField = createField("Artist", "artist");
                this.#characterField = createField("Characters", "character");
                parent.appendChild(container);

                this.#interfaceContainer = container;
                container.style.display = this.#enabled ? "" : "none";

                const bindField = (field, kind) => {
                    attachDropdown(field, kind);
                    field.addEventListener("input", () => {
                        applyEmojiShortcodes(field);

                        const text = String(field.value ?? "");

                        if (unsafeWindow.quiz?.teamMode) {
                            this.#playerAnswers[kind].set(unsafeWindow.selfName, text);
                            this.#showPlayerAnswer(unsafeWindow.selfName, text, kind, "typing");
                        }

                        if (kind === "artist") {
                            this.#updateSelfDetectedArtists();
                            this.#renderHintStatusForSender(unsafeWindow.selfName);
                        }

                        this.#queueDraftSend(kind, text);
                        this.#tryAutoTitle();
                    });

                    field.disabled = false;
                    field.value = "";
                };

                bindField(this.#songField, "song");
                bindField(this.#artistField, "artist");
                bindField(this.#characterField, "character");
                this.#setupTabNavigation();

                return true;
            } catch (err) {
                throw err;
            }
        }

        #setupTabNavigation() {
            const animeInput = document.getElementById("qpAnswerInput");
            if (!animeInput || !this.#songField || !this.#artistField) return;

            const inputs = [animeInput, this.#songField, this.#artistField, this.#characterField].filter(Boolean);

            const handleTab = (e) => {
                if (e.key === "Tab") {
                    e.preventDefault();
                    e.stopImmediatePropagation(); // impede que outros listeners processem o evento
                    const currentIndex = inputs.indexOf(document.activeElement);
                    const direction = e.shiftKey ? -1 : 1;
                    const nextIndex = (currentIndex + direction + inputs.length) % inputs.length;
                    inputs[nextIndex].focus();
                    inputs[nextIndex].select();
                }
            };

            // Remove listeners antigos (com as mesmas opções de captura)
            for (const input of inputs) {
                input.removeEventListener("keydown", handleTab, { capture: true });
                input.addEventListener("keydown", handleTab, { capture: true });
            }
        }

#toggleSAM = async () => {
    if (this.#updateRequired || this.#updateNoticeShown) {
        this.#enabled = false;
        if (this.#interfaceContainer) this.#interfaceContainer.style.display = "none";
        if (this.#scoreboardElement) this.#scoreboardElement.style.display = "none";
        await this.#announceUpdateRequired();
        return;
    }

    this.#enabled = !this.#enabled;
    if (!this.#enabled) {
        this.#clearDraftTimers();
    } else {
        this.#setupAnswerArea();
        if (unsafeWindow.quiz?.players) {
            await this.#setupPlayers({
                players: Object.entries(unsafeWindow.quiz.players).map(([id, p]) => ({
                    gamePlayerId: id,
                    name: p?.name ?? p?.playerName ?? p?.username ?? String(id)
                }))
            });
        }
    }

    this.#syncHintButtonVisibility();
    if (this.#interfaceContainer) this.#interfaceContainer.style.display = this.#enabled ? "" : "none";
    this.#updateScoreboard();

    await new Promise((resolve) => setTimeout(resolve, 50));
    unsafeWindow.gameChat.systemMessage(`S/A: ${this.#enabled ? "✅" : "❌"} (mode ${samMode})`);

};

#setupSAMButton() {
    const $container = $("#qpOptionContainer");
    if (!$container.length) {
        setTimeout(() => this.#setupSAMButton(), 500);
        return;
    }

    if (document.getElementById("qpSAM")) return;

    const $btn = $("<div>", {
        id: "qpSAM",
        class: "clickAble qpOption",
    });

    const el = $btn[0];
    el.style.setProperty("width", "30px", "important");
    el.style.setProperty("height", "30px", "important");
    el.style.setProperty("margin-right", "5px", "important");
    el.style.setProperty("padding", "0", "important");
    el.style.setProperty("display", "flex", "important");
    el.style.setProperty("align-items", "center", "important");
    el.style.setProperty("justify-content", "center", "important");
    el.style.setProperty("box-sizing", "border-box", "important");
    el.style.setProperty("line-height", "1", "important");
    el.style.setProperty("font-weight", "bold", "important");
    el.style.setProperty("font-size", "15px", "important");
    el.style.setProperty("letter-spacing", "0", "important");
    el.style.setProperty("text-align", "center", "important");

    $("<span>", { text: "S/A" })
        .css({
            display: "block",
            width: "100%",
            textAlign: "center",
            lineHeight: "1",
            transform: "translateY(0px)"
        })
        .appendTo($btn);

    $btn.on("click", () => {
        void this.#toggleSAM().catch(() => {});
    }).popover({
        content: "Song/Artist Mode",
        trigger: "hover",
        placement: "bottom"
    });

    $container
        .width((i, w) => w + 35)
        .children("div")
        .append($btn);
}

        // =========================
        // MESSAGE HANDLING
        // =========================
        #handleMessages(messages = []) {
            if (!Array.isArray(messages)) return;
            for (const { message, sender, teamNumber } of messages) {
                const text = String(message ?? "");
                if (sender === unsafeWindow.selfName && text.trim().toLowerCase() === "/sam") {
                    void this.#toggleSAM().catch(() => {});
                    continue;
                }
                if (sender === unsafeWindow.selfName && text.trim().toLowerCase() === "/samdebug") {
                    unsafeWindow.gameChat?.systemMessage?.(
                        `S/A debug: received=${this.#receivedFromOthers} ` +
                        `teams=${Boolean(unsafeWindow.quiz?.teamMode)} avatars=${this.#playerContainers.size}`
                    );
                    continue;
                }
                if (text.trim().toLowerCase() === "/sam ver") {
                    // qualquer pessoa pode pedir; ignora a mesma mensagem entregue duas vezes
                    if (Date.now() - (this.#lastVersionAsk.get(sender) ?? 0) > 500) {
                        this.#lastVersionAsk.set(sender, Date.now());
                        this.#chatSend(`S/A version: ${SCRIPT_VERSION}`, false);
                    }
                    continue;
                }
                const mode = /^\/sam mode ([12])$/i.exec(text.trim());
                if (mode) {
                    this.#setMode(Number(mode[1]), sender);
                    continue;
                }
                if (sender === unsafeWindow.selfName && this.#handleExtraCommand(text)) continue;
                if (text.startsWith(this.#SIGNATURE + "x|")) {
                    this.#receivePoints(sender, text);
                    continue;
                }
                if (!text.startsWith(this.#SIGNATURE)) {
                    this.#handleCharacterChat(sender, text);
                    continue;
                }
                if (sender !== unsafeWindow.selfName) this.#receivedFromOthers++;
                this.#processSignedMessage(sender, text.substring(this.#SIGNATURE.length), teamNumber ?? null);
            }
        }

        #processSignedMessage(sender, content, teamNumber = null) {
            const header = content.substring(0, 2);
            const body = content.substring(2);
            const h = this.#HEADERS;

            const actions = {
                [`${h.hint}${h.artist}`]:  () => this.#handleHintArtist(sender, body, teamNumber),
                [`${h.hash}${h.song}`]:    () => this.#playerHashes.song.set(sender, body),
                [`${h.hash}${h.character}`]: () => this.#playerHashes.character.set(sender, body),
                [`${h.hash}${h.artist}`]:  () => this.#playerHashes.artist.set(sender, body),
                [`${h.reveal}${h.song}`]:   () => this.#handleReveal(sender, body, "song"),
                [`${h.reveal}${h.character}`]: () => this.#handleReveal(sender, body, "character"),
                [`${h.reveal}${h.artist}`]: () => this.#handleReveal(sender, body, "artist"),
                [`${h.team}${h.song}`]:     () => this.#handleTeamReveal(sender, body, "song"),
                [`${h.team}${h.character}`]: () => this.#handleTeamReveal(sender, body, "character"),
                [`${h.team}${h.artist}`]:   () => this.#handleTeamReveal(sender, body, "artist"),
                [`${h.preview}${h.song}`]:  () => this.#handleTeamPreview(sender, body, "song"),
                [`${h.preview}${h.character}`]: () => this.#handleTeamPreview(sender, body, "character"),
                [`${h.preview}${h.artist}`]:() => this.#handleTeamPreview(sender, body, "artist")
            };

            if (actions[header]) actions[header]();
        }

        #handleReveal(sender, content, kind) {
            this.#playerAnswers[kind].set(sender, content);
            this.#pendingReveals[kind].set(sender, content);
            this.#flushPendingReveal(kind);
            this.#scoreLate(kind);
        }

        #scoreLate(kind) {
            const info = this.#officialInfo;
            if (!info) return;
            this.#evaluateAndScore(kind, kind === "song" ? info.songName : info.artist);
            this.#updateScoreboard();
        }

        #handleTeamReveal(sender, content, kind) {
            this.#playerAnswers[kind].set(sender, content);
            this.#showPlayerAnswer(sender, content, kind);
            this.#scoreLate(kind);

            if (unsafeWindow.quiz?.teamMode && kind === "artist" && this.#isInMyTeam(sender)) {
                this.#refreshHintUI(unsafeWindow.selfName);
            }
        }

        #handleTeamPreview(sender, content, kind) {
            if (sender === unsafeWindow.selfName) return;

            this.#playerAnswers[kind].set(sender, content);

            if (this.#isInMyTeam(sender)) {
                this.#showPlayerAnswer(sender, content, kind, "typing");
                this.#tryAutoTitle();
            }

            if (unsafeWindow.quiz?.teamMode && kind === "artist" && this.#isInMyTeam(sender)) {
                this.#refreshHintUI(unsafeWindow.selfName);
            }
        }

        #flushPendingReveal(kind) {
            const pending = this.#pendingReveals[kind];
            pending.forEach((value, player) => this.#showPlayerAnswer(player, value, kind));
            pending.clear();
        }

        // =========================
        // AUTO TITLE
        // =========================
        // Cada artista ou grupo precisa do próprio nome ou de todos os membros
        #isArtistComplete(answer) {
            const { matchedKeys, satisfiedKeys, clusters } = this.#buildArtistAnswerClusters(answer);
            return clusters.size > 0 && [...clusters.values()].every(cluster =>
                this.#evaluateArtistCluster(cluster, matchedKeys, satisfiedKeys).satisfied);
        }

        #tryAutoTitle() {
            const quiz = unsafeWindow.quiz;
            if (!autoTitle || this.#titleSent || this.#officialInfo) return;
            if (!quiz?.inQuiz || quiz.isSpectator) return;

            // só com a música atual no banco, para nunca enviar o anime errado
            const vid = this.#getVideoList().find(id => this.#songDb[id] || this.#localDb[id]);
            if (!vid) return;
            const song = this.#getSongData();
            if (!song?.[0] || !song[1]) return;

            const me = unsafeWindow.selfName;
            const songAnswers = [this.#songField?.value];
            if (quiz.teamMode) {
                songAnswers.push(...this.#getTeamMembers(me).map(p => this.#playerAnswers.song.get(p)));
            }
            if (!songAnswers.some(a => a && this.#validateSongAnswer(a))) return;

            const artist = quiz.teamMode
                ? this.#getTeamMergedArtistAnswer(me)
                : String(this.#artistField?.value ?? "");
            if (!artist.trim() || !this.#isArtistComplete(artist)) return;

            const names = GM_getValue(ANIME_NAMES_KEY, {});
            const name = names[vid] ?? names[`al:${song[4]?.anilist}`] ?? song[0];
            try {
                quiz.answerInput.setNewAnswer(name);
                this.#titleSent = true;
            } catch (e) {
                console.warn("S/A: autotitle falhou", e);
            }
        }

        // Guarda a grafia que o AMQ mostrou (ex.: "Lucky☆Star")
        #learnAnimeName(songInfo) {
            const romaji = songInfo?.animeNames?.romaji;
            const vid = this.#getVideoList()[0];
            if (!romaji || !vid) return;
            const names = GM_getValue(ANIME_NAMES_KEY, {});
            names[vid] = romaji;
            const anilist = songInfo.siteIds?.aniListId;
            if (anilist) names[`al:${anilist}`] = romaji;
            GM_setValue(ANIME_NAMES_KEY, names);
        }

        // =========================
        // ANSWER SUBMISSION
        // =========================
        #autoSubmit() {
            const song = this.#songField.value.trim();
            const artist = this.#artistField.value.replace(/[\s,]+$/, "").trim();
            if (song && !this.#currentSong) this.#submitAnswer("song", song);
            if (artist && !this.#currentArtist) this.#submitAnswer("artist", artist);
            const character = this.#characterField.value.replace(/[\s,]+$/, "").trim();
            if (character && !this.#currentCharacter) this.#submitAnswer("character", character);
        }

        #submitAnswer(kind, value) {
            const text = String(value ?? "").trim();
            this.#clearDraftTimer(kind);
            if (kind === "artist") this.#updateSelfDetectedArtists();
            this.#saveAnswerHistory(kind, text);

            // Não depende do servidor devolver a própria mensagem
            this.#playerHashes[kind].set(unsafeWindow.selfName, "local");

            const header = `${this.#HEADERS.hash}${this.#HEADERS[kind]}`;
            this.#doSubmit(header, text).then(() => {
                if (unsafeWindow.quiz?.teamMode) {
                    const teamMsg = Object.values(unsafeWindow.quiz.players).some(p => p.teamNumber !== 1);
                    this.#sendMessage(
                        this.#SIGNATURE + this.#HEADERS.team + this.#HEADERS[kind] + text,
                        teamMsg
                    );
                }
            });

            if (kind === "song") this.#currentSong = text;
            else if (kind === "artist") this.#currentArtist = text;
            else this.#currentCharacter = text;
        }

        #doSubmit(header, value) {
            const timestamp = Date.now().toString(16).toUpperCase();
            const hash = this.#hash(value, unsafeWindow.selfName, timestamp);
            const message = this.#SIGNATURE + header + hash + timestamp;
            return this.#sendMessage(message);
        }

        #answerReveal() {
            this.#lockAnswers();

            const template = (kind, val) =>
            `${this.#SIGNATURE}${this.#HEADERS.reveal}${this.#HEADERS[kind]}${val}`;

            const song = String(this.#currentSong ?? "").trim();
            const artist = String(this.#currentArtist ?? "").trim();

            if (song) this.#handleReveal(unsafeWindow.selfName, song, "song");
            if (artist) this.#handleReveal(unsafeWindow.selfName, artist, "artist");

            if (song) this.#sendMessage(template("song", song));
            if (artist) this.#sendMessage(template("artist", artist));

            const character = String(this.#currentCharacter ?? "").trim();
            if (character) {
                this.#handleReveal(unsafeWindow.selfName, character, "character");
                this.#sendMessage(template("character", character));
            }
        }

        #lockAnswers() {
            this.#playerHashesLocked.song = new Map(this.#playerHashes.song);
            this.#playerHashesLocked.artist = new Map(this.#playerHashes.artist);
            this.#playerHashesLocked.character = new Map(this.#playerHashes.character);
            this.#songField.disabled = true;
            this.#artistField.disabled = true;
            this.#characterField.disabled = true;
            if (this.#hintButton) this.#hintButton.disabled = true;
        }

    #sendMessage(msg, teamMessage = false) {
        if (this.#updateRequired || this.#updateNoticeShown) return Promise.resolve(false);
        const text = String(msg).slice(0, 150);
        this.#chatSend(text, teamMessage);
        return Promise.resolve(true);
    }

    #chatSend(msg, team) {
        try {
            unsafeWindow.socket.sendCommand({
                type: "lobby",
                command: "game chat message",
                data: { msg, teamMessage: Boolean(team) }
            });
        } catch (e) {
            console.warn("S/A: falha ao enviar pelo chat", e);
        }
    }

        // =========================
        // TEAM DRAFT
        // =========================
        #sendTeamDraft(kind, value) {
            if (!unsafeWindow.quiz?.teamMode) return;
            const text = String(value ?? "");
            if (this.#lastDraftSent[kind] === text) return;
            this.#lastDraftSent[kind] = text;

            this.#playerAnswers[kind].set(unsafeWindow.selfName, text);
            this.#showPlayerAnswer(unsafeWindow.selfName, text, kind, "typing");

            const header = `${this.#HEADERS.preview}${this.#HEADERS[kind]}`;
            this.#sendMessage(this.#SIGNATURE + header + text, true);
        }

        #queueDraftSend(kind, value) {
            this.#sendTeamDraft(kind, value);
        }

        #clearDraftTimer(kind) {
            clearTimeout(this.#draftSendTimer[kind]);
            this.#draftSendTimer[kind] = null;
        }

        #clearDraftTimers() {
            clearTimeout(this.#draftSendTimer.song);
            clearTimeout(this.#draftSendTimer.artist);
            clearTimeout(this.#draftSendTimer.character);
            this.#draftSendTimer = { song: null, artist: null, character: null };
            this.#lastDraftSent = { song: "", artist: "", character: "" };
        }

        // =========================
        // DISPLAY ON AVATARS
        // =========================
        #showPlayerAnswer(player, value, kind, state) {
            const slot = this.#playerContainers.get(player);
            if (!slot) return;
            const $container = slot[`$${kind}AnswerContainer`];
            const $text = slot[`$${kind}AnswerContainerText`];
            this.#showAnswerOnElement($container, $text, value, state);
        }

        #showAnswerOnElement($container, $text, value, state) {
            if (!$container?.[0] || !$text?.[0]) return;
            const el = $container[0];
            const textEl = $text[0];

            if (value === undefined || value === "") {
                el.classList.add("hide");
            } else {
                el.classList.remove("hide");
            }
            $text.text(value);

            const classMap = {
                true: "rightAnswer",
                false: "wrongAnswer",
                partial: "partialAnswer",
                memberComplete: "memberCompleteAnswer",
                typing: "typingAnswer"
            };

            el.classList.remove(...Object.values(classMap));
            textEl.classList.remove(...Object.values(classMap));

            el.style.removeProperty("color");
            el.style.removeProperty("filter");

            const textStyleProps = [
                "color", "filter", "text-shadow",
                "-webkit-text-stroke", "-webkit-text-fill-color",
                "background-clip", "-webkit-background-clip",
                "opacity", "font-weight", "font-style"
            ];
            for (const prop of textStyleProps) {
                textEl.style.removeProperty(prop);
            }

            if (state !== undefined && classMap[state]) {
                if (state === "partial" || state === "memberComplete") {
                    this.#ensurePartialAnswerStyle();
                }
                textEl.classList.add(classMap[state]);
            }

            unsafeWindow.fitTextToContainer($text, $container, 23, 9);
        }

        #showSong(player, value, state) {
            this.#showPlayerAnswer(player, value, "song", state);
        }

        #showArtist(player, value, state) {
            this.#showPlayerAnswer(player, value, "artist", state);
        }

        // =========================
        // ANSWER RESULTS & SCORING
        // =========================
        #answerResults(songInfo = {}) {
            this.#learnAnimeName(songInfo);
            const { artist, songName } = songInfo;
            this.#roundUnits = this.#getCharacters(songInfo);
            this.#charPending = null;
            this.#officialInfo = { artist: String(artist ?? ""), songName: String(songName ?? "") };
            this.#markSingers(this.#roundUnits);
            this.#gridUnits = null;
            this.#addAnime(songInfo.siteIds?.aniListId, songInfo.siteIds?.malId,
                [songInfo.animeNames?.romaji, songInfo.animeNames?.english, ...(songInfo.altAnimeNames ?? [])]);
            this.#unitsByOwner.clear();
            this.#unitsByKey.clear();
            this.#charUnits = this.#unitsFor(this.#myOwner());
            this.#evaluateAndScore("artist", artist);
            this.#evaluateAndScore("character", null);
            this.#evaluateAndScore("song", songName);
            this.#updateScoreboard();
            this.#invalidateArtistCache();
        }

        #evaluateAndScore(kind, correctValue) {
            const hashes = this.#playerHashes[kind];
            const scores = this.#playerScores[kind];
            const answers = this.#playerAnswers[kind];
            const isSong = kind === "song";
            const teamMode = !!unsafeWindow.quiz?.teamMode;
            const processed = this.#processedRound; // team -> { songs: Set, artists: Set }

            hashes.forEach((_, player) => {
                const answer = String(answers.get(player) ?? "");
                if (!answer || this.#scored[kind].has(player)) return;
                this.#scored[kind].add(player);
                const team = teamMode ? this.#getPlayerTeamNumber(player) : null;

                if (teamMode) {
                    if (!processed.has(team)) processed.set(team, { songs: new Set(), artists: new Set() });
                }

                if (isSong) {
                    const normalized = this.#normalizeAnswer(answer);
                    const correct = this.#validateSongAnswer(answer);
                    const teamState = teamMode ? processed.get(team) : null;
                    if (correct && (!teamMode || !teamState.songs.has(normalized))) {
                        scores.set(player, (scores.get(player) || 0) + 1);
                        if (teamMode) teamState.songs.add(normalized);
                    }
                    this.#showSong(player, answer, correct);
                } else if (kind === "artist") {
                    this.#scoreArtistAnswer(player, answer, teamMode, processed);
                } else {
                    this.#scoreCharacters(player, answer, team, processed);
                }
            });
        }

        #setMode(mode, sender) {
            if (mode === samMode) return;
            samMode = mode;
            GM_setValue(MODE_KEY, mode);
            unsafeWindow.gameChat?.systemMessage?.(`S/A: mode ${mode} enabled by ${sender}.`);
        }

        #handleExtraCommand(text) {
            const [prefix, command] = text.trim().split(/\s+/);
            if (prefix?.toLowerCase() !== "/sam") return false;
            const say = msg => unsafeWindow.gameChat?.systemMessage?.(msg);
            switch (command?.toLowerCase()) {
                case "dd":
                    ddEnabled = !ddEnabled;
                    GM_setValue(DD_KEY, ddEnabled);
                    say(`S/A dropdown: ${ddEnabled ? "✅" : "❌"}`);
                    return true;
                case "autotitle":
                case "at":
                    autoTitle = !autoTitle;
                    GM_setValue(AUTOTITLE_KEY, autoTitle);
                    say(`S/A autotitle: ${autoTitle ? "✅" : "❌"}`);
                    this.#tryAutoTitle();
                    return true;
                case "chimg":
                    showCharImages = !showCharImages;
                    GM_setValue(CHIMG_KEY, showCharImages);
                    say(`S/A character images: ${showCharImages ? "✅" : "❌"}` +
                        (unsafeWindow.quiz?.gameMode === "Ranked" ? " (disabled in Ranked)" : ""));
                    this.#gridUnits = null;
                    this.#animeTick();
                    this.#updateScoreboard();
                    return true;
                case "sync":
                    this.#sendPoints();
                    say("S/A: scoreboard sent to the room.");
                    return true;
                default:
                    return false;
            }
        }

        // Envia o placar em uma ou mais mensagens: sa-x|parte|total|nome:música:artista:personagem
        #sendPoints() {
            const { song, artist, character } = this.#playerScores;
            const names = new Set([...song.keys(), ...artist.keys(), ...character.keys()]);
            const chunks = [];
            let current = "";
            for (const name of names) {
                const item = [encodeURIComponent(name), song.get(name) || 0, artist.get(name) || 0, character.get(name) || 0].join(":");
                if (current && current.length + item.length + 1 > 130) {
                    chunks.push(current);
                    current = "";
                }
                current += (current ? "," : "") + item;
            }
            if (current) chunks.push(current);
            if (!chunks.length) chunks.push(""); // placar vazio também pede sincronização
            chunks.forEach((chunk, i) => setTimeout(() =>
                this.#chatSend(`${this.#SIGNATURE}x|${i + 1}|${chunks.length}|${chunk}|${samMode}`, false), i * 400));
        }

        #receivePoints(sender, text) {
            if (sender === unsafeWindow.selfName) return;
            const [, part, total, data = "", mode] = text.split("|");
            let pending = this.#pointParts.get(sender);
            if (!pending || part === "1") {
                pending = [];
                this.#pointParts.set(sender, pending);
            }
            pending[Number(part) - 1] = data;
            if (pending.filter(x => x !== undefined).length !== Number(total)) return;
            this.#pointParts.delete(sender);
            const snapshot = pending.join(",").split(",").map(item => item.split(":")).filter(item => item[0]);
            this.#applyPoints(sender, snapshot, Number(mode));
        }

        // O maior placar vale: sincronizo se o recebido não for menor; se o meu for maior, respondo com ele
        #applyPoints(sender, snapshot, mode) {
            const say = msg => unsafeWindow.gameChat?.systemMessage?.(msg);
            const maps = [this.#playerScores.song, this.#playerScores.artist, this.#playerScores.character];
            const sum = values => values.reduce((acc, v) => acc + (Number(v) || 0), 0);
            const mine = sum(maps.flatMap(map => [...map.values()]));
            const theirs = sum(snapshot.flatMap(([, ...values]) => values));
            clearTimeout(this.#syncReplyTimer);
            if (theirs < mine) {
                // espera aleatória: se outro com placar igual ou maior responder antes, não envio
                this.#syncReplyTimer = setTimeout(() => {
                    say(`S/A: ${sender}'s scoreboard has fewer points, sending mine.`);
                    this.#sendPoints();
                }, 500 + Math.random() * 2500);
                return;
            }
            maps.forEach(map => map.clear());
            for (const [name, ...values] of snapshot) {
                maps.forEach((map, i) => map.set(decodeURIComponent(name), Number(values[i]) || 0));
            }
            if (mode === 1 || mode === 2) this.#setMode(mode, sender);
            this.#saveScoreboard();
            this.#updateScoreboard();
            say(`S/A: scoreboard synced with ${sender}.`);
        }

        #getCharacters(songInfo) {
            const ids = songInfo?.siteIds ?? {};
            const anilist = ids.aniListId ?? songInfo?.anilistId ?? this.#getSongData()?.[4]?.anilist;
            return this.#charactersFor(anilist, ids.malId);
        }

        #charactersFor(anilist, mal) {
            let entry = anilist != null ? this.#charactersDb[String(anilist)] : null;
            if (!entry?.ok) entry = this.#charactersByMal.get(Number(mal));
            if (!entry?.ok || !Array.isArray(entry.characters)) return [];
            const animeKey = Object.keys(this.#charactersDb).find(k => this.#charactersDb[k] === entry);
            return entry.characters
                .map(c => ({
                    anime: animeKey,
                    id: String(c.id),
                    sings: false,
                    names: [...new Set([c.name?.full, ...(c.name?.alternative ?? [])].map(latinName).filter(Boolean))],
                    main: c.role === "MAIN",
                    foundBy: new Set() // time (modo times) ou jogador (solo)
                }))
                .filter(c => c.names.length);
        }

        // =========================
        // ANIMES DA MÚSICA ATUAL
        // =========================
        #addAnime(anilist, mal, names) {
            const list = names.map(animeFold).filter(Boolean);
            let anime = this.#animeList.find(a =>
                (anilist && a.anilist == anilist) || (mal && a.mal == mal));
            if (!anime) {
                if (!anilist && !mal) {
                    anime = this.#animeList.find(a => list.some(n => a.names.has(n)));
                }
                if (!anime) {
                    anime = { anilist: null, mal: null, names: new Set() };
                    this.#animeList.push(anime);
                }
            }
            anime.anilist ||= anilist || null;
            anime.mal ||= mal || null;
            list.forEach(n => anime.names.add(n));
            const learned = anilist && GM_getValue(ANIME_NAMES_KEY, {})[`al:${anilist}`];
            if (learned) anime.names.add(animeFold(learned));
        }

        // Começa pelo songDb (mesma música e artista) e completa com o AnisongDB
        #lookupSongAnimes() {
            const vid = this.#getVideoList().find(id => this.#songDb[id] || this.#localDb[id]);
            if (!vid || vid === this.#animeSongKey) return;
            this.#animeSongKey = vid;
            this.#animeList = [];
            const song = this.#getSongData();
            if (!song?.[1]) return;

            const keyOf = entry => `${animeFold(entry[1])}|${animeFold(entry[2])}`;
            if (!this.#songIndex) {
                this.#songIndex = new Map();
                for (const entry of [...Object.values(this.#songDb), ...Object.values(this.#localDb)]) {
                    if (!Array.isArray(entry)) continue;
                    const key = keyOf(entry);
                    if (!this.#songIndex.has(key)) this.#songIndex.set(key, []);
                    this.#songIndex.get(key).push(entry);
                }
            }
            for (const entry of [song, ...(this.#songIndex.get(keyOf(song)) ?? [])]) {
                this.#addAnime(entry[4]?.anilist, null, [entry[0]]);
            }
            void this.#fetchSongAnimes(vid, song);
        }

        async #fetchSongAnimes(vid, song) {
            const files = new Set(this.#getVideoList().map(fileName));
            try {
                const res = await fetch("https://anisongdb.com/api/search_request", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        and_logic: false,
                        ignore_duplicate: false,
                        song_name_search_filter: { search: String(song[1]), partial_match: false }
                    })
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const rows = await res.json();
                if (this.#animeSongKey !== vid) return; // a música já mudou

                // acha a linha desta música (pelo arquivo, senão pelo artista) e pega o amqSongId
                let current = rows.filter(r => [r.HQ, r.MQ, r.audio].some(u => u && files.has(fileName(u))));
                if (!current.length) current = rows.filter(r => animeFold(r.songArtist) === animeFold(song[2]));
                const songIds = new Set(current.map(r => r.amqSongId).filter(x => x != null));
                for (const r of rows) {
                    if (!current.includes(r) && !songIds.has(r.amqSongId)) continue;
                    this.#addAnime(r.linked_ids?.anilist, r.linked_ids?.myanimelist,
                        [r.animeJPName, r.animeENName, ...[r.animeAltName ?? []].flat()]);
                }
            } catch (e) {
                console.warn("S/A: AnisongDB não respondeu, usando só o songDb", e);
            }
        }

        #storeAnimeAnswers(answers) {
            for (const { gamePlayerId, answer } of answers ?? []) {
                const player = unsafeWindow.quiz?.players?.[gamePlayerId];
                const name = player?._name ?? player?.name;
                if (!name) continue;
                this.#animeAnswers.delete(name); // o último envio fica no fim
                this.#animeAnswers.set(name, String(answer ?? ""));
            }
        }

        #myOwner() {
            const me = unsafeWindow.selfName;
            return unsafeWindow.quiz?.teamMode ? this.#getPlayerTeamNumber(me) : me;
        }

        #answersOf(owner, except) {
            const names = unsafeWindow.quiz?.teamMode
                ? [...this.#animeAnswers.keys()].filter(n => this.#getPlayerTeamNumber(n) === owner)
                : [owner];
            return names.filter(n => n !== except).map(n => this.#animeAnswers.get(n)).filter(Boolean);
        }

        #matchAnimes(answers) {
            const wanted = new Set(answers.map(animeFold).filter(Boolean));
            return this.#animeList.filter(a => [...a.names].some(n => wanted.has(n)));
        }

        #unitsForAnimes(animes) {
            const seen = new Set();
            return animes
                .flatMap(a => this.#charactersFor(a.anilist, a.mal))
                .filter(u => !seen.has(u.id) && seen.add(u.id))
                .sort((a, b) => b.main - a.main);
        }

        // Personagens que valem ponto: os do anime que o jogador/time digitou, senão os da rodada
        #unitsFor(owner) {
            let units = this.#unitsByOwner.get(owner);
            if (units) return units;
            const animes = this.#matchAnimes(this.#answersOf(owner));
            const key = animes.map(a => a.anilist ?? `mal${a.mal}`).sort().join(",");
            units = key ? this.#unitsByKey.get(key) : this.#roundUnits;
            if (!units) {
                units = this.#unitsForAnimes(animes);
                this.#markSingers(units);
                if (!units.length) units = this.#roundUnits;
                this.#unitsByKey.set(key, units);
            }
            this.#unitsByOwner.set(owner, units);
            return units;
        }

        // Anime(s) com esse nome exato, esteja certo ou não
        #findAnimes(name) {
            const key = animeFold(name);
            if (!key) return [];
            if (this.#nameCache.has(key)) return this.#nameCache.get(key);

            if (!this.#nameIndex) {
                this.#nameIndex = new Map();
                const add = (title, anilist) => {
                    const fold = animeFold(title);
                    if (!fold || !anilist) return;
                    if (!this.#nameIndex.has(fold)) this.#nameIndex.set(fold, new Set());
                    this.#nameIndex.get(fold).add(Number(anilist));
                };
                for (const entry of [...Object.values(this.#songDb), ...Object.values(this.#localDb)]) {
                    if (Array.isArray(entry)) add(entry[0], entry[4]?.anilist);
                }
                for (const [id, title] of Object.entries(GM_getValue(ANIME_NAMES_KEY, {}))) {
                    if (id.startsWith("al:")) add(title, id.slice(3));
                }
            }
            const animes = [...(this.#nameIndex.get(key) ?? [])].map(anilist => ({ anilist }));
            this.#nameCache.set(key, animes);
            // nome em inglês ou alternativo: só consulta se for um anime da lista do AMQ, não um pedaço
            const list = unsafeWindow.quiz?.answerInput?.typingInput?.autoCompleteController?.list;
            if (!this.#amqNames && list?.length) this.#amqNames = new Set(list.map(animeFold));
            if (!animes.length && (this.#amqNames?.has(key) ?? true)) void this.#fetchAnimeByName(name, key);
            return animes;
        }

        async #fetchAnimeByName(name, key) {
            try {
                const res = await fetch("https://anisongdb.com/api/search_request", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                        and_logic: false,
                        ignore_duplicate: false,
                        anime_search_filter: { search: name, partial_match: false }
                    })
                });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const found = new Map();
                for (const r of await res.json()) {
                    const names = [r.animeJPName, r.animeENName, ...[r.animeAltName ?? []].flat()];
                    if (!names.some(n => animeFold(n) === key)) continue;
                    const anilist = r.linked_ids?.anilist, mal = r.linked_ids?.myanimelist;
                    if (anilist || mal) found.set(anilist ?? `mal${mal}`, { anilist, mal });
                }
                this.#nameCache.set(key, [...found.values()]);
                // mostra na hora, sem esperar o ciclo de 0,5s
                if (found.size) {
                    this.#animeTick();
                    this.#updateScoreboard();
                }
            } catch (e) {
                console.warn("S/A: busca do anime no AnisongDB", e);
                setTimeout(() => this.#nameCache.delete(key), 60000);
            }
        }

        // Reage rápido ao que digito, sem esperar o ciclo de 0,5s
        #watchAnimeInput() {
            if (!this.#enabled || !showCharImages || this.#officialInfo || !unsafeWindow.quiz?.inQuiz) return;
            const typed = this.#typed;
            const text = String(document.getElementById("qpAnswerInput")?.value ?? "").trim();
            if (text === typed.text && (text === typed.stable || Date.now() - typed.since < 250)) return;
            this.#animeTick();
            if (typed.stable === text) this.#updateScoreboard();
        }

        // Durante o chute: animes da música (para os pontos) e a grade de imagens
        #animeTick() {
            const quiz = unsafeWindow.quiz;
            if (!this.#enabled || !quiz?.inQuiz || this.#officialInfo) return; // desligado: não consulta nada
            this.#lookupSongAnimes();
            this.#gridUnits = null;
            this.#gridChoices = [];
            if (!showCharImages || quiz.isSpectator || quiz.gameMode === "Ranked") return;

            // meu texto só vale depois de 0,25s parado (evita "K" enquanto digito "Kaguya")
            const typed = this.#typed;
            const text = String(document.getElementById("qpAnswerInput")?.value ?? "").trim();
            if (text !== typed.text) {
                typed.text = text;
                typed.since = Date.now();
            } else if (text !== typed.stable && Date.now() - typed.since >= 250) {
                typed.stable = text;
                this.#gridPick = null;
            }

            // primeiro o meu, depois os do time do envio mais recente ao mais antigo
            const team = quiz.teamMode
                ? this.#answersOf(this.#myOwner(), unsafeWindow.selfName).reverse()
                : [];
            const seen = new Set();
            for (const name of [typed.stable, ...team]) {
                const key = animeFold(name);
                if (!key || seen.has(key)) continue;
                seen.add(key);
                let units = this.#unitsCache.get(key);
                if (!units) {
                    units = this.#unitsForAnimes(this.#findAnimes(name));
                    if (units.length) this.#unitsCache.set(key, units);
                }
                if (units.length) this.#gridChoices.push({ key, name, units });
            }

            // só um anime por vez na tela, para não travar
            const choice = this.#gridChoices.find(c => c.key === this.#gridPick) ?? this.#gridChoices[0];
            if (!choice) return;
            this.#gridUnits = choice.units;
            void this.#loadGridImages(choice.units);
        }

        async #loadGridImages(units) {
            const missing = units.map(u => u.id)
                .filter(id => !characterImages.has(id) && !this.#imagesAsked.has(id));
            missing.forEach(id => this.#imagesAsked.add(id));
            for (let i = 0; i < missing.length; i += 50) {
                const batch = missing.slice(i, i + 50);
                try {
                    await loadCharacterImage(batch[0], batch);
                    this.#updateScoreboard();
                } catch (e) {
                    console.warn("S/A: imagens dos personagens", e);
                    setTimeout(() => batch.forEach(id => this.#imagesAsked.delete(id)), 60000);
                }
            }
        }

        // Grade 2x2 (rolável), só imagens
        #renderCharacterGrid(box, units) {
            const minimized = GM_getValue("sam_ch_list_min", false);
            const items = units.map(u => ({ id: u.id, url: characterImages.get(u.id) }))
                .filter(item => item.url && !item.url.includes("default.jpg"));
            const choices = this.#gridChoices;
            const index = Math.max(0, choices.findIndex(c => c.units === units));
            const name = choices[index]?.name ?? "";
            const key = JSON.stringify(["grid", minimized, name, choices.length, items]);
            if (box.dataset.key === key) return;
            box.dataset.key = key;

            const scroll = box.dataset.anime === name ? box.lastElementChild?.scrollTop ?? 0 : 0;
            box.dataset.anime = name;
            const title = document.createElement("div");
            title.textContent = `${minimized ? "▸" : "▾"} Characters`;
            title.style.cssText = "cursor:pointer;font-weight:bold;text-align:center;user-select:none";
            title.onclick = () => {
                GM_setValue("sam_ch_list_min", !minimized);
                this.#updateScoreboard();
            };

            // anime mostrado; com mais de um no time, clique para trocar
            const label = document.createElement("div");
            label.textContent = choices.length > 1 ? `⇄ ${name} (${index + 1}/${choices.length})` : name;
            label.style.cssText = "text-align:center;user-select:none;opacity:.85";
            if (choices.length > 1) {
                label.style.cursor = "pointer";
                label.onclick = () => {
                    this.#gridPick = choices[(index + 1) % choices.length].key;
                    this.#animeTick();
                    this.#updateScoreboard();
                };
            }

            const list = document.createElement("div");
            list.dataset.grid = "1";
            list.style.cssText = "position:relative;grid-template-columns:1fr 1fr;gap:3px;align-content:start;max-height:260px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#6f6f6f #333";
            list.style.display = minimized ? "none" : "grid";
            for (const { id, url } of items) {
                const cell = document.createElement("div");
                cell.dataset.id = id;
                cell.style.cssText = "position:relative;min-height:0;overflow:hidden";
                const img = document.createElement("img");
                img.style.cssText = "display:block;width:100%;height:100%;object-fit:cover;object-position:top";
                img.loading = "lazy";
                img.decoding = "async";
                img.src = url;
                const check = document.createElement("div"); // já foi escrito
                check.textContent = "✔";
                check.style.cssText = "position:absolute;inset:0;display:none;align-items:center;justify-content:center;background:rgba(46,204,113,.45);color:#fff;font-size:40px;text-shadow:0 0 5px #000";
                cell.append(img, check);
                list.appendChild(cell);
            }
            if (!items.length) list.textContent = "Loading…";
            hideCharacterImage();
            box.replaceChildren(title, label, list);
            list.scrollTop = scroll;
        }

        #matchesCharacter(answer, unit) {
            return samMode === 2
                ? unit.names.some(name => strictContains(answer, name))
                : validCharName(answer, unit.names);
        }

        // Marca na grade os personagens já escritos por mim ou pelo time
        #markGrid(shell) {
            const list = shell.querySelector("#sam-ch-list")?.lastElementChild;
            if (!list?.dataset.grid || !this.#gridUnits) return;

            const me = unsafeWindow.selfName;
            const answers = [this.#characterField?.value, this.#currentCharacter];
            if (unsafeWindow.quiz?.teamMode) {
                for (const name of this.#getTeamMembers(me)) {
                    if (name !== me) answers.push(this.#playerAnswers.character.get(name));
                }
            }
            const typed = answers.map(a => String(a ?? "").trim()).filter(Boolean);
            const units = new Map(this.#gridUnits.map(u => [u.id, u]));

            const cells = [...list.children].filter(cell => cell.dataset.id);
            let changed = false;
            for (const cell of cells) {
                const unit = units.get(cell.dataset.id);
                const done = !!unit && typed.some(a => this.#matchesCharacter(a, unit));
                if (done === !!cell.dataset.done) continue;
                changed = true;
                cell.dataset.done = done ? "1" : "";
                cell.lastElementChild.style.display = done ? "flex" : "none";
            }
            // rola só quando uma marca muda, para não brigar com a rolagem manual
            if (changed) this.#scrollGrid(list, cells);
        }

        // Quando todos os visíveis já foram escritos, vai para o próximo que falta
        #scrollGrid(list, cells) {
            if (!list.clientHeight) return; // minimizada
            const top = list.scrollTop;
            const visible = cells.filter(cell => {
                const middle = cell.offsetTop + cell.offsetHeight / 2;
                return middle > top && middle < top + list.clientHeight;
            });
            if (!visible.length || visible.some(cell => !cell.dataset.done)) return;
            const after = cells.slice(cells.indexOf(visible[visible.length - 1]) + 1);
            const next = after.find(cell => !cell.dataset.done) ?? cells.find(cell => !cell.dataset.done);
            if (next) list.scrollTo({ top: next.offsetTop, behavior: "smooth" });
        }

        // Marca os personagens cuja voz está entre os artistas (ou membros dos grupos)
        #markSingers(units) {
            const song = this.#getSongData();
            if (!song) return;
            const blocks = song[3]?.length ? song[3] : [[song[2]]];
            const names = [song[2], this.#officialInfo?.artist];
            for (const block of blocks) {
                names.push(...[block].flat(), ...this.#expandAliasTree(block, String(song[1] ?? "")).flat());
            }
            const keys = new Set();
            for (const name of names) {
                const text = String(name ?? "");
                // "Personagem (CV: Fulano)" e "Elza starring ReoNa"
                const voices = [...text.matchAll(/(?:CV|Vo)\s*[.:：]\s*([^()]+)/gi)].map(m => m[1]);
                [text, ...voices, ...text.split(/\s+(?:starring|feat\.?|ft\.)\s+/i)]
                    .forEach(part => keys.add(voiceKey(part)));
            }
            keys.delete("");
            for (const unit of units) {
                // "Narrator" é o mesmo id em centenas de animes: nunca usa as vozes dos outros
                const voices = this.#characterVoices.get(`${unit.anime}/${unit.id}`)
                    ?? (unit.names[0] === "Narrator" ? null : this.#characterVoices.get(unit.id));
                unit.sings = [...(voices ?? [])].some(key => keys.has(key));
            }
        }

        // 1 ponto por personagem; em times, cada personagem conta uma vez por time
        #scoreCharacters(player, answer, team, processed) {
            let teamSet = null;
            if (team !== null) {
                const state = processed.get(team);
                teamSet = state.characters ??= new Set();
            }
            let gained = 0;
            let matched = false;
            this.#unitsFor(team ?? player).forEach(unit => {
                if (!this.#matchesCharacter(answer, unit)) return;
                matched = true;
                unit.foundBy.add(team ?? player);
                if (teamSet?.has(unit.id)) return;
                teamSet?.add(unit.id);
                gained++;
            });
            const slot = this.#playerContainers.get(player);
            if (slot) {
                this.#showAnswerOnElement(slot.$characterAnswerContainer,
                    slot.$characterAnswerContainerText, answer, matched);
            }
            if (!gained) return;
            const scores = this.#playerScores.character;
            scores.set(player, (scores.get(player) || 0) + gained);
            this.#saveScoreboard();
        }

        // /wch /cch /ach: só quem digitou o comando envia, na hora.
        // Em times, o resultado é o do próprio time e vai pelo chat do time.
        #handleCharacterChat(sender, message) {
            const me = unsafeWindow.selfName;
            if (sender !== me) return;
            const cmd = String(message ?? "").trim().toLowerCase();
            if (cmd === "next") {
                if (this.#charPending) this.#sendCharacterBurst();
                return;
            }
            if (!["/wch", "/cch", "/ach"].includes(cmd)) return;
            // evita resposta dupla se o AMQ entregar a mesma mensagem duas vezes
            if (cmd === this.#charLastCmd && Date.now() - this.#charLastCmdAt < 500) return;
            this.#charLastCmd = cmd;
            this.#charLastCmdAt = Date.now();

            const teamMode = !!unsafeWindow.quiz?.teamMode;
            const owner = teamMode ? this.#getPlayerTeamNumber(me) : me;
            const lines = this.#charUnits
                .map(u => ({ names: u.names, found: u.foundBy.has(owner) }))
                .filter(u => cmd === "/ach" || (cmd === "/cch") === u.found)
                .flatMap(u => charMessageLines(u.found, u.names));
            if (!lines.length) lines.push(this.#charUnits.length ? "❌ No characters in this list" : "❌ (No Data)");
            this.#charPending = { lines, idx: 0, team: teamMode };
            this.#sendCharacterBurst();
        }

        #sendCharacterBurst() {
            const pending = this.#charPending;
            if (!pending) return;
            const remaining = pending.lines.length - pending.idx;
            const budget = remaining <= CHAT_BURST ? remaining : CHAT_BURST - 1;
            pending.lines.slice(pending.idx, pending.idx + budget).forEach(line => this.#chatSend(line, pending.team));
            pending.idx += budget;
            const left = pending.lines.length - pending.idx;
            if (left) this.#chatSend(`Type "next" for ${left} more characters.`, pending.team);
            else this.#charPending = null;
        }

        #scoreArtistAnswer(player, answer, teamMode, processed) {
            const scores = this.#playerScores.artist;
            const evaluation = this.#getArtistAnswerEvaluation(answer);
            const state = evaluation.state;
            const { matchedKeys, satisfiedKeys, clusters } = this.#buildArtistAnswerClusters(answer);

            const hinted = this.#getHintedMap(player);
            const submitTs = this.#getArtistSubmitTimestamp(player);
            const teamState = teamMode ? processed.get(this.#getPlayerTeamNumber(player)) : null;

            let gained = 0;
            const credited = new Set();
            let hasMemberCluster = false;
            let allMemberClustersComplete = true;

            const addCredit = (entry, amount = 1) => {
                const key = this.#getArtistEntryEntityKey(entry);
                if (!key || credited.has(key) || (teamMode && teamState.artists.has(key))) return;
                credited.add(key);
                const hintTs = hinted.get(key);
                const multiplier = (typeof hintTs === "number" && submitTs !== null && hintTs <= submitTs) ? 0.5 : 1;
                gained += amount * multiplier;
                if (teamMode) teamState.artists.add(key);
            };

            for (const cluster of clusters.values()) {
                const result = this.#evaluateArtistCluster(cluster, matchedKeys, satisfiedKeys);
                const realMembers = cluster.members.filter(m => !m.isGroupAlias);

                if (!realMembers.length) {
                    if (result.satisfied) addCredit(cluster.groupPrimary || cluster.primaries[0], 1);
                    continue;
                }

                hasMemberCluster = true;
                if (result.satisfiedRealMembers.length !== realMembers.length) allMemberClustersComplete = false;

                if (result.matchedRealMembers.length) {
                    result.matchedRealMembers.forEach(m => addCredit(m, 1));
                } else if (result.groupMatched || result.matchedGroupAliasMembers.length || result.matchedPrimaries.length) {
                    addCredit(cluster.groupPrimary || cluster.primaries[0], 1);
                }
            }

            if (gained > 0) scores.set(player, (scores.get(player) || 0) + gained);

            const visualAnswer = teamMode ? this.#getTeamMergedArtistAnswer(player) : answer;
            const visualState = teamMode
            ? this.#getArtistAnswerEvaluation(visualAnswer).state
            : state;

            this.#showArtist(player, answer, visualState);
        }

        #getPlayerTeamNumber(sender) {
            const team = Number(this.#playerTeams.get(sender) ?? 1);
            return Number.isFinite(team) ? team : 1;
        }

        #getTeamMembers(sender) {
            const teamNumber = this.#getPlayerTeamNumber(sender);
            const members = [...this.#playerTeams.entries()]
            .filter(([, num]) => Number(num ?? 1) === teamNumber)
            .map(([name]) => name);
            return members.length ? members : [sender];
        }

        #getTeamMergedArtistAnswer(player = unsafeWindow.selfName) {
            if (!unsafeWindow.quiz?.teamMode) {
                return String(this.#artistField?.value ?? "");
            }

            const members = this.#getTeamMembers(player);
            return members
                .map(member => String(this.#playerAnswers.artist.get(member) ?? ""))
                .filter(Boolean)
                .join(" ");
        }

        // =========================
        // HINT SYSTEM
        // =========================
        #getHintScopeKey(player, teamNumber = null) {
            if (unsafeWindow.quiz?.teamMode) {
                const team = Number.isFinite(teamNumber) ? Number(teamNumber) : this.#getPlayerTeamNumber(player);
                return `team:${team}`;
            }
            return `solo:${player ?? unsafeWindow.selfName}`;
        }

        #handleHintArtist(sender, content, teamNumber = null) {
            if (sender === unsafeWindow.selfName) return;

            let data = null;
            try {
                data = JSON.parse(String(content ?? ""));
            } catch {
                data = null;
            }

            const myTeam = this.#getPlayerTeamNumber(unsafeWindow.selfName);
            const senderTeam = Number.isFinite(Number(data?.teamNumber))
            ? Number(data.teamNumber)
            : Number.isFinite(Number(teamNumber))
            ? Number(teamNumber)
            : this.#getPlayerTeamNumber(sender);

            let roundKey = String(data?.roundKey ?? "").trim();
            let artistKey = String(data?.artistKey ?? "").trim();
            const hintTs = Number(data?.hintTs ?? 0) || Date.now();

            if (!roundKey) roundKey = this.#getRoundKey() ?? "";
            if (!artistKey) artistKey = this.#getRemainingHintArtistKey(sender) ?? "";

            if (!roundKey || !artistKey) return;

            this.#applyHint(
                sender,
                roundKey,
                artistKey,
                hintTs,
                unsafeWindow.quiz?.teamMode ? senderTeam === myTeam : false,
                senderTeam
            );
        }

        #useHint(kind = "primary", propagate = true) {
            this.#updateSelfDetectedArtists();

            const candidates = this.#getAvailableHintEntries(kind);
            if (!candidates.length) {
                this.#renderHintStatusForSender(unsafeWindow.selfName, "done ✔️");
                this.#syncHintButtonVisibility();
                return;
            }

            const roundKey = this.#getRoundKey();
            if (!roundKey) {
                this.#renderHintStatus("Hint: sem música atual");
                return;
            }

            const chosen = candidates[0];
            const hintTs = Date.now();
            const teamNumber = unsafeWindow.quiz?.teamMode ? this.#getPlayerTeamNumber(unsafeWindow.selfName) : null;

            this.#applyHint(unsafeWindow.selfName, roundKey, chosen.key, hintTs, true, teamNumber);

            if (propagate) {
                // roundKey e artistKey são recalculados por quem recebe
                const payload = JSON.stringify({ hintTs, teamNumber });
                this.#sendMessage(
                    this.#SIGNATURE + this.#HEADERS.hint + this.#HEADERS.artist + payload,
                    !!unsafeWindow.quiz?.teamMode
                );
            }
        }

        #isInMyTeam(player) {
            if (!unsafeWindow.quiz?.teamMode) return player === unsafeWindow.selfName;
            return this.#getPlayerTeamNumber(player) === this.#getPlayerTeamNumber(unsafeWindow.selfName);
        }

        #applyHint(player, roundKey, artistKey, hintTs, showStatus = true, teamNumber = null) {
            if (!roundKey || roundKey !== this.#getRoundKey()) return;

            const entry = this.#getArtistEntryByKey(String(artistKey ?? "").trim());
            if (!entry) {
                return;
            }

            const entityKey = this.#getArtistEntryEntityKey(entry);
            if (!entityKey) return;

            const hinted = this.#getHintedMap(player, teamNumber);
            hinted.set(entityKey, Number(hintTs) || Date.now());
            const scope = unsafeWindow.quiz?.teamMode ? `time ${this.#getPlayerTeamNumber(player)}` : player;

            if (showStatus) {
                this.#refreshHintUI(unsafeWindow.quiz?.teamMode ? unsafeWindow.selfName : player);
            } else {
                this.#syncHintButtonVisibility();
            }
        }

        #getHintedMap(player, teamNumber = null) {
            const scopeKey = this.#getHintScopeKey(player, teamNumber);

            if (unsafeWindow.quiz?.teamMode) {
                if (!this.#teamHintedArtists.has(scopeKey)) {
                    this.#teamHintedArtists.set(scopeKey, new Map());
                }
                return this.#teamHintedArtists.get(scopeKey);
            }

            if (!this.#selfHintedArtists.has(scopeKey)) {
                this.#selfHintedArtists.set(scopeKey, new Map());
            }
            return this.#selfHintedArtists.get(scopeKey);
        }

        #getAvailableHintEntries(kind = "primary") {
            const hinted = this.#getHintedMap(unsafeWindow.selfName);

            return this.#getEntriesByKind(kind).filter(entry => {
                if (kind === "member" && entry.isGroupAlias) return false;

                const entityKey = this.#getArtistEntryEntityKey(entry);
                return (
                    entityKey &&
                    !hinted.has(entityKey) &&
                    !this.#selfDetectedArtists.has(entityKey)
                );
            });
        }

        #getRemainingHintArtistKey(sender) {
            const allEntries = this.#buildArtistEntries();
            const hinted = this.#getHintedMap(sender);
            const teamAnswer = this.#getTeamMergedArtistAnswer(sender);
            const solvedEntityKeys = teamAnswer
            ? this.#getDetectedArtistEntityKeys(teamAnswer)
            : new Set();

            const remaining = allEntries.filter(entry => {
                const entityKey = this.#getArtistEntryEntityKey(entry);
                return entityKey && !hinted.has(entityKey) && !solvedEntityKeys.has(entityKey);
            });

            return remaining[0]?.key ?? null;
        }

        #buildHintStatusText(sender, extraSuffix = "") {
            const hinted = this.#getHintedMap(sender);
            const entriesByEntityKey = new Map(
                this.#buildArtistEntries().map(entry => [
                    this.#getArtistEntryEntityKey(entry),
                    entry
                ])
            );

            const labels = [];
            if (hinted) {
                hinted.forEach((_, entityKey) => {
                    const entry = entriesByEntityKey.get(entityKey);
                    if (!entry) return;

                    const isDetected =
                          sender === unsafeWindow.selfName &&
                          this.#selfDetectedArtists.has(entityKey);

                    const label = this.#escapeHtml(this.#formatHintLabel(entry.display));

                    if (isDetected) {
                        labels.push("✅");
                    } else if (entry.isNestedGroup) {
                        labels.push(`<span style="color:#6ad66a;font-weight:bold;">${label}</span>`);
                    } else if (entry.kind === "member") {
                        labels.push(`<span style="color:#73b9ff;">${label}</span>`);
                    } else {
                        labels.push(label);
                    }
                });
            }

            let text = labels.length ? `Hint: ${labels.join(", ")}` : "Hint: -";
            if (extraSuffix) {
                const suffix = this.#escapeHtml(extraSuffix);
                text = text === "Hint: -" ? `Hint: ${suffix}` : `${text}, ${suffix}`;
            }
            return text;
        }

        #renderHintStatusForSender(sender, extraSuffix = "") {
            this.#renderHintStatusHtml(this.#buildHintStatusText(sender, extraSuffix));
        }

        #refreshHintUI(sender = unsafeWindow.selfName, extraSuffix = "") {
            this.#updateSelfDetectedArtists();
            this.#renderHintStatusForSender(sender, extraSuffix);
            this.#syncHintButtonVisibility();
        }

        #getArtistSubmitTimestamp(player) {
            const hash =
                  this.#playerHashes.artist.get(player) ??
                  this.#playerHashesLocked.artist.get(player);
            if (!hash || hash.length <= 16) return null;
            const ts = parseInt(hash.substring(16), 16);
            return Number.isFinite(ts) ? ts : null;
        }

        #updateSelfDetectedArtists() {
            const value = unsafeWindow.quiz?.teamMode
            ? this.#getTeamMergedArtistAnswer(unsafeWindow.selfName)
            : (this.#artistField?.value ?? "");

            this.#selfDetectedArtists = this.#getDetectedArtistEntityKeys(value);
        }

        // =========================
        // HINT UI STATUS
        // =========================
        #renderHintStatus(text = "Hint: -") {
            if (this.#hintStatusElement) this.#hintStatusElement.textContent = text;
        }

        #renderHintStatusHtml(html) {
            if (this.#hintStatusElement) this.#hintStatusElement.innerHTML = html;
        }

        #formatHintLabel(artistName) {
    const initials = String(artistName ?? "")
        .trim()
        .split(" ")
        .filter(Boolean)
        .map(word => word[0])
        .join(" ");
    return initials || artistName;
}

        // =========================
        // SCOREBOARD UI
        // =========================
        #createScoreboard() {
            const toolbar = document.createElement("div");
            toolbar.style.cssText = "display:flex;align-items:center;gap:4px;padding:2px 6px;font-size:12px;flex-shrink:0;text-align:left";

            const status = document.createElement("div");
            status.style.cssText = "flex:1;min-width:0;line-height:1.25;overflow-wrap:anywhere";
            status.textContent = "Hint: -";

            const makeButton = (icon, title, kind) => {
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = icon;
                button.title = title;
                button.style.cssText = "background:transparent;border:none;color:inherit;padding:0;width:24px;height:20px;cursor:pointer;flex-shrink:0";
                button.onclick = () => this.#useHint(kind);
                return button;
            };

            this.#hintButton = makeButton("💀", "Hint", "primary");
            this.#splitHintButton = makeButton("👥", "Members", "member");
            this.#hintStatusElement = status;
            toolbar.append(status, this.#hintButton, this.#splitHintButton);
            this.#scoreboardElement = toolbar;
            this.#syncHintButtonVisibility();
        }

        #updateScoreboard() {
            const quiz = unsafeWindow.quiz;
            enableScript = this.#enabled;
            if (!enableScript) {
                clearScoreboard();
                return;
            }
            if (!this.#scoreboardElement || !quiz?.scoreboard?.playerEntries || !ensureScoreboard(false)) return;

            const shell = document.getElementById(SA_SCOREBOARD_ID);
            const entriesEl = document.getElementById(SA_SCOREBOARD_ENTRIES_ID);
            if (!shell || !entriesEl) return;
            this.#scoreboardElement.style.display = "flex";
            if (this.#scoreboardElement.parentElement !== shell) shell.insertBefore(this.#scoreboardElement, entriesEl);

            const teamMode = !!quiz.teamMode;
            const teamTotals = new Map();
            const items = [];
            for (const entryId in quiz.scoreboard.playerEntries) {
                const entry = quiz.scoreboard.playerEntries[entryId];
                const origEntryEl = entry?.$entry?.[0];
                const player = quiz.players?.[entryId];
                if (!origEntryEl || !player) continue;
                const name = player.name ?? player._name;
                const song = Number(this.#playerScores.song.get(name) ?? 0);
                const artist = Number(this.#playerScores.artist.get(name) ?? 0);
                const character = Number(this.#playerScores.character.get(name) ?? 0);
                const team = teamMode ? Number(player.teamNumber ?? 1) : null;
                if (teamMode) {
                    const t = teamTotals.get(team) ?? { song: 0, artist: 0, character: 0 };
                    t.song += song;
                    t.artist += artist;
                    t.character += character;
                    teamTotals.set(team, t);
                }
                items.push({ entryId, entry, origEntryEl, name, team, song, artist, character });
            }

            // Em times, cada membro mostra o total do time
            for (const item of items) {
                if (teamMode) Object.assign(item, teamTotals.get(item.team));
                item.total = item.song + item.artist;
            }
            items.sort((a, b) =>
                b.total - a.total || (a.team ?? 0) - (b.team ?? 0) || a.name.localeCompare(b.name));

            let rank = 0;
            let previous = null;
            const rows = items.map((item, i) => {
                const newGroup = !previous || item.total !== previous.total || item.team !== previous.team;
                if (newGroup) rank = teamMode ? rank + 1 : i + 1;
                previous = item;

                const label = item.name;
                let cached = saRowCache.get(item.entryId);
                if (!cached || cached.origEntryEl !== item.origEntryEl || cached.label !== label) {
                    cached = buildSaScoreboardRow(item);
                    cached.label = label;
                    const nameEl = cached.rowEl.querySelector(".qpsPlayerName");
                    if (nameEl) nameEl.textContent = label;
                    saRowCache.set(item.entryId, cached);
                }
                if (cached.rankEl) cached.rankEl.textContent = String(rank);
                this.#renderRowScore(cached, item);
                cached.rowEl.title = `Song: ${item.song} | Artist: ${item.artist} | Characters: ${item.character}`;
                return cached.rowEl;
            });

            if (rows.length !== entriesEl.children.length || rows.some((row, i) => entriesEl.children[i] !== row)) {
                const scroll = entriesEl.scrollTop;
                entriesEl.replaceChildren(...rows);
                entriesEl.scrollTop = scroll;
            }
            this.#renderCharacterList(shell, teamMode);
            positionSaScoreboard();
            this.#fitPanel(shell, entriesEl);
            this.#markGrid(shell); // depois do ajuste de altura
        }

        // Só o necessário para passar na frente do botão "!", sem cobrir as janelas do AMQ
        #zAboveAlert(shell) {
            const panel = shell.getBoundingClientRect();
            let z = 0;
            for (const el of document.querySelectorAll("button, a, div, span, i")) {
                const isAlert = /exclamation/.test(el.getAttribute("class") ?? "")
                    || (!el.childElementCount && el.textContent.trim() === "!");
                if (!isAlert || shell.contains(el)) continue;
                const r = el.getBoundingClientRect();
                if (!r.width || r.right < panel.left || r.left > panel.right || r.bottom < panel.top || r.top > panel.bottom) continue;
                let own = 0; // vale o z-index do ancestral mais externo
                for (let node = el; node && node !== document.body; node = node.parentElement) {
                    const value = parseInt(getComputedStyle(node).zIndex, 10);
                    if (!Number.isNaN(value)) own = value;
                }
                if (own < 1000) z = Math.max(z, own);
            }
            return z + 1;
        }

        // O painel copia a altura fixa do placar do AMQ: libera para crescer sem sobrepor
        #fitPanel(shell, entriesEl) {
            const set = (element, styles) => {
                for (const [name, value] of Object.entries(styles)) element.style.setProperty(name, value, "important");
            };
            set(shell, { height: "auto", "max-height": "none", "flex-direction": "column", overflow: "visible", "z-index": String(this.#zAboveAlert(shell)) });
            set(entriesEl, { height: "auto", "min-height": "0", "max-height": "30vh", "overflow-y": "auto", flex: "0 0 auto" });
            // O fundo escuro também cobre as tabelas de personagens
            const background = getComputedStyle(entriesEl.parentElement).backgroundColor;
            if (background === "rgba(0, 0, 0, 0)") shell.style.backgroundColor = "#424242";

            // A lista ocupa só o espaço que sobra na tela; o resto fica na rolagem
            const list = shell.querySelector("#sam-ch-list")?.lastElementChild;
            if (list && list.style.display !== "none") {
                const rect = list.getBoundingClientRect();
                let bottom = window.innerHeight;
                // barra do AMQ presa no rodapé cobre as últimas linhas: termina acima dela
                for (const hit of document.elementsFromPoint(rect.left + rect.width / 2, window.innerHeight - 2)) {
                    if (shell.contains(hit)) continue;
                    for (let el = hit; el && el !== document.body; el = el.parentElement) {
                        const r = el.getBoundingClientRect();
                        if (r.height > 0 && r.height < 120 && r.bottom >= window.innerHeight - 2) bottom = Math.min(bottom, r.top);
                    }
                }
                let space = bottom - rect.top - 10;
                // pouco espaço: encolhe o S/A Standings em vez de empurrar a lista para fora
                if (space < 100) {
                    const height = Math.max(60, entriesEl.offsetHeight - (100 - space));
                    space += Math.max(0, entriesEl.offsetHeight - height);
                    set(entriesEl, { "max-height": `${Math.round(height)}px` });
                }
                const grid = !!list.dataset.grid;
                const height = Math.round(Math.max(40, Math.min(grid ? 360 : 260, space)));
                list.style.maxHeight = `${height}px`;
                // duas linhas visíveis por vez
                if (grid) list.style.gridAutoRows = `${Math.floor((height - 3) / 2)}px`;
            }
        }

        // Lista minimizável dos personagens da última música revelada (✅/❌ seu ou do seu time)
        #renderCharacterList(shell, teamMode) {
            let box = shell.querySelector("#sam-ch-list");
            if (!box) {
                box = document.createElement("div");
                box.id = "sam-ch-list";
                box.style.cssText = "padding:4px 6px;border-top:1px solid rgba(255,255,255,.25);font-size:11px;line-height:1.4;flex-shrink:0;text-align:left";
                shell.appendChild(box);
            }
            // Mesmo tamanho de letra dos nomes do S/A Standings
            const nameRef = shell.querySelector(`#${SA_SCOREBOARD_ENTRIES_ID} .qpsPlayerName`);
            if (nameRef) box.style.fontSize = getComputedStyle(nameRef).fontSize;

            if (this.#gridUnits) {
                this.#renderCharacterGrid(box, this.#gridUnits);
                return;
            }

            const me = unsafeWindow.selfName;
            const owner = teamMode ? this.#getPlayerTeamNumber(me) : me;
            const units = this.#charUnits
                .map(u => ({ id: u.id, name: u.names[0], main: u.main, sings: u.sings, found: u.foundBy.has(owner) }))
                // principais (ordem normal), depois os demais que cantam 🎤, depois o resto
                .sort((a, b) => (b.main - a.main) || (a.main ? 0 : b.sings - a.sings));
            const minimized = GM_getValue("sam_ch_list_min", false);
            const key = JSON.stringify([minimized, units]);
            if (box.dataset.key === key) return;
            box.dataset.key = key;

            // não herda a rolagem da grade de imagens
            const previous = box.lastElementChild;
            const scroll = previous && !previous.dataset.grid ? previous.scrollTop : 0;
            delete box.dataset.anime; // e a grade não herda a rolagem dos nomes
            const title = document.createElement("div");
            const hits = units.filter(u => u.found).length;
            title.textContent = `${minimized ? "▸" : "▾"} Characters${units.length ? ` (${hits}/${units.length})` : ""}`;
            title.style.cssText = "cursor:pointer;font-weight:bold;text-align:center;user-select:none";
            title.onclick = () => {
                GM_setValue("sam_ch_list_min", !minimized);
                this.#updateScoreboard();
            };

            const list = document.createElement("div");
            list.style.cssText = "max-height:180px;overflow-y:auto;overflow-x:hidden;overflow-wrap:anywhere;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:#6f6f6f #333";
            list.style.display = minimized ? "none" : "block";
            for (const unit of units) {
                const row = document.createElement("div");
                row.textContent = `${unit.found ? "✅" : "❌"} ${unit.name}${unit.main ? " ⭐" : ""}${unit.sings ? " 🎤" : ""}`;
                row.onmouseenter = () => showCharacterImage(unit.id, row, units.map(u => u.id));
                row.onmouseleave = hideCharacterImage;
                list.appendChild(row);
            }
            if (!units.length) list.textContent = "-";
            hideCharacterImage();
            box.replaceChildren(title, list);
            list.scrollTop = scroll;
        }

        // Pontos S/A e, separado (sem somar), os pontos de personagens à direita do nome
        #renderRowScore(cached, item) {
            if (cached.scoreEl) cached.scoreEl.textContent = String(item.total);

            let ch = cached.characterEl;
            if (!ch) {
                ch = document.createElement("span");
                ch.style.cssText = "flex-shrink:0;margin-left:6px;font-size:.85em;color:#73b9ff;white-space:nowrap";
                cached.characterEl = ch;

                const nameEl = cached.rowEl.querySelector(".qpsPlayerName");
                if (nameEl) {
                    // Nome longo é cortado com "…" sem esconder o CH
                    const wrap = document.createElement("span");
                    wrap.style.cssText = "display:inline-flex;max-width:100%;vertical-align:bottom";
                    const text = document.createElement("span");
                    text.style.cssText = "min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap";
                    text.textContent = item.name;
                    wrap.append(text, ch);
                    nameEl.replaceChildren(wrap);
                } else {
                    cached.rowEl.appendChild(ch);
                }
            }
            ch.textContent = `CH ${item.character}`;
        }

        #ensurePlayerInScoreboard(name) {
            if (!this.#playerScores.song.has(name))
                this.#playerScores.song.set(name, 0);
            if (!this.#playerScores.artist.has(name))
                this.#playerScores.artist.set(name, 0);
            if (!this.#playerScores.character.has(name))
                this.#playerScores.character.set(name, 0);
            this.#updateScoreboard();
        }

        #rebuildScoreboard() {
            clearTimeout(this.#syncReplyTimer);
            this.#playerScores.song.clear();
            this.#playerScores.artist.clear();
            this.#playerScores.character.clear();
            const names = new Set();
            Object.values(unsafeWindow.quiz.players || {}).forEach(p => names.add(p.name));
            names.forEach(name => {
                this.#playerScores.song.set(name, 0);
                this.#playerScores.artist.set(name, 0);
                this.#playerScores.character.set(name, 0);
            });
            this.#playerTeams.clear();
            this.#updateScoreboard();
        }

        #saveScoreboard() {
            const data = {
                song: Object.fromEntries(this.#playerScores.song),
                artist: Object.fromEntries(this.#playerScores.artist),
                character: Object.fromEntries(this.#playerScores.character)
            };
            localStorage.setItem(this.#SCOREBOARD_KEY, JSON.stringify(data));
        }

        #loadScoreboard() {
            try {
                const raw = localStorage.getItem(this.#SCOREBOARD_KEY);
                if (!raw) return;
                const data = JSON.parse(raw);
                this.#playerScores.song = new Map(
                    Object.entries(data.song || {}).map(([k, v]) => [k, Number(v) || 0])
                );
                this.#playerScores.artist = new Map(
                    Object.entries(data.artist || {}).map(([k, v]) => [k, Number(v) || 0])
                );
                this.#playerScores.character = new Map(
                    Object.entries(data.character || {}).map(([k, v]) => [k, Number(v) || 0])
                );
            } catch (e) {}
        }

        #syncHintButtonVisibility() {
            if (!this.#hintButton) return;

            const hasSongData = !!this.#getSongData();
            const hasGroupMembers = this.#hasGroupMembersForCurrentSong();
            const hintButton = this.#hintButton;

            if (!this.#enabled) {
                hintButton.style.display = "none";
                hintButton.disabled = false;
                if (this.#splitHintButton) {
                    this.#splitHintButton.style.display = "none";
                    this.#splitHintButton.disabled = false;
                }
                return;
            }

            Object.assign(hintButton.style, {
                display: "flex",
                width: "24px",
                height: "20px",
                alignItems: "center",
                justifyContent: "center"
            });
            hintButton.textContent = hasSongData ? "👤" : "💀";
            hintButton.title = hasSongData ? "Hint" : "No database entry";
            hintButton.style.fontSize = hasSongData ? "13.2px" : "16px";
            hintButton.disabled = !hasSongData;
            hintButton.style.opacity = hasSongData ? "1" : "0.5";
            hintButton.style.pointerEvents = hasSongData ? "auto" : "none";

            if (this.#splitHintButton) {
                this.#splitHintButton.style.display = hasGroupMembers ? "" : "none";
                this.#splitHintButton.title = "Members";
                this.#splitHintButton.disabled = false;
            }
        }

        #ensurePartialAnswerStyle() {
            if (document.getElementById("saPartialAnswerStyle")) return;
            const style = document.createElement("style");
            style.id = "saPartialAnswerStyle";
            style.textContent = `
                .partialAnswer {
                    color: rgba(255, 255, 255, 0.60) !important;
                    filter: drop-shadow(0 0 4px rgba(255,255,0,.98))
                            drop-shadow(0 0 14px rgba(255,255,0,.92))
                            drop-shadow(0 0 24px rgba(255,255,0,.72))
                            drop-shadow(0 0 38px rgba(255,255,0,.48));
                }
                .memberCompleteAnswer {
                    filter: drop-shadow(0 0 4px rgba(115,185,255,.95))
                            drop-shadow(0 0 14px rgba(115,185,255,.90))
                            drop-shadow(0 0 24px rgba(115,185,255,.70))
                            drop-shadow(0 0 38px rgba(115,185,255,.45));
                }
                .typingAnswer {
                    color: inherit !important;
                    font-style: normal;
                    opacity: 1;
                }
            `;
            document.head.appendChild(style);
        }

// =========================
// SONG DATA
// =========================
#getVideoList() {
    try {
        const player = quizVideoController.getCurrentPlayer();
        const host = player?.videoMap?.catbox || player?.videoMap?.openingsmoe;
        if (!host) return [];
        return [host["720"], host["480"], host["0"]].filter(Boolean);
    } catch (e) {
        console.warn("S/A: não foi possível ler o vídeo atual", e);
        return [];
    }
}

#getSongData() {
    for (const id of this.#getVideoList()) {
        let song = this.#songDb[id] || this.#localDb[id];
        while (typeof song === "string") {
            song = this.#songDb[song] || this.#localDb[song];
        }
        if (song) return song;
    }
    // Música fora dos bancos: usa os dados do próprio AMQ
    const info = this.#officialInfo;
    if (!info) return null;
    const known = name => this.#creditBlocks.get(name.toLowerCase());
    let blocks = known(info.artist);
    if (!blocks) {
        // "&" só separa quando os dois lados são artistas conhecidos
        blocks = info.artist
            .split(/\s*,\s*|\s+(?:feat\.?|ft\.)\s+/i)
            .filter(Boolean)
            .flatMap(part => {
                const pieces = part.split(/\s+&\s+/);
                return !known(part) && pieces.every(known) ? pieces : [part];
            })
            .map(a => [a]);
    }
    return [null, info.songName, info.artist, blocks.length ? blocks : [[info.artist]]];
}

#getRoundKey() {
    return this.#currentSong + "|" + this.#currentArtist;
}

#validateSongAnswer(answer) {
    const compact = text => this.#normalizeAnswer(text).replace(/\s+/g, "");
    const player = compact(answer);
    if (!player) return false;
    // Aceita o título do banco ou o título oficial do AMQ
    if (samMode === 2) {
        return [this.#getSongData()?.[1], this.#officialInfo?.songName]
            .some(title => title && strictFold(title) === strictFold(answer));
    }
    return [this.#getSongData()?.[1], this.#officialInfo?.songName]
        .some(title => title && compact(title) === player);
}

#saveAnswerHistory(type, value) {
    if (type === "character") return;
    const normalized = this.#normalizeAnswer(value);
    if (!normalized) return;
    const storage = type === "song" ? this.#answerHistory.songs : this.#answerHistory.artists;
    if (!storage[normalized]) storage[normalized] = { original: value, count: 0 };
    storage[normalized].count++;
    localStorage.setItem(this.#HISTORY_KEY, JSON.stringify(this.#answerHistory));
}

// =========================
// ARTIST PARSING & EVALUATION
// =========================
#getArtistEntryEntityKey(entry) {
    return entry?.entityKey ?? entry?.key ?? null;
}

#getArtistEntryByKey(key) {
    const targetKey = String(key ?? "").trim();
    if (!targetKey) return null;
    return this.#buildArtistEntries().find(entry => entry.key === targetKey) ?? null;
}

#getDetectedArtistEntityKeys(answer) {
    const { matchedEntries, matchedKeys, satisfiedKeys, clusters } =
          this.#buildArtistAnswerClusters(answer);
    const detected = new Set();

    for (const entry of matchedEntries) {
        const entityKey = this.#getArtistEntryEntityKey(entry);
        if (entityKey) detected.add(entityKey);
    }

    for (const cluster of clusters.values()) {
        const groupPrimary = cluster.groupPrimary ?? cluster.primaries[0] ?? null;
        const groupEntityKey = this.#getArtistEntryEntityKey(groupPrimary);
        const realMembers = cluster.members.filter(m => !m.isGroupAlias);
        if (!realMembers.length) continue;

        const matchedReal = realMembers.filter(m => satisfiedKeys.has(m.key));
        const matchedGroupAliases = cluster.members.filter(
            m => m.isGroupAlias && matchedKeys.has(m.key)
        );
        const matchedPrimaries = cluster.primaries.filter(p => matchedKeys.has(p.key));

        const groupDetected =
              Boolean(groupEntityKey) &&
              (matchedPrimaries.length > 0 ||
               matchedGroupAliases.length > 0 ||
               matchedReal.length === realMembers.length);

        if (groupDetected) {
            detected.add(groupEntityKey);
            realMembers.forEach(m => {
                const k = this.#getArtistEntryEntityKey(m);
                if (k) detected.add(k);
            });
            continue;
        }

        matchedReal.forEach(m => {
            const k = this.#getArtistEntryEntityKey(m);
            if (k) detected.add(k);
        });
    }
    return detected;
}

#extractMatchedArtistEntries(answer) {
    const answerWords = this.#normalizeAnswer(answer)
    .split(" ")
    .filter(Boolean);

    if (!answerWords.length) return [];

    return this.#buildArtistEntries().filter(entry =>
                                             this.#artistEntryMatchesAnswer(answerWords, entry) &&
                                             (samMode !== 2 || entry.aliases.some(alias => strictContains(answer, alias)))
                                            );
}

#artistEntryMatchesAnswer(answerWords, entry) {
    // shi = si, só para artistas (mesma regra dos personagens)
    const sh = text => String(text).replace(/sh/g, "s");
    answerWords = answerWords.map(sh);
    const answerCollapsed = answerWords.join("");
    const answerCompact = sh(this.#normalizeCompactAnswer(answerWords.join(" ")));

    return entry.aliases.some(alias => {
        const aliasRaw = String(alias ?? "");

        const aliasWords = sh(this.#normalizeAnswer(aliasRaw))
        .split(" ")
        .filter(Boolean);

        if (!aliasWords.length) return false;

        const reversedAliasWords = [...aliasWords].reverse();
        const aliasCollapsedWords = String(aliasRaw)
        .trim()
        .split(/\s+/)
        .map(part => sh(this.#normalizeAnswer(part)).replace(/\s+/g, ""))
        .filter(Boolean);
        const reversedAliasCollapsedWords = [...aliasCollapsedWords].reverse();

        const aliasCollapsed = aliasCollapsedWords.join("");
        const reversedAliasCollapsed = reversedAliasCollapsedWords.join("");
        const aliasCompact = sh(this.#normalizeCompactAnswer(aliasRaw));
        const isShortAlias = aliasCompact.length <= 2;

        if (isShortAlias) {
            return answerWords.includes(aliasCompact);
        }

        return (
            this.#containsSequence(answerWords, aliasWords) ||
            this.#containsSequence(answerWords, reversedAliasWords) ||
            this.#containsSequence(answerWords, aliasCollapsedWords) ||
            this.#containsSequence(answerWords, reversedAliasCollapsedWords) ||
            answerCollapsed.includes(aliasCollapsed) ||
            answerCollapsed.includes(reversedAliasCollapsed) ||
            answerCompact.includes(aliasCompact)
        );
    });
}

#containsSequence(haystack, needle) {
    if (!needle.length || needle.length > haystack.length) return false;

    for (let i = 0; i <= haystack.length - needle.length; i++) {
        let ok = true;
        for (let j = 0; j < needle.length; j++) {
            if (haystack[i + j] !== needle[j]) {
                ok = false;
                break;
            }
        }
        if (ok) return true;
    }

    return false;
}

#buildArtistAnswerClusters(answer) {
    const allEntries = this.#buildArtistEntries();
    const matchedEntries = this.#extractMatchedArtistEntries(answer);
    const matchedKeys = new Set(matchedEntries.map(e => e.key));
    const clusters = new Map();

    for (const entry of allEntries) {
        const clusterKey = entry.clusterKey ?? entry.key;
        if (!clusters.has(clusterKey)) {
            clusters.set(clusterKey, {
                groupPrimary: null,
                members: [],
                primaries: []
            });
        }
        const cluster = clusters.get(clusterKey);
        if (entry.kind === "member") {
            cluster.members.push(entry);
        } else {
            cluster.primaries.push(entry);
            if (entry.isGroupPrimary) cluster.groupPrimary = entry;
        }
    }

    const satisfiedKeys = new Set(matchedKeys);
    let changed = true;
    while (changed) {
        changed = false;
        for (const cluster of clusters.values()) {
            const members = cluster.members ?? [];
            for (const entry of members) {
                if (!satisfiedKeys.has(entry.key)) continue;
                const satisfiesMemberSignatures = entry.satisfiesMemberSignatures;
                if (!satisfiesMemberSignatures?.size) continue;
                for (const candidate of members) {
                    if (
                        !satisfiedKeys.has(candidate.key) &&
                        satisfiesMemberSignatures.has(candidate.signature)
                    ) {
                        satisfiedKeys.add(candidate.key);
                        changed = true;
                    }
                }
            }
        }
    }

    return { allEntries, matchedEntries, matchedKeys, satisfiedKeys, clusters };
}

#evaluateArtistCluster(cluster, matchedKeys, satisfiedKeys = matchedKeys) {
    const groupMatched =
          Boolean(cluster.groupPrimary && matchedKeys.has(cluster.groupPrimary.key));

    const realMembers = cluster.members.filter(m => !m.isGroupAlias);
    const groupAliasMembers = cluster.members.filter(m => m.isGroupAlias);

    const matchedRealMembers = realMembers.filter(m => matchedKeys.has(m.key));
    const satisfiedRealMembers = realMembers.filter(m => satisfiedKeys.has(m.key));
    const matchedGroupAliasMembers = groupAliasMembers.filter(m => matchedKeys.has(m.key));
    const matchedPrimaries = cluster.primaries.filter(p => matchedKeys.has(p.key));

    const matched =
          groupMatched ||
          matchedRealMembers.length > 0 ||
          matchedGroupAliasMembers.length > 0 ||
          matchedPrimaries.length > 0;

    let satisfied = false;
    let score = 0;

    if (realMembers.length > 0) {
        const matchedCount = matchedRealMembers.length;

        if (
            groupMatched ||
            matchedGroupAliasMembers.length > 0 ||
            matchedPrimaries.length > 0 ||
            satisfiedRealMembers.length === realMembers.length
        ) {
            satisfied = true;
            score = matchedCount;
        } else if (matchedRealMembers.length > 0) {
            satisfied = false;
            score = matchedCount;
        }
    } else {
        if (
            groupMatched ||
            matchedGroupAliasMembers.length > 0 ||
            matchedPrimaries.length > 0
        ) {
            satisfied = true;
            score = 1;
        }
    }

    return {
        matched,
        satisfied,
        score,
        groupMatched,
        matchedMembers: [...matchedRealMembers, ...matchedGroupAliasMembers],
        matchedRealMembers,
        satisfiedRealMembers,
        matchedGroupAliasMembers,
        matchedPrimaries
    };
}

#getArtistAnswerEvaluation(answer) {
    const { matchedKeys, satisfiedKeys, clusters } =
          this.#buildArtistAnswerClusters(answer);

    if (!clusters.size) return { state: false, score: 0 };

    let anyMatch = false;
    let allSatisfied = true;
    let hasMemberCluster = false;
    let allMembersComplete = true;
    let totalScore = 0;

    for (const cluster of clusters.values()) {
        const result = this.#evaluateArtistCluster(cluster, matchedKeys, satisfiedKeys);

        if (result.matched) anyMatch = true;
        if (!result.satisfied) allSatisfied = false;

        const realMembers = cluster.members.filter(m => !m.isGroupAlias);
        if (!realMembers.length) {
            totalScore += result.score;
            continue;
        }

        hasMemberCluster = true;
        totalScore += result.score;

        if (result.satisfiedRealMembers.length !== realMembers.length)
            allMembersComplete = false;
    }

    if (!anyMatch) return { state: false, score: 0 };
    if (hasMemberCluster && allMembersComplete && allSatisfied)
        return { state: "memberComplete", score: totalScore };
    if (allSatisfied) return { state: true, score: totalScore };
    return { state: "partial", score: totalScore };
}

#getEntriesByKind(kind) {
    const entries = this.#buildArtistEntries().filter(entry => entry.kind === kind);
    if (kind !== "member") return entries;

    return entries.sort((a, b) => {
        const aGroup = a.isNestedGroup ? 1 : 0;
        const bGroup = b.isNestedGroup ? 1 : 0;
        return bGroup - aGroup;
    });
}

#hasGroupMembersForCurrentSong() {
    return this.#buildArtistEntries().some(
        entry => entry.kind === "member" && !entry.isGroupAlias
    );
}

#expandAliasTree(aliases, songTitle = "", trail = new Set()) {
    const toAliasList = value =>
    (Array.isArray(value) ? value : [value])
    .map(a => String(a ?? "").trim())
    .filter(Boolean);

    const mergeUniqueAliases = (...lists) => {
        const merged = [];
        const used = new Set();
        for (const list of lists) {
            for (const alias of toAliasList(list)) {
                const norm = this.#normalizeAnswer(alias);
                if (!norm || used.has(norm)) continue;
                used.add(norm);
                merged.push(alias);
            }
        }
        return merged;
    };

    const normalizedSong = this.#normalizeAnswer(songTitle);

    const resolveDefinition = nodeAliases => {
        for (const alias of toAliasList(nodeAliases)) {
            const artistName = String(alias).trim();
            if (!artistName) continue;
            const normArtist = this.#normalizeAnswer(artistName);

            const blocks = this.#artistBaseDb[artistName] ?? this.#artistBaseDb[normArtist] ?? null;
            if (Array.isArray(blocks)) {
                const exact = blocks.find(
                    b =>
                    Array.isArray(b.songs) &&
                    b.songs.some(s => this.#normalizeAnswer(s) === normalizedSong)
                );
                if (exact?.members?.length) return exact.members;
            }

            const groupMembers = this.#groupDb[artistName] ?? this.#groupDb[normArtist] ?? null;
            if (Array.isArray(groupMembers) && groupMembers.length) return groupMembers;
        }
        return null;
    };

    const expand = (nodeAliases, currentTrail = trail) => {
        const nodeList = toAliasList(nodeAliases);
        if (!nodeList.length) return [];

        const normalizedNode = nodeList.map(a => this.#normalizeAnswer(a)).filter(Boolean);
        if (normalizedNode.some(n => currentTrail.has(n))) return [nodeList];

        const nextTrail = new Set(currentTrail);
        normalizedNode.forEach(n => nextTrail.add(n));

        const definition = resolveDefinition(nodeList);
        if (!definition) return [nodeList];

        const definitionList = Array.isArray(definition) ? definition : [definition];
        const nodeSet = new Set(normalizedNode);

        const aliasOnlyDef =
              definitionList.length === 1 &&
              toAliasList(definitionList[0]).some(a => nodeSet.has(this.#normalizeAnswer(a)));

        if (aliasOnlyDef) return [mergeUniqueAliases(nodeList, definitionList[0])];

        const expanded = [nodeList];
        for (const member of definitionList) expanded.push(...expand(member, nextTrail));

        const deduped = [];
        const seen = new Set();
        for (const item of expanded) {
            const itemList = toAliasList(item);
            const signature = itemList
            .map(a => this.#normalizeAnswer(a))
            .sort()
            .join("|");
            if (!signature || seen.has(signature)) continue;
            seen.add(signature);
            deduped.push(itemList);
        }
        return deduped;
    };

    return expand(aliases);
}

#getGroupMembersForCurrentSong() {
    const song = this.#getSongData();
    if (!song) return [];
    const songTitle = String(song[1] ?? "").trim();
    const normalizedSong = this.#normalizeAnswer(songTitle);
    const songGroups = Array.isArray(song[3]) && song[3].length ? song[3] : [[String(song[2] ?? "").trim()]];

    const members = [];
    const seenMembers = new Set();

    for (const aliases of songGroups) {
        const groupAliases = Array.isArray(aliases) ? aliases : [aliases];
        let groupMembers = [];

        for (const alias of groupAliases) {
            const groupName = String(alias).trim();
            if (!groupName) continue;
            const normGroup = this.#normalizeAnswer(groupName);

            const blocks = this.#artistBaseDb[groupName] ?? this.#artistBaseDb[normGroup] ?? null;
            if (Array.isArray(blocks)) {
                const exact = blocks.find(
                    b =>
                    Array.isArray(b.songs) &&
                    b.songs.some(s => this.#normalizeAnswer(s) === normalizedSong)
                );
                if (exact?.members?.length) {
                    groupMembers = exact.members;
                    break;
                }
            }

            groupMembers = this.#groupDb[groupName] ?? this.#groupDb[normGroup] ?? [];
            if (groupMembers.length) break;
        }

        for (const member of groupMembers) {
            const aliases = Array.isArray(member) ? member : [member];
            const key = aliases.map(a => this.#normalizeAnswer(a)).sort().join("|");
            if (seenMembers.has(key)) continue;
            seenMembers.add(key);
            members.push(aliases);
        }
    }

    return members;
}

#buildArtistEntries() {
    const song = this.#getSongData();
    if (!song) return [];

    const entries = [];
    const seen = new Set();

    const toAliasList = value =>
    (Array.isArray(value) ? value : [value])
    .map(a => String(a ?? "").trim())
    .filter(Boolean);

    const mergeUniqueAliases = (...lists) => {
        const merged = [];
        const used = new Set();
        for (const list of lists) {
            for (const alias of toAliasList(list)) {
                const norm = this.#normalizeAnswer(alias);
                if (!norm || used.has(norm)) continue;
                used.add(norm);
                merged.push(alias);
            }
        }
        return merged;
    };

    const getAliasSignature = aliases =>
    toAliasList(aliases)
    .map(a => this.#normalizeAnswer(a))
    .sort()
    .join("|");

    const addEntry = entry => {
        const signature =
              `${entry.clusterKey ?? ""}:${entry.signature ?? getAliasSignature(entry.aliases)}`;
        if (!signature || seen.has(signature)) return;
        seen.add(signature);
        entries.push(entry);
    };

    const songTitle = String(song[1] ?? "").trim();
    const primaryBlocks = Array.isArray(song[3]) && song[3].length
    ? song[3]
    : [[String(song[2] ?? "").trim()]];

    const resolveSoloAliasesForBlock = aliases => {
        const resolved = this.#expandAliasTree(aliases, songTitle);
        return resolved.length === 1 ? resolved[0] : null;
    };

    const resolveMembersForBlock = aliases => {
        const resolved = this.#expandAliasTree(aliases, songTitle);
        return resolved.length > 1 ? resolved : [];
    };

    primaryBlocks.forEach((block, index) => {
        const aliases = toAliasList(block);
        if (!aliases.length) return;

        const blockSignature = aliases
        .map(a => this.#normalizeAnswer(a))
        .sort()
        .join("|");
        const clusterKey = `c:${index}:${blockSignature}`;

        const groupMembersRaw = resolveMembersForBlock(aliases);
        const isGroup = groupMembersRaw.length > 0;
        const soloAliases = !isGroup ? resolveSoloAliasesForBlock(aliases) : null;

        const primaryEntityKey = `${isGroup ? "group" : "solo"}:${index}:${blockSignature}`;
        const entryAliases = soloAliases ? mergeUniqueAliases(aliases, soloAliases) : aliases;

        addEntry({
            key: `p:${index}:${blockSignature}`,
            kind: "primary",
            entityKind: isGroup ? "group" : "solo",
            entityKey: primaryEntityKey,
            clusterKey,
            signature: getAliasSignature(entryAliases),
            display: entryAliases[0],
            aliases: entryAliases,
            isGroupPrimary: isGroup
        });

        const pendingMembers = [];
        const normalizedPrimaryAliases = entryAliases.map(a => this.#normalizeAnswer(a));

        groupMembersRaw.forEach((member, memberIndex) => {
            const memberAliases = toAliasList(member);
            if (!memberAliases.length) return;

            const normalizedAliases = memberAliases
            .map(a => this.#normalizeAnswer(a))
            .filter(Boolean);

            if (!normalizedAliases.length) return;

            const memberSignature = normalizedAliases.slice().sort().join("|");
            const nestedMembersRaw = resolveMembersForBlock(memberAliases);
            const nestedMemberSignatures = new Set(
                nestedMembersRaw.length > 1
                ? nestedMembersRaw
                .slice(1)
                .map(na => getAliasSignature(na))
                .filter(Boolean)
                : []
            );
            const isNestedGroup = nestedMembersRaw.length > 1;

            const isAliasOnlyMember = memberAliases.every(a =>
                                                          normalizedPrimaryAliases.includes(this.#normalizeAnswer(a))
                                                         );
            if (isAliasOnlyMember) return;

            const isGroupAlias = memberAliases.some(a =>
                                                    normalizedPrimaryAliases.includes(this.#normalizeAnswer(a))
                                                   );

            pendingMembers.push({
                key: `m:${index}:${memberIndex}:${memberSignature}`,
                kind: "member",
                entityKind: "member",
                entityKey: `member:${index}:${memberIndex}:${memberSignature}`,
                parentEntityKey: primaryEntityKey,
                clusterKey,
                signature: memberSignature,
                // o nome/apelido do próprio grupo não conta como citar todos os membros
                satisfiesMemberSignatures: isGroupAlias ? new Set() : nestedMemberSignatures,
                group: entryAliases[0],
                display: memberAliases[0],
                aliases: memberAliases,
                normalizedAliases,
                isGroupAlias,
                isNestedGroup,
                isGroupPrimary: false
            });
        });

        pendingMembers
            .sort((a, b) => {
            if (a.normalizedAliases.length !== b.normalizedAliases.length) {
                return a.normalizedAliases.length - b.normalizedAliases.length;
            }
            if (a.isNestedGroup !== b.isNestedGroup) return a.isNestedGroup ? 1 : -1;
            if (a.isGroupAlias !== b.isGroupAlias) return a.isGroupAlias ? 1 : -1;
            return a.signature.localeCompare(b.signature);
        })
            .forEach(candidate => {
            const candidateHead = candidate.normalizedAliases[0] ?? "";
            const candidateSet = new Set(candidate.normalizedAliases);

            const redundant = entries.some(prev => {
                if (prev.clusterKey !== clusterKey || prev.kind !== "member") return false;

                const prevHead =
                      (prev.normalizedAliases?.[0] ?? this.#normalizeAnswer(prev.display ?? "")) || "";
                if (prevHead !== candidateHead) return false;

                const prevNormals = (prev.normalizedAliases ??
                                     (prev.aliases || [])
                                     .map(a => this.#normalizeAnswer(a))
                                     .filter(Boolean));

                return prevNormals.length > 0 && prevNormals.every(n => candidateSet.has(n));
            });

            if (redundant) return;
            addEntry(candidate);
        });
    });

    return entries;
}

#invalidateArtistCache() {
    this.#artistEntryCache.round = "";
    this.#artistEntryCache.entries = [];
    this.#artistClusterCache.round = "";
    this.#artistClusterCache.answer = "";
    this.#artistClusterCache.value = null;
}

// =========================
// UTILITIES
// =========================
#wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

#hash(inputString, sender, timestamp) {
    const norm = this.#normalizeAnswer(inputString);
    const first = this.#hashCode(sender + norm + timestamp + "alphanumeric");
    const reverse = this.#hashCode(
        sender + norm.split("").reverse().join("") + timestamp + "alphanumeric"
    );
    const radix = 16;
    return (first.toString(radix).padEnd(8, "0") + reverse.toString(radix).padEnd(8, "0")).toUpperCase();
}

#hashCode(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = (hash << 5) - hash + str.charCodeAt(i);
        hash |= 0;
    }
    return Math.abs(hash);
}

#normalizeAnswer(text) {
    return String(text ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\b(feat|featuring|ft)\.?\b/gi, "")
        .replace(/[^\w\s]/g, " ")
        .toLowerCase()
        .replace(/([aeiou])\1/g, "$1")
        .replace(/ou/g, "o")
        .replace(/\s+/g, " ")
        .trim();
}

#normalizeCompactAnswer(text) {
    return String(text ?? "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/\b(feat|featuring|ft)\.?\b/gi, "")
        .replace(/[^\w\s]/g, " ")
        .toLowerCase()
        .replace(/\s+/g, "")
        .replace(/([aeiou])\1/g, "$1")
        .replace(/ou/g, "o")
        .trim();
}

#escapeHtml(text) {
    return String(text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}
}

// =========================
// BOOTSTRAP
// =========================
const start = () => {
    if (
        typeof unsafeWindow.Listener === "undefined" ||
        typeof unsafeWindow.socket === "undefined"
    ) {
        setTimeout(start, 5000);
        return;
    }
    unsafeWindow.songArtist = new SongArtistMode();
};
start();
})();
