// ==UserScript==
// @name         Game UI Database - Screenshot Saver
// @namespace    tampermonkey-scripts
// @version      1.1.0
// @description  Saves the open game's screenshots as WebP into one folder per section, with a CSV catalog of their tags. For personal reference only.
// @match        https://www.gameuidatabase.com/gameData.php*
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    const downloadDelay = 800;
    // About a third of the JPG at the same look. Animated GIFs and videos are saved as they are.
    const webpQuality = 0.9;
    const converted = ['jpg', 'jpeg', 'png'];
    // The first catalog found in the chosen folder is the one that is updated. With none, the last is created.
    const catalogs = [
        {
            name: 'catalogo.csv', image: 'immagine', video: 'video',
            columns: ['percorso', 'gioco', 'anno', 'sezione', 'tag', 'tag_gioco', 'tipo', 'risoluzione', 'id', 'url'],
        },
        {
            name: 'catalog.csv', image: 'image', video: 'video',
            columns: ['path', 'game', 'year', 'section', 'tags', 'game_tags', 'type', 'resolution', 'id', 'url'],
        },
    ];
    // Excel expects semicolons in locales that use a decimal comma, such as Italian.
    const separator = ';';
    const logPrefix = '[Game UI Database - Screenshot Saver]';

    const clean = text => (text || '').replace(/\s+/g, ' ').trim();
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

    // Windows rejects some characters, as well as trailing dots and spaces.
    function safeName(text, maxLength = 90) {
        return clean(text)
            .replace(/\s*:\s*/g, ' - ')
            .replace(/\s*[\/\\|]\s*/g, '-')
            .replace(/[<>"?*\x00-\x1f]/g, '')
            .slice(0, maxLength)
            .replace(/[. ]+$/, '') || 'Untitled';
    }

    function readGame() {
        const header = document.querySelector('#GameDataHeader');
        const texts = [];
        if (header) {
            const walker = document.createTreeWalker(header, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                const text = clean(walker.currentNode.nodeValue);
                if (text && !walker.currentNode.parentElement.closest('script, style')) texts.push(text);
            }
        }
        const title = clean(document.querySelector('#headerContent .heading3')?.textContent)
            || clean(document.title.split('|')[0]);
        // The header lists the title, then the year, then the game's tags.
        const yearIndex = texts.findIndex((text, index) => index > 0 && /^(19|20)\d{2}$/.test(text));
        return {
            title,
            year: yearIndex > 0 ? texts[yearIndex] : '',
            tags: [...new Set(texts.slice(yearIndex > 0 ? yearIndex + 1 : 1))],
        };
    }

    function readScreenshots() {
        const entries = [];
        const seen = new Set();
        let section = 'Other';
        for (const element of document.querySelectorAll('h4.headingGameCount, a.galleryimage')) {
            if (element.tagName === 'H4') {
                section = clean(element.textContent) || 'Other';
                continue;
            }
            const url = element.href;
            const extension = new URL(url).pathname.match(/\.(jpe?g|png|webp|gif|mp4|webm)$/i)?.[1].toLowerCase();
            if (!extension || new URL(url).origin !== location.origin) continue;
            const id = element.dataset.imageid || url;
            if (seen.has(id)) continue;
            seen.add(id);

            const tagButtons = element.closest('.card')?.querySelectorAll('.card-body button') ?? [];
            entries.push({
                id, url, section, extension,
                tags: [...tagButtons].map(button => clean(button.textContent)).filter(Boolean),
                video: extension === 'mp4' || extension === 'webm',
                resolution: element.dataset.size || '',
            });
        }
        return entries;
    }

    const toCell = value => '"' + String(value ?? '').replace(/"/g, '""') + '"';

    function firstCell(line) {
        const match = line.match(/^"((?:[^"]|"")*)"/);
        return match ? match[1].replace(/""/g, '"') : line.split(separator)[0];
    }

    async function findCatalog(root) {
        for (const catalog of catalogs) if (await alreadySaved(root, catalog.name)) return catalog;
        return catalogs.at(-1);
    }

    // Rows for the same path are replaced, so saving a game again adds no duplicates.
    async function updateCatalog(root, catalog, rows) {
        if (!rows.length) return;
        const handle = await root.getFileHandle(catalog.name, { create: true });
        const previous = (await (await handle.getFile()).text()).replace(/^\uFEFF/, '');
        const updated = new Set(rows.map(row => row[0]));
        const kept = previous.split(/\r?\n/).slice(1).filter(line => line.trim() && !updated.has(firstCell(line)));
        const lines = [catalog.columns, ...rows].map(row => row.map(toCell).join(separator));
        lines.splice(1, 0, ...kept);
        const output = await handle.createWritable();
        await output.write('\uFEFF' + lines.join('\r\n') + '\r\n');
        await output.close();
    }

    async function alreadySaved(folder, name) {
        try {
            const handle = await folder.getFileHandle(name);
            return (await handle.getFile()).size > 0;
        } catch (error) {
            if (error.name === 'NotFoundError') return false;
            throw error;
        }
    }

    async function toWebp(blob) {
        // Without the colour conversion the pixels keep the values of the file.
        const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        bitmap.close();
        const result = await canvas.convertToBlob({ type: 'image/webp', quality: webpQuality });
        // A browser that cannot write WebP answers with a PNG.
        if (result.type !== 'image/webp') throw new Error('This browser cannot write WebP');
        return result;
    }

    class AccessRefusedError extends Error {}

    async function download(entry, folder, name, signal) {
        const response = await fetch(entry.url, { signal });
        const type = response.headers.get('content-type') || '';
        // Stop when the site limits access, and never try to work around it.
        if (response.status === 403 || response.status === 429 || type.includes('text/html')) {
            throw new AccessRefusedError(`the site refused the request (${response.status})`);
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const original = await response.blob();
        const blob = converted.includes(entry.extension) ? await toWebp(original) : original;
        const handle = await folder.getFileHandle(name, { create: true });
        const output = await handle.createWritable();
        await output.write(blob);
        await output.close();
    }

    const host = document.createElement('div');
    host.id = 'game-ui-database-screenshot-saver';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
        <style>
            :host { position: fixed; left: 16px; bottom: 16px; z-index: 99999; }
            * { box-sizing: border-box; font: 14px/1.4 system-ui, sans-serif; }
            button { cursor: pointer; border: 0; border-radius: 8px; padding: 9px 14px; background: #6d3fd1; color: #fff; font-weight: 600; }
            button:disabled { opacity: .5; cursor: default; }
            button:focus-visible, input:focus-visible { outline: 2px solid #c9b3ff; outline-offset: 2px; }
            #panel { width: 310px; margin-bottom: 8px; padding: 14px; border-radius: 12px; background: #1b1922; color: #f2eff9; box-shadow: 0 8px 30px #0008; }
            #panel[hidden], #stop[hidden] { display: none; }
            #title { font-weight: 700; margin-bottom: 8px; }
            #sections { max-height: 240px; overflow: auto; margin-bottom: 8px; }
            label { display: flex; gap: 8px; align-items: center; padding: 3px 0; }
            .count { margin-left: auto; color: #b3abc6; }
            .videos { border-top: 1px solid #3a3548; padding-top: 8px; margin-bottom: 10px; }
            #status { margin-top: 10px; color: #cfc7e2; min-height: 20px; overflow-wrap: anywhere; }
            #stop { background: #4a4458; }
        </style>
        <div id="panel" hidden>
            <div id="title"></div>
            <div id="sections"></div>
            <label class="videos"><input type="checkbox" id="videos"> Include videos <span class="count" id="video-count"></span></label>
            <button type="button" id="save">Choose folder and save</button>
            <button type="button" id="stop" hidden>Stop</button>
            <div id="status" role="status"></div>
        </div>
        <button type="button" id="toggle">Save screenshots</button>
    `;
    document.body.append(host);

    const byId = id => shadow.getElementById(id);
    const panel = byId('panel');
    const videos = byId('videos');
    const saveButton = byId('save');
    const stopButton = byId('stop');
    const status = byId('status');
    let entries = [];
    let controller = null;

    function refreshCounts() {
        let total = 0;
        for (const checkbox of shadow.querySelectorAll('#sections input')) {
            const count = entries.filter(entry =>
                entry.section === checkbox.value && (videos.checked || !entry.video)).length;
            checkbox.parentElement.querySelector('.count').textContent = count;
            if (checkbox.checked) total += count;
        }
        saveButton.textContent = `Choose folder and save (${total})`;
        saveButton.disabled = !total || !!controller;
    }

    function createSectionRow(section) {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = true;
        checkbox.value = section;
        const count = document.createElement('span');
        count.className = 'count';
        label.append(checkbox, section, count);
        return label;
    }

    function refreshPanel() {
        entries = readScreenshots();
        byId('title').textContent = readGame().title;
        byId('video-count').textContent = entries.filter(entry => entry.video).length;
        const sections = new Set(entries.map(entry => entry.section));
        byId('sections').replaceChildren(...[...sections].map(createSectionRow));
        refreshCounts();
        status.textContent = entries.length ? '' : 'No screenshots found on this page.';
    }

    async function saveSelection() {
        if (controller) return;
        if (!window.showDirectoryPicker) {
            status.textContent = 'This browser cannot write to a folder. Use Chrome or Edge.';
            return;
        }
        const selected = new Set([...shadow.querySelectorAll('#sections input:checked')].map(checkbox => checkbox.value));
        const queue = entries.filter(entry => selected.has(entry.section) && (videos.checked || !entry.video));

        let root;
        try {
            root = await window.showDirectoryPicker({ id: 'game-ui', mode: 'readwrite' });
        } catch (error) {
            if (error.name !== 'AbortError') status.textContent = 'Could not open the folder: ' + error.message;
            return;
        }

        controller = new AbortController();
        const { signal } = controller;
        stopButton.hidden = false;
        refreshCounts();

        const game = readGame();
        let catalog = catalogs.at(-1);
        const gameFolderName = safeName(game.title);
        const rows = [];
        let added = 0;
        let skipped = 0;
        let failed = 0;
        let interruption = '';

        try {
            catalog = await findCatalog(root);
            const gameFolder = await root.getDirectoryHandle(gameFolderName, { create: true });
            for (const [index, entry] of queue.entries()) {
                if (signal.aborted) break;
                status.textContent = `${index + 1} of ${queue.length}: ${entry.tags.join(', ') || entry.section}`;
                const folderName = safeName(entry.section);
                const fileId = safeName(String(entry.id).split('/').pop(), 40);
                const baseName = `${safeName(entry.tags.join(' + ') || entry.section)} [${fileId}]`;
                const originalName = `${baseName}.${entry.extension}`;
                let fileName = converted.includes(entry.extension) ? `${baseName}.webp` : originalName;
                try {
                    const folder = await gameFolder.getDirectoryHandle(folderName, { create: true });
                    if (await alreadySaved(folder, fileName)) {
                        skipped++;
                    } else if (await alreadySaved(folder, originalName)) {
                        // Saved by an older version and not converted yet.
                        fileName = originalName;
                        skipped++;
                    } else {
                        await download(entry, folder, fileName, signal);
                        added++;
                        if (index < queue.length - 1) await wait(downloadDelay);
                    }
                    rows.push([
                        `${gameFolderName}/${folderName}/${fileName}`, game.title, game.year, entry.section,
                        entry.tags.join(', '), game.tags.join(', '), entry.video ? catalog.video : catalog.image,
                        entry.resolution, entry.id, entry.url,
                    ]);
                } catch (error) {
                    if (signal.aborted) break;
                    if (error instanceof AccessRefusedError) {
                        interruption = error.message;
                        break;
                    }
                    failed++;
                    console.warn(logPrefix, entry.url, error);
                }
            }
        } catch (error) {
            interruption = error.message;
        }

        let catalogWarning = '';
        try {
            await updateCatalog(root, catalog, rows);
        } catch (error) {
            catalogWarning = ` Catalog not updated: close ${catalog.name} if it is open in Excel, then save again (files already saved are skipped).`;
            console.warn(logPrefix, error);
        }
        const outcome = interruption ? `Interrupted: ${interruption}.` : signal.aborted ? 'Stopped.' : 'Done.';
        status.textContent = `${outcome} ${added} new, ${skipped} already saved, ${failed} failed.${catalogWarning}`;
        controller = null;
        stopButton.hidden = true;
        refreshCounts();
    }

    byId('toggle').addEventListener('click', () => {
        panel.hidden = !panel.hidden;
        if (!panel.hidden && !controller) refreshPanel();
    });
    panel.addEventListener('change', refreshCounts);
    stopButton.addEventListener('click', () => controller?.abort());
    saveButton.addEventListener('click', saveSelection);
})();
