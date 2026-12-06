// ==UserScript==
// @name         YouTube Watch History - Quick Remove
// @namespace    youtube-watch-history-quick-remove
// @version      1.0.4
// @description  Adds a one-click remove button next to the menu on YouTube Watch history.
// @match        https://www.youtube.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    const historyPath = '/feed/history';
    const buttonClass = 'yt-history-quick-remove';
    const pendingAttribute = 'data-yt-history-quick-remove-pending';
    const historyMenus = [
        'ytd-video-renderer[is-history] ytd-menu-renderer > yt-icon-button#button',
        'yt-lockup-view-model .ytLockupMetadataViewModelMenuButton > button-view-model',
        'yt-lockup-view-model .yt-lockup-metadata-view-model__menu-button > button-view-model',
    ].join(', ');
    const dropdownSelector = 'ytd-popup-container > tp-yt-iron-dropdown';
    const removeLabels = new Set([
        'remove from watch history',
        'rimuovi dalla cronologia visualizzazioni',
        'rimuovi dalla cronologia di visualizzazione',
        'rimuovi dalla cronologia delle visualizzazioni',
    ]);
    const label = document.documentElement.lang.startsWith('it')
        ? 'Rimuovi dalla cronologia visualizzazioni'
        : 'Remove from watch history';
    let pending = false;
    let scanScheduled = false;

    const style = document.createElement('style');
    style.textContent = `
        .${buttonClass} {
            display: inline-grid;
            place-items: center;
            flex: none;
            align-self: center;
            width: 32px;
            height: 32px;
            margin: 0;
            padding: 0;
            border: 0;
            border-radius: 50%;
            background: transparent;
            color: #0f0f0f;
            cursor: pointer;
        }
        html[dark] .${buttonClass} { color: #f1f1f1; }
        .${buttonClass}:hover { background: var(--yt-spec-badge-chip-background, #8883); }
        .${buttonClass}:focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
        .${buttonClass}[aria-busy="true"] { opacity: .5; }
        :is(.ytLockupMetadataViewModelMenuButton, .yt-lockup-metadata-view-model__menu-button):has(> .${buttonClass}) {
            display: flex;
            align-items: center;
            right: 0;
        }
        /* The absolutely positioned menu does not reserve space in the title. */
        yt-lockup-metadata-view-model:has(.${buttonClass}) :is(.ytLockupMetadataViewModelHeadingReset, .yt-lockup-metadata-view-model__heading-reset) {
            margin-inline-end: 46px;
        }
        ytd-menu-renderer:has(> .${buttonClass}) { align-items: center; }
        html[${pendingAttribute}] ${dropdownSelector} {
            opacity: 0 !important;
            pointer-events: none !important;
        }
    `;
    document.head.append(style);

    function openDropdown() {
        return Array.from(document.querySelectorAll(dropdownSelector)).find(dropdown =>
            !dropdown.hidden && dropdown.getClientRects().length > 0 &&
            getComputedStyle(dropdown).visibility === 'visible'
        );
    }

    function waitForRemoveAction(trigger) {
        return new Promise(resolve => {
            const deadline = performance.now() + 1500;
            function check() {
                if (location.pathname !== historyPath || !trigger.isConnected) {
                    resolve(null);
                    return;
                }

                const dropdown = openDropdown();
                const action = Array.from(dropdown?.querySelectorAll('[role="menuitem"]') ?? [])
                    .find(item => removeLabels.has(
                        item.textContent.trim().replace(/\s+/g, ' ').toLowerCase()
                    ));
                if (action || performance.now() >= deadline) {
                    resolve(action ?? null);
                } else {
                    requestAnimationFrame(check);
                }
            }
            requestAnimationFrame(check);
        });
    }

    async function removeFromHistory(event, menu) {
        event.preventDefault();
        event.stopPropagation();
        const trigger = menu.querySelector('button');
        if (pending || location.pathname !== historyPath || !trigger || openDropdown()) return;

        const button = event.currentTarget;
        pending = true;
        button.setAttribute('aria-busy', 'true');
        document.documentElement.setAttribute(pendingAttribute, '');
        try {
            trigger.click();
            const action = await waitForRemoveAction(trigger);
            if (action) {
                action.click();
            } else {
                const dropdown = openDropdown();
                if (dropdown) {
                    dropdown.dispatchEvent(new KeyboardEvent('keydown', {
                        key: 'Escape', code: 'Escape', bubbles: true,
                    }));
                }
                alert(label + ' — ' + (label.startsWith('Rimuovi')
                    ? 'comando di YouTube non trovato.'
                    : 'YouTube menu action was not found.'));
            }
        } finally {
            document.documentElement.removeAttribute(pendingAttribute);
            button.removeAttribute('aria-busy');
            pending = false;
        }
    }

    function createTrashIcon() {
        const svgNamespace = 'http://www.w3.org/2000/svg';
        const icon = document.createElementNS(svgNamespace, 'svg');
        icon.setAttribute('aria-hidden', 'true');
        icon.setAttribute('width', '18');
        icon.setAttribute('height', '18');
        icon.setAttribute('viewBox', '0 0 24 24');
        icon.setAttribute('fill', 'none');
        icon.setAttribute('stroke', 'currentColor');
        icon.setAttribute('stroke-width', '1.7');
        icon.setAttribute('stroke-linecap', 'round');
        icon.setAttribute('stroke-linejoin', 'round');

        const path = document.createElementNS(svgNamespace, 'path');
        path.setAttribute('d', 'M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7');
        icon.append(path);
        return icon;
    }

    function scan() {
        scanScheduled = false;
        if (location.pathname !== historyPath) {
            document.querySelectorAll('.' + buttonClass).forEach(button => button.remove());
            return;
        }

        for (const menu of document.querySelectorAll(historyMenus)) {
            if (menu.previousElementSibling?.classList.contains(buttonClass)) continue;
            const button = document.createElement('button');
            button.type = 'button';
            button.className = buttonClass;
            button.title = label;
            button.setAttribute('aria-label', label);
            button.append(createTrashIcon());
            button.addEventListener('click', event => removeFromHistory(event, menu));
            menu.before(button);
        }
    }

    function scheduleScan() {
        if (scanScheduled) return;
        scanScheduled = true;
        requestAnimationFrame(scan);
    }

    new MutationObserver(() => {
        if (location.pathname === historyPath) scheduleScan();
    }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('yt-navigate-finish', scheduleScan);
    scan();
})();
