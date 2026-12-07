// ==UserScript==
// @name         MakerWorld - Newest Comments First
// @namespace    tampermonkey-scripts
// @version      1.0.0
// @description  Defaults model reviews and comments to MakerWorld's Newest First sort.
// @match        https://makerworld.com/*
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    const sortGroup = '.js-comment-and-rating .mw-css-w6k4zd';
    let currentModel = null;
    let applied = false;
    let scheduled = false;

    function applyDefaultSort() {
        scheduled = false;
        const model = location.pathname.match(/^(?:\/[^/]+)?\/models\/(\d+)(?:[-/]|$)/)?.[1];
        if (model !== currentModel) {
            currentModel = model;
            applied = false;
        }
        if (!model || applied) return;

        const comments = document.querySelector('.js-comment-and-rating');
        if (!comments) return;

        const namedButton = [...comments.querySelectorAll('button')]
            .find(button => button.textContent.trim() === 'Newest First');
        const sortButtons = document.querySelectorAll(sortGroup + ' > button.MuiButton-root');
        // In the localized version of the same four-button group, newest is third.
        const newest = namedButton ?? (sortButtons.length === 4 ? sortButtons[2] : null);
        if (!newest || newest.disabled) return;

        applied = true;
        if (!newest.classList.contains('active') && newest.getAttribute('aria-pressed') !== 'true') {
            newest.click();
        }
    }

    function scheduleSort() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(applyDefaultSort);
    }

    new MutationObserver(scheduleSort).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('popstate', scheduleSort);
    scheduleSort();
})();
