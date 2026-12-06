// ==UserScript==
// @name         Google Sheets - Overflow Cell Preview
// @namespace    tampermonkey-scripts
// @version      1.1.0
// @description  Shows scrollable text when a selected Google Sheets cell is too small to display it.
// @match        https://docs.google.com/spreadsheets/*
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    const formulaSelector = '#formula-bar-name-box-wrapper .cell-input';
    const disabledPreference = 'tampermonkey:sheets-overflow-cell-preview:disabled';
    const italian = document.documentElement.lang.toLowerCase().startsWith('it');
    const closeLabel = italian ? 'Chiudi anteprima' : 'Close preview';
    const labels = italian ? {
        edit: 'Modifica', save: 'Salva', cancel: 'Annulla',
        failed: 'Non riesco ad aprire la cella in modifica.',
        confirm: 'Premi Invio nella barra della formula per confermare.',
        enabled: 'Anteprima celle attiva',
        disabled: 'Anteprima celle disattivata',
    } : {
        edit: 'Edit', save: 'Save', cancel: 'Cancel',
        failed: 'Could not open this cell for editing.',
        confirm: 'Press Enter in the formula bar to confirm.',
        enabled: 'Cell preview on',
        disabled: 'Cell preview off',
    };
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
        .close {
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
        footer {
            padding: 8px 12px;
            border-top: 1px solid #e8eaed;
            text-align: right;
        }
        footer button {
            margin-left: 6px;
            padding: 5px 12px;
            border: 0;
            border-radius: 6px;
            background: transparent;
            color: #174ea6;
            font: inherit;
            cursor: pointer;
        }
        footer button.save { background: #1a73e8; color: white; }
        footer button.save:hover { background: #1765cc; }
        textarea {
            display: block;
            box-sizing: border-box;
            width: 100%;
            height: min(230px, 35vh);
            padding: 12px 16px;
            border: 0;
            resize: none;
            color: inherit;
            font: inherit;
            overscroll-behavior: contain;
        }
        [hidden] { display: none !important; }
        .status { padding: 8px 16px; }
        .toast {
            position: fixed;
            z-index: 2147483647;
            right: 24px;
            bottom: 52px;
            padding: 8px 14px;
            border-radius: 8px;
            background: #202124;
            color: white;
            font: 14px/1.5 Arial, sans-serif;
            pointer-events: none;
        }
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
    close.className = 'close';
    close.title = closeLabel;
    close.setAttribute('aria-label', closeLabel);
    close.textContent = '×';
    const content = document.createElement('div');
    content.className = 'content';
    content.tabIndex = 0;
    const measure = document.createElement('div');
    measure.className = 'measure';
    const field = document.createElement('textarea');
    field.setAttribute('aria-label', italian ? 'Testo della cella' : 'Cell text');
    field.hidden = true;
    const footer = document.createElement('footer');
    const edit = document.createElement('button');
    const save = document.createElement('button');
    const cancel = document.createElement('button');
    for (const [button, label] of [[edit, labels.edit], [save, labels.save], [cancel, labels.cancel]]) {
        button.type = 'button';
        button.textContent = label;
    }
    save.className = 'save';
    save.hidden = cancel.hidden = true;
    const status = document.createElement('div');
    status.className = 'status';
    status.setAttribute('role', 'status');
    status.hidden = true;
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.setAttribute('role', 'status');
    toast.hidden = true;

    header.append(address, close);
    footer.append(edit, cancel, save);
    panel.append(header, content, field, status, footer);
    shadow.append(style, panel, measure, toast);
    document.body.append(host);

    let scheduled = false;
    let selectionKey = '';
    let dismissedKey = null;
    let draftKey = null;
    let pendingFormula = null;
    let enabled = true;
    let toastTimer;
    try {
        enabled = localStorage.getItem(disabledPreference) !== '1';
    } catch {
        // The shortcut still works for this page when storage is unavailable.
    }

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
        const bold = document.querySelector('#t-bold:is([aria-pressed="true"], [aria-checked="true"])');
        const italic = document.querySelector('#t-italic:is([aria-pressed="true"], [aria-checked="true"])');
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

    function readSelection() {
        const name = document.querySelector('#t-name-box')?.value.trim();
        const formula = document.querySelector(formulaSelector);
        let text = formula?.innerText.replace(/\r\n?/g, '\n') ?? '';
        // Sheets ends the formula editor with a placeholder break, even for one-line cells.
        if (formula?.lastChild?.nodeName === 'BR' && text.endsWith('\n')) {
            text = text.slice(0, -1);
        }
        const key = JSON.stringify([location.href, name, text]);
        return { name, formula, text, key };
    }

    function setStatus(message = '') {
        status.textContent = message;
        status.hidden = !message;
    }

    function endEdit() {
        draftKey = null;
        field.hidden = save.hidden = cancel.hidden = true;
        content.hidden = edit.hidden = false;
        setStatus();
    }

    function update() {
        scheduled = false;
        if (pendingFormula?.contains(document.activeElement)) return;
        if (pendingFormula) {
            pendingFormula = null;
            footer.hidden = false;
            setStatus();
        }
        const { name, formula, text, key } = readSelection();
        if (key !== selectionKey) {
            endEdit();
            dismissedKey = null;
            selectionKey = key;
        }

        if (!enabled) {
            panel.hidden = true;
            return;
        }

        const editor = document.querySelector('#waffle-rich-text-editor');
        if (!/^\$?[A-Z]+\$?[1-9]\d*$/i.test(name ?? '') || !text.trim() ||
            text.startsWith('=') || dismissedKey === key ||
            formula?.contains(document.activeElement) ||
            (editor?.getBoundingClientRect().width ?? 0) > 10) {
            endEdit();
            panel.hidden = true;
            return;
        }

        const cell = cellBounds();
        if (!cell || !textOverflows(text, cell)) {
            panel.hidden = true;
            return;
        }

        address.textContent = name;
        edit.disabled = !formula?.isContentEditable;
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
        endEdit();
        dismissedKey = selectionKey;
        panel.hidden = true;
    }

    function togglePreview() {
        enabled = !enabled;
        try {
            localStorage.setItem(disabledPreference, enabled ? '0' : '1');
        } catch {
            // Keep the new setting for this page.
        }
        dismissedKey = null;
        if (!enabled) panel.hidden = true;
        toast.textContent = enabled ? labels.enabled : labels.disabled;
        toast.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { toast.hidden = true; }, 1800);
        scheduleUpdate();
    }

    function saveEdit() {
        const { formula, key, text } = readSelection();
        if (!draftKey || key !== draftKey || !cellBounds()) {
            endEdit();
            scheduleUpdate();
            return;
        }
        const replacement = field.value;
        if (replacement === text) {
            endEdit();
            scheduleUpdate();
            return;
        }
        if (!formula?.isContentEditable) {
            setStatus(labels.failed);
            return;
        }

        formula.focus({ preventScroll: true });
        if (readSelection().key !== draftKey || !formula.contains(document.activeElement)) {
            setStatus(labels.failed);
            return;
        }

        const range = document.createRange();
        range.selectNodeContents(formula);
        const selection = document.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        // The text prefix keeps Sheets from interpreting the draft as a formula or number.
        const inserted = replacement
            ? document.execCommand('insertText', false, "'" + replacement)
            : document.execCommand('delete');
        if (!inserted) {
            field.focus({ preventScroll: true });
            setStatus(labels.failed);
            return;
        }

        endEdit();
        pendingFormula = formula;
        footer.hidden = true;
        content.hidden = true;
        setStatus(labels.confirm);
        formula.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true,
        }));
        scheduleUpdate();
    }

    edit.addEventListener('click', () => {
        const { key, text } = readSelection();
        if (key !== selectionKey) {
            scheduleUpdate();
            return;
        }
        draftKey = key;
        field.value = text;
        field.hidden = save.hidden = cancel.hidden = false;
        content.hidden = edit.hidden = true;
        field.focus({ preventScroll: true });
        scheduleUpdate();
    });
    save.addEventListener('click', saveEdit);
    cancel.addEventListener('click', () => {
        endEdit();
        edit.focus({ preventScroll: true });
        scheduleUpdate();
    });
    field.addEventListener('keydown', event => {
        event.stopPropagation();
        if (event.key === 'Escape') {
            event.preventDefault();
            cancel.click();
        } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            saveEdit();
        }
    });
    close.addEventListener('pointerdown', event => event.preventDefault());
    close.addEventListener('click', dismiss);
    document.addEventListener('keydown', event => {
        if (event.code === 'KeyO' && event.altKey && event.shiftKey &&
            !event.ctrlKey && !event.metaKey && !event.isComposing) {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (!event.repeat) togglePreview();
            return;
        }
        if (event.key === 'Escape' && !panel.hidden && !draftKey && !pendingFormula) {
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
