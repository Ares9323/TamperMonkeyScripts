// ==UserScript==
// @name         MakerWorld - Customizer Presets
// @namespace    tampermonkey-scripts
// @version      1.0.2
// @description  Save, restore, export, and import Parametric Model Maker configurations.
// @match        https://makerworld.com/*
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    if (!/\/makerlab\/parametricModelMaker\/?$/i.test(location.pathname)) return;

    const format = 'makerworld-customizer-preset';
    const panelSelector = '[aria-label="scrollable content"]:has(.MuiAccordionDetails-root)';
    const fontValue = '.mw-css-vz7ixl > p';
    const fontTrigger = '.mw-css-vz7ixl > .MuiBox-root';
    const fieldSelector = [
        'input:not([type=hidden],[type=file],[type=button],[type=submit],[type=reset])',
        'textarea', 'select', '[role=combobox]',
    ].join(', ');
    const tick = () => new Promise(resolve => setTimeout(resolve, 25));

    function generatorId() {
        const query = new URLSearchParams(location.search);
        const picker = document.querySelector('[aria-label="Select customization options..."]');
        const model = query.get('designId') || '';
        const file = (picker?.value || picker?.textContent || query.get('modelName') || '').trim();
        return model || file ? JSON.stringify([model, file]) : '';
    }

    function fields() {
        const entries = new Map();
        const panel = document.querySelector(panelSelector);
        if (!panel) return entries;

        for (const section of panel.querySelectorAll('.MuiAccordion-root')) {
            const group = section.querySelector('.MuiAccordion-heading')?.textContent.trim() || '';
            const details = section.querySelector('.MuiAccordionDetails-root');
            for (const row of details?.children ?? []) {
                const heading = row.firstElementChild;
                const label = heading?.querySelector('p')?.textContent.trim() ||
                    heading?.firstElementChild?.firstElementChild?.textContent.trim() || '';
                const font = row.querySelector(fontValue);
                let controls = [...row.querySelectorAll(fieldSelector)];
                const nonSlider = controls.filter(control => control.type !== 'range');
                // The numeric textbox and its slider represent the same parameter.
                if (nonSlider.length) controls = nonSlider;
                if (font) controls.push(font);
                const radios = controls.filter(control => control.type === 'radio');
                if (radios.length) controls = controls.filter(control => control.type !== 'radio' || control === radios[0]);

                for (const control of controls) {
                    const kind = control === font ? 'font' :
                        control.matches('[role=combobox]:not(input,select)') ? 'choice' :
                        control.tagName === 'SELECT' ? 'select' :
                        control.type === 'checkbox' ? 'toggle' :
                        control.type === 'radio' ? 'radio' : 'value';
                    const name = control.name || control.getAttribute('aria-label') || label;
                    const keyParts = [group, label || name, kind];
                    let index = 0;
                    while (entries.has(JSON.stringify([...keyParts, index]))) index++;
                    const key = JSON.stringify([...keyParts, index]);
                    const value = kind === 'toggle' ? control.checked :
                        kind === 'radio' ? radios.find(radio => radio.checked)?.value ?? null :
                        kind === 'font' || kind === 'choice' ? control.textContent.trim() : control.value;
                    entries.set(key, { control, row, kind, value, radios, label: label || name || group });
                }
            }
        }
        return entries;
    }

    function capture() {
        const generator = generatorId();
        const parameters = [...fields()].map(([key, { value }]) => [key, value]);
        if (!generator || !parameters.length) throw new Error('Wait for a named generator to finish loading.');
        return { format, version: 1, generator, parameters };
    }

    function writeValue(control, value) {
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control), 'value')?.set;
        if (!setter) return;
        setter.call(control, value);
        control.dispatchEvent(new Event('input', { bubbles: true }));
        control.dispatchEvent(new Event('change', { bubbles: true }));
        control.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    }

    async function waitFor(getElement) {
        for (let attempt = 0; attempt < 40; attempt++) {
            const element = getElement();
            if (element) return element;
            await tick();
        }
        return null;
    }

    function escapePopup(element) {
        element.dispatchEvent(new KeyboardEvent('keydown', {
            key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true,
        }));
    }

    async function applyFont({ row }, value) {
        const trigger = row.querySelector(fontTrigger);
        if (!trigger) return;
        trigger.click();
        const dialog = await waitFor(() => [...document.querySelectorAll('.MuiDialog-paper[role=dialog]')]
            .find(element => element.querySelector('input:not([type]), input[type=search]') &&
                element.querySelector('input[type=checkbox]')));
        if (!dialog) return;
        const search = dialog.querySelector('input:not([type]), input[type=search]');
        writeValue(search, value.split(':')[0]);
        const choice = await waitFor(() => [...dialog.querySelectorAll('span')]
            .find(element => element.textContent.trim() === value &&
                element.parentElement.querySelector(':scope > span input[type=checkbox]')));
        if (choice) choice.parentElement.querySelector(':scope > span input[type=checkbox]').click();
        await tick();
        if (dialog.isConnected) escapePopup(search);
    }

    async function applyChoice(control, value) {
        control.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
        if (control.getAttribute('aria-expanded') !== 'true') control.click();
        const list = await waitFor(() => {
            const id = control.getAttribute('aria-controls');
            return id ? document.getElementById(id) : null;
        });
        if (!list) return;
        const option = [...list.querySelectorAll('[role=option]')]
            .find(element => element.textContent.trim() === value && element.getAttribute('aria-disabled') !== 'true');
        if (option) option.click();
        else escapePopup(list);
    }

    function compatible(entry, value) {
        if (entry.kind === 'toggle') return typeof value === 'boolean';
        if (entry.kind === 'radio') return entry.radios.some(radio => radio.value === value) || entry.value === value;
        if (typeof value !== 'string') return false;
        if (entry.kind === 'select') return [...entry.control.options].some(option => option.value === value);
        return true;
    }

    function isHexColor(control) {
        return control.matches('input[type=color], input.MuiInputBase-inputAdornedStart[maxlength="6"]') ||
            (control.matches('input[maxlength="6"]') && control.style.textTransform === 'uppercase');
    }

    function normalizeHex(value) {
        if (typeof value !== 'string') return value;
        const hex = value.trim().replace(/^#/, '').toLowerCase();
        return /^[\da-f]{6}$/.test(hex) ? hex : value;
    }

    function matchesValue(entry, value) {
        if (!entry) return false;
        if (isHexColor(entry.control)) return normalizeHex(entry.value) === normalizeHex(value);
        return entry.value === value;
    }

    async function restore(preset) {
        if (preset?.format !== format || preset.version !== 1 || !Array.isArray(preset.parameters)) {
            throw new Error('This file is not a supported MakerWorld preset.');
        }
        if (!generatorId() || preset.generator !== generatorId()) {
            throw new Error('Open the same generator and source file before importing this preset.');
        }

        const current = fields();
        const validated = new Map();
        for (const pair of preset.parameters) {
            if (!Array.isArray(pair) || pair.length !== 2 || validated.has(pair[0]) ||
                !current.has(pair[0]) || !compatible(current.get(pair[0]), pair[1])) {
                throw new Error('The saved parameters do not match this generator.');
            }
            validated.set(...pair);
        }
        if (!current.size || validated.size !== current.size) {
            throw new Error('The saved parameters do not match this generator.');
        }

        for (const [key, value] of validated) {
            if (generatorId() !== preset.generator) throw new Error('The generator changed during restore.');
            const entry = fields().get(key);
            if (!entry || matchesValue(entry, value) || entry.control.disabled) continue;
            const { control, kind } = entry;
            if (kind === 'toggle') control.click();
            else if (kind === 'radio') entry.radios.find(radio => radio.value === value)?.click();
            else if (kind === 'font') await applyFont(entry, value);
            else if (kind === 'choice') await applyChoice(control, value);
            else if (isHexColor(control) && control.type !== 'color') {
                writeValue(control, normalizeHex(value));
            } else writeValue(control, value);
            await tick();
        }

        let restored;
        let missing;
        // Color pickers can normalize their textbox value after React commits the update.
        for (let attempt = 0; attempt < 12; attempt++) {
            if (generatorId() !== preset.generator) throw new Error('The generator changed during restore.');
            restored = fields();
            missing = [...validated].filter(([key, value]) => !matchesValue(restored.get(key), value));
            if (!missing.length) break;
            await tick();
        }
        return missing.map(([key, value]) => {
            const { label, control } = current.get(key);
            return isHexColor(control)
                ? label + ' (' + (value || 'empty') + ' → ' + (restored.get(key)?.value || 'empty') + ')'
                : label;
        });
    }

    function exportPreset() {
        const data = capture();
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'makerworld-preset-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return data.parameters.length + ' parameters exported.';
    }

    const host = document.createElement('div');
    host.id = 'makerworld-customizer-presets';
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
        :host { position: fixed; right: 16px; bottom: 16px; z-index: 1200; color-scheme: dark; }
        details { background: #232629; color: #fff; padding: 10px 12px; border: 1px solid #54595d;
          border-radius: 8px; box-shadow: 0 3px 14px #0005; font: 13px/1.5 system-ui, sans-serif; }
        summary { cursor: pointer; }
        .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; max-width: 290px; }
        button, select { font: inherit; color: inherit; background: #363b40; border: 1px solid #62686c;
          border-radius: 4px; padding: 4px 8px; }
        button { cursor: pointer; }
        select { width: 100%; }
        output { display: block; max-width: 290px; overflow-wrap: anywhere; }
    `;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Customizer presets';
    const actions = document.createElement('div');
    actions.className = 'actions';
    const saved = document.createElement('select');
    saved.setAttribute('aria-label', 'Saved preset');
    const status = document.createElement('output');
    const file = document.createElement('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    let busy = false;

    const keyFor = generator => format + ':' + generator;
    const library = generator => JSON.parse(localStorage.getItem(keyFor(generator)) || '[]');

    function refreshPresets() {
        const selected = saved.value;
        const options = library(generatorId()).map(({ name }) => new Option(name, name));
        saved.replaceChildren(new Option('Saved presets', ''), ...options);
        if (options.some(option => option.value === selected)) saved.value = selected;
    }

    async function run(action) {
        if (busy) return;
        busy = true;
        try {
            status.textContent = await action() || '';
        } catch (error) {
            status.textContent = error.message;
        } finally {
            busy = false;
        }
    }

    function addButton(label, action) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.addEventListener('click', () => run(action));
        actions.append(button);
    }

    async function loadPreset(data) {
        const missing = await restore(data);
        return missing.length ? 'Could not restore: ' + missing.join(', ') : 'Preset restored. Click Generate to update the preview.';
    }

    actions.append(saved);
    addButton('Save preset', () => {
        const data = capture();
        const name = window.prompt('Preset name')?.trim();
        if (!name) return;
        const presets = library(data.generator);
        const existing = presets.findIndex(preset => preset.name === name);
        if (existing >= 0 && !window.confirm('Replace this saved preset?')) return;
        if (existing >= 0) presets[existing] = { name, data };
        else presets.push({ name, data });
        localStorage.setItem(keyFor(data.generator), JSON.stringify(presets));
        refreshPresets();
        saved.value = name;
        return 'Preset saved in this browser.';
    });
    addButton('Load preset', () => {
        const entry = library(generatorId()).find(preset => preset.name === saved.value);
        if (!entry) throw new Error('Select a saved preset first.');
        return loadPreset(entry.data);
    });
    addButton('Delete preset', () => {
        const generator = generatorId();
        const name = saved.value;
        const presets = library(generator);
        if (!name || !presets.some(preset => preset.name === name)) {
            throw new Error('Select a saved preset first.');
        }
        if (!window.confirm('Delete the saved preset “' + name + '”?')) return;
        localStorage.setItem(keyFor(generator), JSON.stringify(presets.filter(preset => preset.name !== name)));
        refreshPresets();
        return 'Preset deleted from this browser.';
    });
    addButton('Export JSON', exportPreset);
    addButton('Import JSON', () => file.click());
    file.addEventListener('change', () => {
        const selected = file.files[0];
        file.value = '';
        if (selected) run(async () => loadPreset(JSON.parse(await selected.text())));
    });
    details.addEventListener('toggle', () => { if (details.open) run(refreshPresets); });
    details.append(summary, actions, status, file);
    shadow.append(style, details);
    document.body.append(host);
})();
