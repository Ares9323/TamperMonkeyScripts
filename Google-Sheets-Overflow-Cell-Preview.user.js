// ==UserScript==
// @name         Google Sheets - Overflow Cell Preview
// @namespace    tampermonkey-scripts
// @version      1.0.0
// @description  Shows scrollable text when a selected Google Sheets cell is too small to display it.
// @match        https://docs.google.com/spreadsheets/*
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    const formulaSelector = '#formula-bar-name-box-wrapper .cell-input';
    const italian = document.documentElement.lang.toLowerCase().startsWith('it');
    const closeLabel = italian ? 'Chiudi anteprima' : 'Close preview';
    const panel = document.createElement('section');
    panel.hidden = true;
    panel.setAttribute('aria-label', italian ? 'Anteprima cella' : 'Cell preview');
    const host = document.createElement('div');
    host.id = 'sheets-overflow-cell-preview';
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
        section {
            position: fixed;
            z-index: 2147483647;
            box-sizing: border-box;
            width: min(440px, calc(100vw - 24px));
            color: #202124;
            background: #fff;
            border: 1px solid #dadce0;
            border-radius: 12px;
            box-shadow: 0 6px 24px #20212433;
            font: 14px/1.5 Arial, sans-serif;
        }
        header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 5px 8px 5px 16px;
            border-bottom: 1px solid #e8eaed;
            color: #5f6368;
            font-weight: 600;
        }
        button {
            width: 30px;
            height: 30px;
            padding: 0;
            border: 0;
            border-radius: 50%;
            background: transparent;
            color: inherit;
            font: 22px/1 Arial, sans-serif;
            cursor: pointer;
        }
        button:hover { background: #f1f3f4; }
        .content {
            box-sizing: border-box;
            max-height: min(340px, 42vh);
            padding: 12px 16px 16px;
            overflow: auto;
            overscroll-behavior: contain;
            white-space: pre-wrap;
            overflow-wrap: anywhere;
            user-select: text;
        }
        .measure {
            position: fixed;
            top: 0;
            left: 0;
            visibility: hidden;
            pointer-events: none;
            margin: 0;
            padding: 0;
            white-space: pre;
        }
    `;
    const header = document.createElement('header');
    const address = document.createElement('span');
    const close = document.createElement('button');
    close.type = 'button';
    close.title = closeLabel;
    close.setAttribute('aria-label', closeLabel);
    close.textContent = '×';
    const content = document.createElement('div');
    content.className = 'content';
    content.tabIndex = 0;
    const measure = document.createElement('div');
    measure.className = 'measure';

    header.append(address, close);
    panel.append(header, content);
    shadow.append(style, panel, measure);
    document.body.append(host);

    let scheduled = false;
    let selectionKey = '';
    let dismissedKey = null;

    function cellBounds() {
        const top = [...document.querySelectorAll('.active-cell-border')]
            .find(edge => edge.style.borderTopWidth && edge.getBoundingClientRect().width > 2);
        if (!top) return null;
        const left = [...top.parentElement.children].find(edge => edge.style.borderLeftWidth);
        if (!left) return null;

        const horizontal = top.getBoundingClientRect();
        const vertical = left.getBoundingClientRect();
        const grid = top.closest('.grid4-inner-container');
        if (!grid || vertical.height <= 2) return null;
        const viewport = grid.getBoundingClientRect();
        if (horizontal.right <= viewport.left || horizontal.left >= viewport.right ||
            vertical.bottom <= viewport.top || vertical.top >= viewport.bottom) return null;
        return new DOMRect(horizontal.left, vertical.top, horizontal.width, vertical.height);
    }

    function textOverflows(text, cell) {
        const size = parseFloat(document.querySelector('#fontSizeSelect input')?.value) || 10;
        const zoom = (parseFloat(document.querySelector('#t-zoom input')?.value) || 100) / 100;
        const family = document.querySelector('#docs-font-family .goog-toolbar-menu-button-caption')
            ?.textContent.trim() || 'Arial';
        const bold = document.querySelector('#t-bold')?.getAttribute('aria-pressed') === 'true';
        const italic = document.querySelector('#t-italic')?.getAttribute('aria-pressed') === 'true';
        const pixelSize = size * 4 / 3 * zoom;
        const availableWidth = Math.max(1, cell.width - 6);
        const wrapIcon = document.querySelector('#t-textwrap .docs-icon-img');
        const wraps = wrapIcon?.classList.contains('docs-icon-format-text-wrap-20');

        measure.style.font = `${italic ? 'italic' : 'normal'} ${bold ? 'bold' : 'normal'} ${pixelSize}px/${pixelSize * 1.2}px Arial, sans-serif`;
        measure.style.fontFamily = `${JSON.stringify(family)}, Arial, sans-serif`;
        measure.style.width = wraps ? `${availableWidth}px` : 'max-content';
        measure.style.whiteSpace = wraps ? 'pre-wrap' : 'pre';
        measure.style.overflowWrap = wraps ? 'anywhere' : 'normal';
        measure.textContent = text.endsWith('\n') ? text + '\u200b' : text;
        const sizeOnScreen = measure.getBoundingClientRect();
        return sizeOnScreen.width > availableWidth + 1 || sizeOnScreen.height > cell.height + 1;
    }

    function update() {
        scheduled = false;
        const name = document.querySelector('#t-name-box')?.value.trim();
        const formula = document.querySelector(formulaSelector);
        const text = formula?.innerText.replace(/\r\n?/g, '\n') ?? '';
        const key = `${location.hash}\n${name}\n${text}`;
        if (key !== selectionKey) {
            dismissedKey = null;
            selectionKey = key;
        }

        const editor = document.querySelector('#waffle-rich-text-editor');
        if (!/^\$?[A-Z]+\$?[1-9]\d*$/i.test(name ?? '') || !text.trim() ||
            text.startsWith('=') || dismissedKey === key ||
            formula?.contains(document.activeElement) ||
            (editor?.getBoundingClientRect().width ?? 0) > 10) {
            panel.hidden = true;
            return;
        }

        const cell = cellBounds();
        if (!cell || !textOverflows(text, cell)) {
            panel.hidden = true;
            return;
        }

        address.textContent = name;
        if (content.textContent !== text) {
            content.textContent = text;
            content.scrollTop = 0;
        }
        panel.hidden = false;
        const { width, height } = panel.getBoundingClientRect();
        const left = Math.min(innerWidth - width - 12, Math.max(12, cell.right - width));
        const below = cell.bottom + 8;
        const above = cell.top - height - 8;
        const top = below + height <= innerHeight - 12 || above < 12 ? below : above;
        panel.style.left = `${Math.max(12, left)}px`;
        panel.style.top = `${Math.max(12, Math.min(top, innerHeight - height - 12))}px`;
    }

    function scheduleUpdate() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(update);
    }

    function dismiss() {
        dismissedKey = selectionKey;
        panel.hidden = true;
    }

    close.addEventListener('pointerdown', event => event.preventDefault());
    close.addEventListener('click', dismiss);
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !panel.hidden) {
            dismiss();
        }
    }, true);

    function observeSheet() {
        const formulaBar = document.querySelector('#formula-bar-name-box-wrapper');
        const editor = document.querySelector('#docs-editor');
        if (!formulaBar || !editor) return false;

        const observer = new MutationObserver(scheduleUpdate);
        const options = { subtree: true, childList: true, characterData: true, attributes: true };
        observer.observe(formulaBar, options);
        observer.observe(editor, {
            subtree: true,
            childList: true,
            attributes: true,
            attributeFilter: ['style', 'class'],
        });
        document.addEventListener('pointerup', scheduleUpdate, true);
        document.addEventListener('keyup', scheduleUpdate, true);
        document.addEventListener('focusin', scheduleUpdate);
        document.addEventListener('focusout', scheduleUpdate);
        window.addEventListener('resize', scheduleUpdate);
        window.addEventListener('hashchange', scheduleUpdate);
        scheduleUpdate();
        return true;
    }

    if (!observeSheet()) {
        const startup = new MutationObserver(() => {
            if (observeSheet()) startup.disconnect();
        });
        startup.observe(document.body, { childList: true, subtree: true });
    }
})();
