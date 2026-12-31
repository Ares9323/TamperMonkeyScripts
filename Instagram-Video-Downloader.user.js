// ==UserScript==
// @name         Instagram - Video Downloader
// @namespace    tampermonkey-scripts
// @version      1.0.0
// @description  Shows a download button when you hover a video in an Instagram post or reel. For personal use only.
// @match        https://www.instagram.com/*
// @grant        none
// @noframes
// @run-at       document-idle
// ==/UserScript==

(() => {
    'use strict';

    // Public ID that Instagram's own web client sends with its requests.
    const appId = '936619743392459';
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const buttonSize = 40;
    const minVideoSize = 150;
    const maxDurationDifference = 0.5;
    const logPrefix = '[Instagram - Video Downloader]';
    const italian = document.documentElement.lang.toLowerCase().startsWith('it');
    const labels = italian ? {
        download: 'Scarica video',
        busy: 'Scaricamento in corso…',
        done: 'Video scaricato',
        failed: 'Download non riuscito',
    } : {
        download: 'Download video',
        busy: 'Downloading…',
        done: 'Video downloaded',
        failed: 'Download failed',
    };

    let currentVideo = null;
    let pointer = null;
    let framePending = false;
    let busy = false;
    let resetTimer = 0;

    const button = document.createElement('button');
    button.type = 'button';
    Object.assign(button.style, {
        position: 'fixed',
        zIndex: '2147483647',
        display: 'none',
        width: `${buttonSize}px`,
        height: `${buttonSize}px`,
        padding: '0',
        border: '0',
        borderRadius: '50%',
        background: 'rgba(0, 0, 0, 0.7)',
        color: '#fff',
        font: '600 20px/1 system-ui, sans-serif',
        cursor: 'pointer',
    });

    function setState(state) {
        clearTimeout(resetTimer);
        button.textContent = { download: '⬇', busy: '…', done: '✓', failed: '!' }[state];
        button.title = labels[state];
        button.setAttribute('aria-label', labels[state]);
        if (state === 'done' || state === 'failed') {
            resetTimer = setTimeout(() => setState('download'), 3000);
        }
    }

    const codeFrom = path => {
        const code = path.match(/\/(?:p|reel|reels|tv)\/([\w-]+)/)?.[1];
        return code === 'audio' ? null : code;
    };

    // An open post has its code in the address bar. In the feed, the code is in the
    // link around the post's date.
    function findCode(video) {
        const fromAddress = codeFrom(location.pathname);
        if (fromAddress) return fromAddress;
        const date = video.closest('article')?.querySelector('a[href*="/p/"] time, a[href*="/reel/"] time');
        const link = date?.closest('a');
        return link ? codeFrom(new URL(link.href).pathname) : null;
    }

    // Post codes are numeric media IDs in base 64. Private posts append extra characters.
    function mediaId(code) {
        let id = 0n;
        for (const character of code.slice(0, 11)) {
            id = id * 64n + BigInt(alphabet.indexOf(character));
        }
        return id;
    }

    async function fetchMedia(code) {
        const response = await fetch(`/api/v1/media/${mediaId(code)}/info/`, {
            headers: { 'X-IG-App-ID': appId },
        });
        if (!response.ok) throw new Error(`Instagram replied ${response.status}`);
        const media = (await response.json()).items?.[0];
        if (!media) throw new Error('Post not found in the reply');
        return media;
    }

    // Compare durations to pick the right video in a carousel, and to avoid saving
    // another post if the address bar is out of date.
    function pickVideo(media, duration) {
        const videos = (media.carousel_media || [media])
            .map((item, index) => ({ item, index }))
            .filter(({ item }) => item.video_versions?.length);
        if (!videos.length) throw new Error('No video in this post');

        const difference = ({ item }) => Math.abs(item.video_duration - duration);
        const comparable = Number.isFinite(duration)
            && videos.every(({ item }) => Number.isFinite(item.video_duration));
        if (!comparable) {
            if (videos.length === 1) return videos[0];
            throw new Error('Could not tell which carousel video is playing');
        }

        const best = videos.reduce((a, b) => (difference(b) < difference(a) ? b : a));
        if (difference(best) > maxDurationDifference) {
            throw new Error('The post found does not match the video on screen');
        }
        return best;
    }

    function saveFile(blob, name) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = name;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    async function download(video) {
        const code = findCode(video);
        if (!code) throw new Error('Post code not found');
        const media = await fetchMedia(code);
        const { item, index } = pickVideo(media, video.duration);
        const best = item.video_versions.reduce((a, b) => (b.width * b.height > a.width * a.height ? b : a));

        const response = await fetch(best.url);
        if (!response.ok) throw new Error(`Video server replied ${response.status}`);
        const suffix = media.carousel_media ? `_${index + 1}` : '';
        saveFile(await response.blob(), `${media.user?.username || 'instagram'}_${code}${suffix}.mp4`);
    }

    function hide() {
        currentVideo = null;
        button.style.display = 'none';
    }

    function update() {
        framePending = false;
        if (!pointer) return;
        const stack = document.elementsFromPoint(pointer.x, pointer.y);
        // Instagram covers its videos with transparent layers, so check the whole stack.
        const video = stack.find(element => element.tagName === 'VIDEO');
        const box = video?.getBoundingClientRect();
        if (!video || box.width < minVideoSize || box.height < minVideoSize) {
            if (stack[0] !== button) hide();
            return;
        }
        currentVideo = video;
        button.style.left = `${Math.max(box.left, 0) + 12}px`;
        button.style.top = `${Math.max(box.top, 0) + 12}px`;
        button.style.display = 'block';
    }

    function scheduleUpdate() {
        if (framePending) return;
        framePending = true;
        requestAnimationFrame(update);
    }

    // Keep Instagram from treating a click on the button as a click outside the post.
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) {
        button.addEventListener(type, event => event.stopPropagation());
    }
    button.addEventListener('click', async event => {
        event.preventDefault();
        event.stopPropagation();
        if (busy || !currentVideo) return;
        busy = true;
        setState('busy');
        try {
            await download(currentVideo);
            setState('done');
        } catch (error) {
            console.error(logPrefix, error);
            setState('failed');
            button.title = `${labels.failed}: ${error.message}`;
        } finally {
            busy = false;
        }
    });

    document.addEventListener('pointermove', event => {
        pointer = { x: event.clientX, y: event.clientY };
        scheduleUpdate();
    }, { capture: true, passive: true });
    document.addEventListener('scroll', scheduleUpdate, { capture: true, passive: true });

    setState('download');
    document.body.append(button);
})();
