// IlCorsaroViola torrent adapter for ARVIO-Local (sideload build with JS torrent support).
// Requires Settings → Playback → P2P torrents and an external TorrServer.
// Hash-only results also carry a magnet fallback for older sideload parsers.
// Reads a public Stremio-compatible endpoint; it does not implement BitTorrent or debrid.
// @arvio-settings [{"key":"baseUrl","label":"Endpoint IlCorsaroViola (origine HTTPS)","type":"text","default":"https://icv.stremio-italia.eu"},{"key":"imdbMap","label":"Mappa TMDB → IMDb (opzionale)","type":"json","default":"{}"}]

(function () {
    'use strict';

    var PROVIDER = 'IlCorsaroViola';
    var DEFAULT_BASE = 'https://icv.stremio-italia.eu';
    var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    var MAX_BODY = 8 * 1024 * 1024;
    var MAX_STREAMS = 20;

    function getSettings() {
        return (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS : {};
    }

    function cleanText(value, maxLength) {
        if (typeof value !== 'string' && typeof value !== 'number') return '';
        var text = String(value).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
        if (!text || text.indexOf('[object') !== -1) return '';
        return text.slice(0, maxLength || 200);
    }

    function safeJson(text) {
        if (typeof text !== 'string' || !text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
    }

    function isPositiveInteger(value) {
        return isFinite(value) && Math.floor(value) === value && value >= 1;
    }

    function nonNegativeInt(value) {
        if (typeof value === 'number') {
            if (isFinite(value) && value >= 0 && value <= 2147483647 && Math.floor(value) === value) return value;
            return null;
        }
        if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null;
        var number = Number(value.trim());
        if (!isFinite(number) || number > 2147483647) return null;
        return number;
    }

    function isSafeHost(host, port) {
        host = String(host || '').toLowerCase();
        if (!host || host === 'localhost' || /(^|\.)local$/i.test(host)) return false;
        if (/^(?:127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host)) return false;
        if (host.indexOf('..') !== -1) return false;
        var labels = host.split('.');
        for (var i = 0; i < labels.length; i++) {
            if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(labels[i])) return false;
        }
        if (port && (+port < 1 || +port > 65535)) return false;
        return true;
    }

    function isSafeHttpsUrl(value) {
        if (typeof value !== 'string' || !value || value.length > 4096 || /[\s\\]/.test(value)) return false;
        var match = /^(https:\/\/)([a-zA-Z0-9.-]+)(?::([0-9]{1,5}))?([\/?#]|$)/i.exec(value);
        if (!match) return false;
        return isSafeHost(match[2], match[3]);
    }

    function normalizeBase(raw) {
        var value = String(raw || '').trim().replace(/\/+$/, '');
        if (!value) value = DEFAULT_BASE;
        // The setting is deliberately an origin, not an arbitrary URL with query/string.
        if (!/^(https:\/\/[a-zA-Z0-9.-]+(?::[0-9]{1,5})?)$/i.test(value)) return '';
        return isSafeHttpsUrl(value) ? value : '';
    }

    function isTorrentFileUrl(value) {
        if (!isSafeHttpsUrl(value)) return false;
        var path = String(value).split('#')[0].split('?')[0].toLowerCase();
        if (!/\.torrent$/.test(path)) return false;
        return !/\/(?:redirect|embed|watch|play|player|iframe|paywall|upgrade|premium|paypal|discord)(?:\/|$)/i.test(path);
    }

    async function request(url, headers) {
        if (!isSafeHttpsUrl(url)) return null;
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

    function isTmdbPageUrl(value) {
        return isSafeHttpsUrl(value) && /^https:\/\/(?:www\.)?themoviedb\.org\/(?:movie|tv)\//i.test(value);
    }

    function resolveTmdbRedirect(value, base) {
        var ref = String(value || '').trim();
        if (!ref || /[\s\\]/.test(ref)) return '';
        if (typeof URL === 'function') {
            try { return new URL(ref, base).href; } catch (e) {}
        }
        if (/^https:\/\//i.test(ref)) return ref;
        var origin = /^(https:\/\/[a-zA-Z0-9.-]+(?::[0-9]{1,5})?)/i.exec(base);
        if (!origin || ref.indexOf('//') === 0 || /^[a-z][a-z0-9+.-]*:/i.test(ref)) return '';
        if (ref.charAt(0) === '/') return origin[1] + ref;
        if (ref.charAt(0) === '?') return base.split('?')[0] + ref;
        var path = base.split('?')[0].split('#')[0];
        return origin[1] + path.slice(0, path.lastIndexOf('/') + 1) + ref;
    }

    async function requestTmdbPage(url, headers) {
        if (!isTmdbPageUrl(url)) return null;
        var current = url;
        // ARVIO's public-only client does not follow redirects. Follow only
        // validated TMDB metadata redirects manually, with a bounded hop count.
        for (var hop = 0; hop < 4; hop++) {
            if (!isTmdbPageUrl(current)) return null;
            try {
                var response = await fetch(current, {
                    method: 'GET',
                    headers: headers || { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8' },
                    redirect: 'follow',
                    arvioPublicOnly: true,
                });
                if (!response) return null;
                var status = Number(response.status) || 0;
                if (status >= 300 && status < 400) {
                    var location = response.headers && typeof response.headers.get === 'function' ?
                        response.headers.get('Location') : '';
                    if (!location) return null;
                    current = resolveTmdbRedirect(location, current);
                    if (!isTmdbPageUrl(current)) return null;
                    continue;
                }
                if (!response.ok && (status < 200 || status >= 300)) return null;
                if (response.url && !isTmdbPageUrl(String(response.url))) return null;
                var body = await response.text();
                if (typeof body !== 'string' || body.length > MAX_BODY) return null;
                return body;
            } catch (e) {
                return null;
            }
        }
        return null;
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

    function validImdb(value) {
        return typeof value === 'string' && /^tt\d{7,10}$/.test(value.trim()) ? value.trim() : '';
    }

    function manualImdb(tmdbId, type, settings) {
        var map = readMap(settings.imdbMap);
        var alternateType = type === 'tv' ? 'series' : type;
        return validImdb(map[type + ':' + tmdbId]) ||
            validImdb(map[alternateType + ':' + tmdbId]) || validImdb(map[tmdbId]);
    }

    function tmdbApiKey() {
        var apiKey = '';
        try {
            if (typeof TMDB_API_KEY !== 'undefined' && TMDB_API_KEY) apiKey = String(TMDB_API_KEY).trim();
        } catch (e) {}
        return apiKey && apiKey !== 'undefined' && apiKey !== 'null' ? apiKey : '';
    }

    async function imdbFromTmdb(tmdbId, type, settings) {
        var mapped = manualImdb(tmdbId, type, settings);
        if (mapped) return mapped;

        var apiKey = tmdbApiKey();
        if (apiKey) {
            var apiUrl = 'https://api.themoviedb.org/3/' + type + '/' + tmdbId +
                '/external_ids?api_key=' + encodeURIComponent(apiKey);
            var data = await requestJson(apiUrl, { 'User-Agent': UA, 'Accept': 'application/json' });
            if (data) {
                var imdb = validImdb(data.imdb_id);
                if (imdb) return imdb;
            }
        }

        // TMDB's public page exposes the IMDb external link when no API key is compiled in.
        var page = await requestTmdbPage('https://www.themoviedb.org/' + type + '/' + tmdbId + '?language=en', {
            'User-Agent': UA,
            'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
        });
        if (page) {
            var match = /imdb\.com\/title\/(tt\d{7,10})(?:[^0-9]|$)/i.exec(page);
            if (match) return match[1];
        }
        return '';
    }

    function normalizeHash(raw) {
        if (typeof raw !== 'string' && typeof raw !== 'number') return '';
        var value = String(raw).trim().replace(/^urn:btih:/i, '').replace(/^btih:/i, '').trim();
        if (/^[0-9a-fA-F]{40}$/.test(value) || /^[A-Za-z2-7]{32}$/.test(value)) return value.toLowerCase();
        return '';
    }

    function hashFromMagnet(value) {
        if (typeof value !== 'string' || !/^magnet:/i.test(value.trim())) return '';
        var match = /(?:^|[?&])xt=urn:btih:([0-9a-z]{32,40})(?:&|$)/i.exec(value.trim());
        return match ? normalizeHash(match[1]) : '';
    }

    function isSafeMagnet(value, hash) {
        return typeof value === 'string' && value.length <= 8192 &&
            !/[\s\\\u0000-\u001f\u007f]/.test(value) && value.indexOf('[object') === -1 &&
            /^magnet:/i.test(value) && hashFromMagnet(value) === hash;
    }

    function normalizeTracker(value) {
        if (typeof value !== 'string') return '';
        var text = value.trim();
        if (!text || text.length > 2048 || /[\s\\]/.test(text) || text.indexOf('[object') !== -1) return '';
        if (/^tracker:/i.test(text)) text = text.substring(8).trim();
        var match = /^(https?|udp):\/\/([a-zA-Z0-9.-]+)(?::([0-9]{1,5}))?([\/?#]|$)/i.exec(text);
        if (!match || !isSafeHost(match[2], match[3])) return '';
        return 'tracker:' + text;
    }

    function addTrackers(target, seen, value) {
        var values = Array.isArray(value) ? value : (value == null ? [] : [value]);
        for (var i = 0; i < values.length; i++) {
            var tracker = normalizeTracker(values[i]);
            if (!tracker) continue;
            var key = tracker.toLowerCase();
            if (seen[key]) continue;
            seen[key] = true;
            target.push(tracker);
            if (target.length >= 32) return;
        }
    }

    function trackersFromMagnet(magnet) {
        var result = [];
        if (!magnet) return result;
        var seen = {};
        var regex = /[?&]tr=([^&]+)/gi;
        var match;
        while ((match = regex.exec(magnet)) !== null) {
            var raw = match[1];
            try { raw = decodeURIComponent(raw); } catch (e) {}
            addTrackers(result, seen, raw);
        }
        return result;
    }

    // Older ARVIO sideload builds required a URL and discarded infoHash-only
    // results. Emit a standards-compliant magnet as a compatibility fallback;
    // current builds still use fileIdx and the structured metadata below.
    function magnetFromHash(hash, sources, displayName, fileIdx) {
        if (!hash) return '';
        var magnet = 'magnet:?xt=urn:btih:' + hash;
        var label = cleanText(displayName, 200) || PROVIDER;
        if (fileIdx !== null && fileIdx !== undefined) label += ' [file ' + fileIdx + ']';
        var encodedName;
        try { encodedName = encodeURIComponent(label); } catch (e) {
            encodedName = encodeURIComponent('file ' + (fileIdx == null ? 'unknown' : fileIdx));
        }
        // dn is display metadata only; fileIdx remains in the structured result.
        // Including it also keeps different files of one torrent distinct to old runtimes.
        magnet += '&dn=' + encodedName;
        for (var i = 0; i < sources.length; i++) {
            var tracker = sources[i].replace(/^tracker:/i, '');
            var encoded;
            try { encoded = encodeURIComponent(tracker); } catch (e) { continue; }
            var candidate = magnet + '&tr=' + encoded;
            // Keep the generated URI within the same safety bound as input magnets.
            if (candidate.length <= 8192) magnet = candidate;
        }
        return magnet;
    }

    function qualityFromText(value) {
        var text = String(value || '').toLowerCase();
        if (/\b4k\b|2160\s*p/.test(text)) return '2160p';
        var match = /(1080|720|480|360)\s*p/.exec(text);
        return match ? match[1] + 'p' : '';
    }

    function explicitLanguage(item, hints) {
        var value = item.language;
        if (!value && hints) value = hints.language;
        if (Array.isArray(value)) value = value.join(', ');
        return cleanText(value, 200);
    }

    function formatSize(value) {
        if (value == null || value === '') return '';
        var numeric = typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()));
        if (!numeric) return cleanText(value, 80);
        var bytes = Number(value);
        if (!isFinite(bytes) || bytes < 0) return '';
        if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + ' GB';
        if (bytes >= 1048576) return (bytes / 1048576).toFixed(2) + ' MB';
        if (bytes >= 1024) return (bytes / 1024).toFixed(2) + ' KB';
        return Math.round(bytes) + ' B';
    }

    function blockedTitle(value) {
        return /paypal|discord|upgrade|paywall|join our/i.test(value);
    }

    function normalizeStream(item) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
        var hints = item.behaviorHints && typeof item.behaviorHints === 'object' ? item.behaviorHints : {};
        var meta = item._meta && typeof item._meta === 'object' ? item._meta : {};
        var rawUrl = typeof item.url === 'string' ? item.url.trim() : '';
        if (!rawUrl && item.url && typeof item.url === 'object' && typeof item.url.url === 'string') {
            rawUrl = item.url.url.trim();
        }
        var rawMagnet = typeof item.magnet === 'string' ? item.magnet.trim() : '';
        if (!rawMagnet && typeof item.magnetUrl === 'string') rawMagnet = item.magnetUrl.trim();
        var magnet = rawMagnet || (/^magnet:/i.test(rawUrl) ? rawUrl : '');

        var hash = '';
        var hashCandidates = [item.infoHash, item.infohash, item.hash, meta.infoHash];
        for (var i = 0; i < hashCandidates.length; i++) {
            var candidate = hashCandidates[i];
            hash = normalizeHash(candidate);
            if (!hash && typeof candidate === 'string' && /^magnet:/i.test(candidate)) hash = hashFromMagnet(candidate);
            if (hash) break;
        }

        var torrentUrl = '';
        if (!magnet && isTorrentFileUrl(rawUrl)) torrentUrl = rawUrl;
        var bareHash = !magnet && !torrentUrl ? normalizeHash(rawUrl) : '';
        if (bareHash) {
            // Do not silently prefer a conflicting declared hash over the URL hash.
            if (hash && hash.length === bareHash.length && hash !== bareHash) return null;
            hash = hash || bareHash;
        }

        if (magnet) {
            var magnetHash = hashFromMagnet(magnet);
            // Never combine a magnet with a conflicting or malformed hash.
            if (!magnetHash || (hash && magnetHash !== hash) || !isSafeMagnet(magnet, magnetHash)) return null;
            hash = magnetHash;
        }
        if (!hash && !torrentUrl) return null;

        var filename = cleanText(item.filename || hints.filename, 500);
        var title = cleanText(item.title || item.name || filename || PROVIDER, 500) || PROVIDER;
        if (blockedTitle(title)) return null;

        var sources = [];
        var trackerSeen = {};
        addTrackers(sources, trackerSeen, item.sources);
        addTrackers(sources, trackerSeen, item.trackers);
        var magnetTrackers = trackersFromMagnet(magnet);
        for (var j = 0; j < magnetTrackers.length; j++) addTrackers(sources, trackerSeen, magnetTrackers[j]);

        var quality = cleanText(item.quality || meta.quality, 40);
        if (!quality || /^unknown$/i.test(quality)) {
            quality = qualityFromText([item.name, item.title, filename].join(' ')) || 'Unknown';
        }
        var sizeValue = item.size;
        if (sizeValue == null || sizeValue === '') sizeValue = item.folderSize;
        var seedersValue = item.seeders;
        if (seedersValue == null) seedersValue = meta.seeders;
        var peersValue = item.peers;
        if (peersValue == null) peersValue = item.leechers;
        if (peersValue == null) peersValue = meta.peers;
        var fileIdxValue = item.fileIdx;
        if (fileIdxValue == null) fileIdxValue = item.fileIndex;

        var stream = {
            name: PROVIDER,
            provider: PROVIDER,
            title: title,
            quality: quality,
        };
        var fileIdx = nonNegativeInt(fileIdxValue);
        if (magnet) stream.url = magnet;
        else if (torrentUrl) stream.url = torrentUrl;
        else if (hash) stream.url = magnetFromHash(hash, sources, filename || title, fileIdx);
        if (hash) stream.infoHash = hash;
        if (fileIdx !== null) stream.fileIdx = fileIdx;
        if (sources.length) stream.sources = sources;
        if (filename) stream.filename = filename;
        var language = explicitLanguage(item, hints);
        if (language) stream.language = language;
        var size = formatSize(sizeValue);
        if (size) stream.size = size;
        var seeders = nonNegativeInt(seedersValue);
        if (seeders !== null) stream.seeders = seeders;
        var peers = nonNegativeInt(peersValue);
        if (peers !== null) stream.peers = peers;
        var description = cleanText(item.description || filename || title, 1000);
        if (description) stream.description = description;
        return stream;
    }

    async function getStreams(tmdbId, mediaType, season, episode) {
        var settings = getSettings();
        var base = normalizeBase(settings.baseUrl);
        var rawId = String(tmdbId == null ? '' : tmdbId).trim();
        var type = String(mediaType || '').toLowerCase();
        var isTv = type === 'tv' || type === 'series' || type === 'show' || type === 'tvshow';
        var isMovie = type === 'movie';
        var directImdb = validImdb(rawId);
        var numericId = /^\d+$/.test(rawId);
        if (!base || (!directImdb && !numericId) || (!isTv && !isMovie)) return [];

        var seasonNumber = season == null ? 1 : Number(season);
        var episodeNumber = episode == null ? 1 : Number(episode);
        if (isTv && (!isPositiveInteger(seasonNumber) || !isPositiveInteger(episodeNumber))) return [];
        if (isTv) {
            seasonNumber = parseInt(seasonNumber, 10);
            episodeNumber = parseInt(episodeNumber, 10);
        }
        var tmdbType = isTv ? 'tv' : 'movie';
        var ids = [];
        var mappingAttempted = !!directImdb;
        if (directImdb) {
            ids.push(directImdb);
        } else if (numericId) {
            // Explicit mappings and API credentials keep their existing priority.
            if (manualImdb(rawId, tmdbType, settings) || tmdbApiKey()) {
                mappingAttempted = true;
                var configuredImdb = await imdbFromTmdb(rawId, tmdbType, settings);
                if (configuredImdb) ids.push(configuredImdb);
            }
            // The Viola backend accepts bare TMDB IDs for movies and episodes.
            ids.push(rawId);
            if (mappingAttempted) ids.push('tmdb_' + rawId);
        }

        var results = [];
        var seen = {};
        for (var i = 0; i < ids.length && results.length < MAX_STREAMS; i++) {
            var stremioId = ids[i] + (isTv ? ':' + seasonNumber + ':' + episodeNumber : '');
            if (!/^(?:tt\d{7,10}|tmdb_\d+|\d+)(?::\d{1,4}){0,2}$/.test(stremioId)) continue;
            var endpoint = base + '/stream/' + (isTv ? 'series' : 'movie') + '/' + stremioId + '.json';
            var data = await requestJson(endpoint, { 'User-Agent': UA, 'Accept': 'application/json' });
            var items = data ? (Array.isArray(data) ? data : data.streams) : null;
            if (Array.isArray(items)) {
                for (var j = 0; j < items.length && results.length < MAX_STREAMS; j++) {
                    var stream = normalizeStream(items[j]);
                    if (!stream) continue;
                    // A generated magnet can contain different trackers for the same
                    // torrent/file. Identity is the torrent and file, not that URL.
                    var key = '$' + (stream.infoHash || stream.url || '') + '|' +
                        (stream.fileIdx == null ? '' : stream.fileIdx);
                    if (seen[key]) continue;
                    seen[key] = true;
                    results.push(stream);
                }
            }
            // Stop at the first useful response; otherwise try mapping lazily.
            if (results.length) break;
            if (numericId && !directImdb && !mappingAttempted) {
                mappingAttempted = true;
                var fallbackImdb = await imdbFromTmdb(rawId, tmdbType, settings);
                if (fallbackImdb && ids.indexOf(fallbackImdb) === -1) ids.push(fallbackImdb);
                var tmdbFallback = 'tmdb_' + rawId;
                if (ids.indexOf(tmdbFallback) === -1) ids.push(tmdbFallback);
            }
        }
        return results;
    }

    if (typeof module !== 'undefined' && module.exports) module.exports.getStreams = getStreams;
    if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
})();
