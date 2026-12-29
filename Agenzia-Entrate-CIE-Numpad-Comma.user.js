// ==UserScript==
// @name         Agenzia delle Entrate - CIE Login & Numpad Comma
// @namespace    tampermonkey-scripts
// @version      1.1.1
// @description  Opens the CIE login tab by default and types a comma with the numpad decimal key in amount fields.
// @match        https://iampe.agenziaentrate.gov.it/sam/UI/Login*
// @match        https://ivaservizi.agenziaentrate.gov.it/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    // The page may render or initialize its tabs after this script starts, so keep
    // trying until CIE stays selected. Any user interaction cancels the switch.
    function selectCieTab() {
        const interval = 100;
        const maxAttempts = 100;
        const stableChecks = 10;
        let attempts = 0;
        let stable = 0;

        const timer = setInterval(check, interval);
        const stop = event => {
            if (event && !event.isTrusted) return;
            clearInterval(timer);
            window.removeEventListener('pointerdown', stop, true);
            window.removeEventListener('keydown', stop, true);
        };
        window.addEventListener('pointerdown', stop, true);
        window.addEventListener('keydown', stop, true);
        check();

        function check() {
            if (++attempts > maxAttempts) return stop();
            const tabs = [...document.querySelectorAll('a[role="tab"]')];
            const findTab = name => tabs.find(tab => tab.textContent.trim() === name);
            const cie = findTab('CIE');
            if (!cie) return;
            if (cie.classList.contains('active')) {
                if (++stable >= stableChecks) stop();
                return;
            }
            stable = 0;
            // Only replace the default SPID tab, so any other selected tab is left alone.
            if (findTab('SPID')?.classList.contains('active')) cie.click();
        }
    }

    function isAmountField(element) {
        if (!(element instanceof HTMLInputElement) || element.type !== 'text') return false;
        if (element.readOnly || element.disabled) return false;
        // The site marks its decimal fields with a "smart-float" directive and a "0,00" placeholder.
        return element.getAttributeNames().some(name => name.includes('smart-float'))
            || /^0,0+$/.test(element.placeholder);
    }

    function replaceNumpadDot(event) {
        // With Num Lock off the same key reports "Delete" and must keep working.
        if (event.code !== 'NumpadDecimal' || event.key !== '.') return;
        if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;

        const field = event.composedPath()[0];
        if (!isAmountField(field)) return;

        event.preventDefault();
        // insertText respects the selection, maxlength and undo, and fires the input event.
        if (!document.execCommand('insertText', false, ',')) {
            field.setRangeText(',', field.selectionStart, field.selectionEnd, 'end');
            field.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }

    if (location.hostname === 'iampe.agenziaentrate.gov.it') {
        selectCieTab();
    } else {
        window.addEventListener('keydown', replaceNumpadDot, true);
    }
})();
