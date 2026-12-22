// NoTorrent HTTP adapter for ARVIO-Local (sideload build, plain getStreams contract).
// Calls the public Stremio-compatible HTTP endpoint and returns only direct media URLs.
// It does not resolve torrents, debrid links, redirects, paywalls or external players.
// @arvio-settings [{"key":"baseUrl","label":"Endpoint NoTorrent (origine HTTPS)","type":"text","default":"https://addon.notorrent2.workers.dev"},{"key":"imdbMap","label":"Mappa TMDB → IMDb (opzionale)","type":"json","default":"{}"}]

(function () {
    'use strict';

    var DEFAULT_BASE = 'https://addon.notorrent2.workers.dev';
    var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    var MAX_BODY = 4 * 1024 * 1024;
    var MAX_STREAMS = 20;

    function getSettings() {
        return (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS : {};
    }

    function isPositiveInteger(value) {
        return isFinite(value) && Math.floor(value) === value && value >= 1;
    }

    function normalizeBase(raw) {
        var value = String(raw || '').trim();
        if (!value) value = DEFAULT_BASE;
        var m = /^(https:\/\/[a-zA-Z0-9.-]+(?::[0-9]{1,5})?)/i.exec(value);
        if (!m) return '';
        return m[1].replace(/\/$/, '');
    }

    function safeJson(text) {
        if (typeof text !== 'string' || !text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
    }

    function isSafeUrl(value) {
        if (typeof value !== 'string' || !value || value.length > 4096 || /[\s\\]/.test(value)) return false;
        var m = /^(https:\/\/)([a-zA-Z0-9.-]+)(?::([0-9]{1,5}))?([\/?#]|$)/i.exec(value);
        if (!m) return false;
        var host = m[2].toLowerCase();
        if (!host || host === 'localhost' || /(^|\.)local$/i.test(host)) return false;
        if (/^(?:127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host)) return false;
        if (host.indexOf('..') !== -1) return false;
        var labels = host.split('.');
        for (var i = 0; i < labels.length; i++) {
            if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(labels[i])) return false;
        }
        if (m[3] && (+m[3] < 1 || +m[3] > 65535)) return false;
        return true;
    }

    function originOf(value) {
        var m = /^(https:\/\/[a-zA-Z0-9.-]+(?::[0-9]{1,5})?)/i.exec(String(value || ''));
        return m ? m[1] : '';
    }

    function resolveUrl(ref, base) {
        var value = String(ref || '').trim();
        if (!value) return '';
        if (/^https:\/\//i.test(value)) return value;
        if (value.indexOf('//') === 0) return 'https:' + value;
        if (typeof URL === 'function') {
            try { return new URL(value, base).href; } catch (e) { /* QuickJS fallback below */ }
        }
        var m = /^(https:\/\/[^\/?#]+)([^?#]*)/i.exec(String(base || ''));
        if (!m) return '';
        var origin = m[1];
        if (value.charAt(0) === '/') return origin + value;
        var basePath = m[2] || '/';
        if (value.charAt(0) === '?') return origin + basePath + value;
        var dir = basePath.substring(0, basePath.lastIndexOf('/') + 1);
        var combined = dir + value;
        var suffix = '';
        var hash = combined.indexOf('#');
        if (hash !== -1) { suffix = combined.slice(hash); combined = combined.slice(0, hash); }
        var parts = combined.split('/');
        var out = [];
        for (var i = 0; i < parts.length; i++) {
            var part = parts[i];
            if (part === '.' || (part === '' && i > 0 && i < parts.length - 1)) continue;
            if (part === '..') { if (out.length > 1) out.pop(); }
            else out.push(part);
        }
        return origin + out.join('/') + suffix;
    }

    function pathOf(value) {
        return String(value || '').split('#')[0].split('?')[0].toLowerCase();
    }

    function isDirectMedia(value) {
        if (!isSafeUrl(value)) return false;
        var path = pathOf(value);
        if (/\/(?:redirect|embed|watch|play|player|iframe|paywall|upgrade|premium|paypal|discord)(?:\/|$)/i.test(path)) return false;
        return /\.(?:m3u8|mp4|m4v|mov|webm|mpd)$/i.test(path);
    }

    async function request(url, headers) {
        if (!isSafeUrl(url)) return null;
        try {
            var response = await fetch(url, {
                method: 'GET',
                headers: headers || { 'User-Agent': UA, 'Accept': 'application/json' },
                redirect: 'error',
                arvioPublicOnly: true,
            });
            if (!response || !(response.ok || (response.status >= 200 && response.status < 300))) return null;
            var body = await response.text();
            if (typeof body !== 'string' || body.length > MAX_BODY) return null;
            return body;
        } catch (e) {
            return null;
        }
    }

    async function requestJson(url, headers) {
        var body = await request(url, headers);
        return body === null ? null : safeJson(body);
    }

    function readMap(raw) {
        if (!raw) return {};
        if (typeof raw === 'string') {
            try { raw = JSON.parse(raw); } catch (e) { return {}; }
        }
        return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    }

    async function imdbFromTmdb(tmdbId, type, settings) {
        var key = type + ':' + tmdbId;
        var mapped = readMap(settings.imdbMap)[key] || readMap(settings.imdbMap)[tmdbId];
        if (typeof mapped === 'string' && /^tt\d{7,10}$/.test(mapped)) return mapped;

        var apiKey = '';
        try {
            if (typeof TMDB_API_KEY !== 'undefined' && TMDB_API_KEY) apiKey = String(TMDB_API_KEY).trim();
        } catch (e) {}
        if (apiKey && apiKey !== 'undefined' && apiKey !== 'null') {
            var apiUrl = 'https://api.themoviedb.org/3/' + type + '/' + tmdbId +
                '/external_ids?api_key=' + encodeURIComponent(apiKey);
            var data = await requestJson(apiUrl, { 'User-Agent': UA, 'Accept': 'application/json' });
            if (data && typeof data.imdb_id === 'string' && /^tt\d{7,10}$/.test(data.imdb_id)) return data.imdb_id;
        }

        // TMDB's public page also exposes the IMDb external link when no API key is compiled in.
        var page = await request('https://www.themoviedb.org/' + type + '/' + tmdbId + '?language=en', {
            'User-Agent': UA,
            'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
        });
        if (page) {
            var match = /imdb\.com\/title\/(tt\d{7,10})(?:[^0-9]|$)/i.exec(page);
            if (match) return match[1];
        }
        return '';
    }

    function qualityFromText(value) {
        var text = String(value || '').toLowerCase();
        if (/\b4k\b|2160\s*p/.test(text)) return '2160p';
        var m = /(1080|720|480|360)\s*p/.exec(text);
        return m ? m[1] + 'p' : 'Auto';
    }

    function explicitAudioLanguage(item) {
        var value = item && item.language;
        if (!value && item && item.behaviorHints && typeof item.behaviorHints === 'object') {
            value = item.behaviorHints.language;
        }
        if (Array.isArray(value)) value = value.join(', ');
        if (typeof value !== 'string') return '';
        return value.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200);
    }

    function normalizeStream(item, base) {
        if (!item || typeof item !== 'object') return null;
        // External player/payment/community links are never direct media for
        // this adapter. Do not use them as a fallback.
        var raw = typeof item.url === 'string' ? item.url : '';
        if (typeof raw !== 'string' || !raw) return null;
        var url = resolveUrl(raw, base + '/');
        if (!isDirectMedia(url)) return null;

        var title = String(item.title || item.name || 'NoTorrent').replace(/[\r\n\t]+/g, ' ').trim();
        if (!title) title = 'NoTorrent';
        // Never turn a payment, community or upgrade entry into a playable source.
        if (/paypal|discord|upgrade|premium|join our/i.test(title)) return null;
        title = title.slice(0, 200);
        var quality = typeof item.quality === 'string' && item.quality ? item.quality.slice(0, 40) : qualityFromText(title + ' ' + (item.name || ''));
        var stream = {
            name: 'NoTorrent',
            provider: 'NoTorrent',
            title: title,
            url: url,
            quality: quality,
            headers: { 'User-Agent': UA },
        };
        if (/\.m3u8$/i.test(pathOf(url))) stream.type = 'hls';
        else if (/\.mpd$/i.test(pathOf(url))) stream.type = 'dash';
        var language = explicitAudioLanguage(item);
        if (language) stream.language = language;
        return stream;
    }

    async function getStreams(tmdbId, mediaType, season, episode) {
        var settings = getSettings();
        var base = normalizeBase(settings.baseUrl);
        var id = String(tmdbId == null ? '' : tmdbId).trim();
        var type = String(mediaType || '').toLowerCase();
        var isTv = type === 'tv' || type === 'series' || type === 'show' || type === 'tvshow';
        var isMovie = type === 'movie';
        if (!base || !/^\d+$/.test(id) || (!isTv && !isMovie)) return [];

        var seasonNumber = season == null ? 1 : Number(season);
        var episodeNumber = episode == null ? 1 : Number(episode);
        if (isTv && (!isPositiveInteger(seasonNumber) || !isPositiveInteger(episodeNumber))) return [];
        if (isTv) { seasonNumber = parseInt(seasonNumber, 10); episodeNumber = parseInt(episodeNumber, 10); }
        var tmdbType = isTv ? 'tv' : 'movie';

        var imdb = await imdbFromTmdb(id, tmdbType, settings);
        var ids = [];
        if (imdb) ids.push(imdb);
        ids.push('tmdb_' + id);

        var results = [];
        var seen = {};
        for (var i = 0; i < ids.length && results.length < MAX_STREAMS; i++) {
            var stremioId = ids[i] + (isTv ? ':' + seasonNumber + ':' + episodeNumber : '');
            if (!/^(?:tt\d{7,10}|tmdb_\d+)(?::\d{1,4}){0,2}$/.test(stremioId)) continue;
            var endpoint = base + '/stream/' + (isTv ? 'series' : 'movie') + '/' + stremioId + '.json';
            var data = await requestJson(endpoint, { 'User-Agent': UA, 'Accept': 'application/json' });
            if (!data || !Array.isArray(data.streams)) continue;
            for (var j = 0; j < data.streams.length && results.length < MAX_STREAMS; j++) {
                var stream = normalizeStream(data.streams[j], base);
                if (!stream || seen[stream.url]) continue;
                seen[stream.url] = true;
                results.push(stream);
            }
            // A direct result from the preferred ID is enough; do not fan out to mirrors unnecessarily.
            if (results.length) break;
        }
        return results;
    }

    if (typeof module !== 'undefined' && module.exports) module.exports.getStreams = getStreams;
    if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
})();
