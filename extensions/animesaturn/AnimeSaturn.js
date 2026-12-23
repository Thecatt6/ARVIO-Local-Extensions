// AnimeSaturn HTTP adapter for ARVIO-Local (sideload build, plain getStreams contract).
// Uses the public search/watch APIs and the public SaturnCDN embed protocol.
// Only direct HTTPS media URLs are returned; no login, DRM, CAPTCHA or proxy bypass.
// @arvio-settings [{"key":"baseUrl","label":"Dominio AnimeSaturn","type":"text","default":"https://www.animesaturn.net"},{"key":"language","label":"Lingua","type":"choice","options":["it","sub"],"default":"it"},{"key":"title","label":"Titolo override (opzionale)","type":"text","default":""},{"key":"verify","label":"Verifica le playlist HLS","type":"boolean","default":true}]

(function () {
    'use strict';

    var DEFAULT_BASE = 'https://www.animesaturn.net';
    var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    var MAX_BODY = 4 * 1024 * 1024;
    var MAX_SERVERS = 2;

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
        return m ? m[1].replace(/\/$/, '') : '';
    }

    function safeJson(text) {
        if (typeof text !== 'string' || !text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
    }

    function decodeEntities(value) {
        return String(value || '')
            .replace(/&quot;/g, '"')
            .replace(/&#0?39;/g, "'")
            .replace(/&#x27;/g, "'")
            .replace(/&apos;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&amp;/g, '&');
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
        var hashAt = combined.indexOf('#');
        var suffix = '';
        if (hashAt !== -1) { suffix = combined.slice(hashAt); combined = combined.slice(0, hashAt); }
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
        if (/\/(?:embed|watch|play|player|iframe|redirect)(?:\/|$)/i.test(path)) return false;
        return /\.(?:m3u8|mp4|m4v|mov|webm|mpd)$/i.test(path);
    }

    function withHlsFragment(value) {
        var text = String(value || '');
        var lower = text.toLowerCase();
        if (lower.indexOf('.m3u8') !== -1 || lower.indexOf('/hls') !== -1 || lower.indexOf('format=hls') !== -1) return text;
        return text.split('#')[0] + '#.m3u8';
    }

    function audioLanguageTag(value) {
        var s = String(value || '').toLowerCase().trim();
        if (!s || s === 'und' || s === 'unknown') return '';
        if (/^(it|ita)\b/.test(s) || s.indexOf('italian') !== -1 || s.indexOf('italiano') !== -1) return 'ITA';
        if (/^(en|eng)\b/.test(s) || s.indexOf('english') !== -1) return 'ENG';
        if (/^(ja|jp|jpn|jap)\b/.test(s) || s.indexOf('japanese') !== -1) return 'JPN';
        var match = /^[a-z]{2,3}\b/.exec(s);
        return match ? match[0].toUpperCase() : '';
    }

    function playlistAudioLanguageTags(text) {
        var tags = [];
        var seen = {};
        var lines = String(text || '').split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i].replace(/^\s+|\s+$/g, '');
            if (line.indexOf('#EXT-X-MEDIA:') !== 0) continue;
            var attrs = {};
            var re = /([A-Z0-9-]+)\s*=\s*(?:"([^"]*)"|([^,]*))/gi;
            var match;
            while ((match = re.exec(line.slice(13))) !== null) {
                attrs[match[1].toUpperCase()] = match[2] !== undefined ? match[2] : match[3];
            }
            if (String(attrs.TYPE || '').toUpperCase() !== 'AUDIO') continue;
            var tag = audioLanguageTag(attrs.LANGUAGE);
            if (!tag) tag = audioLanguageTag(attrs.NAME);
            if (tag && !seen[tag]) { seen[tag] = true; tags.push(tag); }
        }
        return tags;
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

    function isTmdbPageUrl(value) {
        return isSafeUrl(value) && /^https:\/\/(?:www\.)?themoviedb\.org\/(?:movie|tv)\//i.test(value);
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
                    current = resolveUrl(location, current);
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

    function addTitle(list, value) {
        var title = String(value || '').replace(/\s+/g, ' ').trim();
        if (title && list.indexOf(title) === -1) list.push(title);
    }

    function movieSearchVariants(title) {
        var text = String(title || '').replace(/\s+/g, ' ').trim();
        var variants = [];
        function add(value) {
            value = String(value || '').replace(/\s+/g, ' ').trim();
            if (value && variants.indexOf(value) === -1) variants.push(value);
        }
        if (!text) return variants;
        add(text);
        var base = text.split(/\s*:\s*|\s+[-–—]\s+/)[0].trim();
        if (!base) return variants;
        var normalized = base.replace(/\bthe\s+movie\b/ig, 'Movie').replace(/\bil\s+film\b/ig, 'film');
        if (!/\b(?:movie|film)\b/i.test(normalized)) {
            add(normalized + ' Movie');
            add(base);
        } else {
            var broad = normalized.replace(/\s+(movie|film)\s*0*\d{1,3}\s*$/i, ' $1');
            add(broad);
            if (broad !== normalized) add(normalized);
            add(normalized.replace(/\bfilm\b/ig, 'Movie'));
            if (normalized !== base) add(base);
        }
        return variants;
    }

    function movieFallbackMeta(meta) {
        var fallback = { titles: [], year: meta.year, seasons: meta.seasons };
        var originals = meta.titles.slice(0, 4);
        for (var i = 0; i < originals.length && fallback.titles.length < 8; i++) {
            var variants = movieSearchVariants(originals[i]);
            for (var j = 0; j < variants.length && fallback.titles.length < 8; j++) {
                if (originals.indexOf(variants[j]) === -1) addTitle(fallback.titles, variants[j]);
            }
        }
        return fallback;
    }

    function addTmdbPageTitle(meta, page) {
        if (!page) return;
        var match = /<title>([\s\S]*?)<\/title>/i.exec(page);
        if (!match) return;
        var raw = decodeEntities(match[1]).replace(/—.*The Movie Database.*$/i, '').trim();
        var suffix = /\s*\((?:(?:TV\s+)?(?:Series|Mini Series|Movie)\s+)?(\d{4})\)\s*$/i.exec(raw);
        if (suffix) {
            meta.year = parseInt(suffix[1], 10);
            raw = raw.slice(0, suffix.index).trim();
        }
        addTitle(meta.titles, raw);
    }

    async function getMetadata(tmdbId, type, settings) {
        var meta = { titles: [], year: null, seasons: [] };
        var override = String(settings.title || '').trim();
        var hasOverride = !!override;
        if (hasOverride) {
            var yearMatch = /\s*\((?:(?:TV\s+)?(?:Series|Mini Series|Movie)\s+)?(\d{4})\)\s*$/i.exec(override);
            if (yearMatch) {
                meta.year = parseInt(yearMatch[1], 10);
                override = override.slice(0, yearMatch.index).trim();
            }
            addTitle(meta.titles, override);
        }

        var apiKey = '';
        try {
            if (typeof TMDB_API_KEY !== 'undefined' && TMDB_API_KEY) apiKey = String(TMDB_API_KEY).trim();
        } catch (e) {}
        if (apiKey && apiKey !== 'undefined' && apiKey !== 'null') {
            var apiUrl = 'https://api.themoviedb.org/3/' + type + '/' + tmdbId +
                '?api_key=' + encodeURIComponent(apiKey) + '&language=it-IT';
            var data = await requestJson(apiUrl, { 'User-Agent': UA, 'Accept': 'application/json' });
            if (data) {
                addTitle(meta.titles, data.title || data.name);
                addTitle(meta.titles, data.original_title || data.original_name);
                var date = data.release_date || data.first_air_date || '';
                var year = parseInt(String(date).slice(0, 4), 10);
                if (year > 1900 && !meta.year) meta.year = year;
                if (Array.isArray(data.seasons)) meta.seasons = data.seasons;
            }
        }
        if (!meta.titles.length && !hasOverride) {
            var page = await requestTmdbPage('https://www.themoviedb.org/' + type + '/' + tmdbId + '?language=en', {
                'User-Agent': UA,
                'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
            });
            addTmdbPageTitle(meta, page);
            if (type === 'movie') {
                var italianPage = await requestTmdbPage('https://www.themoviedb.org/' + type + '/' + tmdbId + '?language=it', {
                    'User-Agent': UA,
                    'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
                });
                addTmdbPageTitle(meta, italianPage);
            }
        }
        return meta;
    }

    function normalizeTitle(value) {
        var text = decodeEntities(value).toLowerCase();
        text = text.replace(/\s*\(\s*(?:ita|sub[- ]?ita|dub)\s*\)\s*$/g, '');
        if (typeof text.normalize === 'function') {
            try { text = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); } catch (e) {}
        }
        return text.replace(/[^a-z0-9]+/g, ' ').replace(/^\s+|\s+$/g, '');
    }

    function titleTextScore(item, queryTitle) {
        var query = normalizeTitle(queryTitle || '');
        var names = [item.title, item.name, item.title_it, item.title_ja];
        var score = 0;
        for (var n = 0; n < names.length; n++) {
            var candidate = normalizeTitle(names[n] || '');
            if (!query || !candidate) continue;
            var current = 0;
            if (query === candidate) current = 100;
            else if (candidate.indexOf(query) !== -1 || query.indexOf(candidate) !== -1) current = 65;
            else {
                var qWords = query.split(' ');
                var cWords = candidate.split(' ');
                var common = 0;
                for (var i = 0; i < qWords.length; i++) {
                    if (cWords.indexOf(qWords[i]) !== -1) common++;
                }
                if (common >= 2 && common >= qWords.length - 1) current = 50;
            }
            if (current > score) score = current;
        }
        return score;
    }

    function movieFuzzyScore(item, queryTitle) {
        var query = normalizeTitle(queryTitle || '');
        if (!query) return 0;
        var qWords = query.split(' ');
        var names = [item.title, item.name, item.title_it, item.title_ja];
        var best = 0;
        for (var n = 0; n < names.length; n++) {
            var candidate = normalizeTitle(names[n] || '');
            if (!candidate) continue;
            var cWords = candidate.split(' ');
            var common = 0;
            for (var i = 0; i < qWords.length; i++) {
                if (cWords.indexOf(qWords[i]) !== -1) common++;
            }
            var coverage = common / qWords.length;
            if (common >= 2 && coverage >= 0.6) best = Math.max(best, Math.round(80 * coverage));
        }
        return best;
    }

    function movieNumber(value) {
        var match = /\b(?:movie|film)\s*(?:number\s*)?0*(\d{1,3})\b/i.exec(String(value || ''));
        return match ? parseInt(match[1], 10) : null;
    }

    function movieNumberConflict(item, meta) {
        var titles = Array.isArray(meta.titles) ? meta.titles : [];
        var expected = null;
        for (var i = 0; i < titles.length; i++) {
            expected = movieNumber(titles[i]);
            if (expected !== null) break;
        }
        if (expected === null) return false;
        var names = [item.title, item.name, item.title_it, item.title_ja];
        for (var n = 0; n < names.length; n++) {
            var actual = movieNumber(names[n]);
            if (actual !== null && actual !== expected) return true;
        }
        return false;
    }

    function titleScore(item, meta, type, queryTitle, movieFallback) {
        var query = queryTitle || meta.titles[0] || '';
        // A fallback alias discovers catalog entries; it must not make an
        // unrelated sequel eligible without evidence from the TMDB title.
        var score = movieFallback ? 0 : titleTextScore(item, query);
        if (type === 'movie' && movieFallback) {
            var titles = Array.isArray(meta.titles) ? meta.titles : [];
            for (var t = 0; t < titles.length; t++) {
                score = Math.max(score, titleTextScore(item, titles[t]), movieFuzzyScore(item, titles[t]));
            }
            if (movieNumberConflict(item, meta)) score -= 80;
        }
        var itemYear = parseInt(String(item.year || '').slice(0, 4), 10);
        if (meta.year && itemYear > 0) {
            var yearDiff = Math.abs(Number(meta.year) - itemYear);
            if (yearDiff === 0) score += 15;
            else if (yearDiff === 1) score -= 10;
            else score -= 120;
        }
        var itemType = String(item.type || '').toLowerCase();
        var compatibleType = type === 'movie' ? itemType.indexOf('movie') !== -1 : (itemType.indexOf('tv') !== -1 || itemType.indexOf('series') !== -1 || itemType.indexOf('show') !== -1);
        if (itemType && !compatibleType) score -= 120;
        else if (compatibleType) score += 10;
        return score;
    }

    function isDub(item) {
        if (item.ita === true || item.ita === 1 || item.ita === '1') return true;
        return /\(\s*ita\s*\)|TVDUB|MovieDUB/i.test(String(item.title || item.name || ''));
    }

    function slugFromUrl(value) {
        var match = /\/anime\/([^\/?#]+)/i.exec(String(value || ''));
        return match ? match[1] : '';
    }

    function absoluteEpisode(meta, season, episode) {
        var targetSeason = parseInt(season, 10) || 1;
        var targetEpisode = parseInt(episode, 10) || 1;
        var seasons = Array.isArray(meta.seasons) ? meta.seasons.slice() : [];
        if (!seasons.length) return targetEpisode;
        seasons.sort(function (a, b) { return Number(a.season_number) - Number(b.season_number); });
        var offset = 0;
        for (var i = 0; i < seasons.length; i++) {
            var number = Number(seasons[i].season_number);
            if (number < 1) continue;
            if (number < targetSeason) offset += Number(seasons[i].episode_count) || 0;
            else if (number === targetSeason) return offset + targetEpisode;
        }
        return targetEpisode;
    }

    async function findCandidate(base, meta, type, language) {
        var best = null;
        var bestScore = -1;
        var wantedDub = language !== 'sub';
        var jsonHadItems = false;
        var titles = meta.titles.slice(0, 4);
        var fallbackTitles = type === 'movie' ? movieFallbackMeta(meta).titles : [];
        for (var t = 0; t < titles.length; t++) {
            var query = titles[t];
            if (!query) continue;
            var data = await requestJson(base + '/api/search?q=' + encodeURIComponent(query), {
                'User-Agent': UA,
                'Accept': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
            });
            var items = Array.isArray(data) ? data : (data && Array.isArray(data.results) ? data.results : (data && Array.isArray(data.data) ? data.data : []));
            if (items.length) jsonHadItems = true;
            for (var i = 0; i < items.length; i++) {
                var item = items[i];
                if (!item || !item.url || !(item.title || item.name || item.title_it || item.title_ja)) continue;
                var hasLanguage = typeof item.ita !== 'undefined';
                var dub = isDub(item);
                if (hasLanguage && dub !== wantedDub) continue;
                var score = titleScore(item, meta, type, query) + (dub === wantedDub ? 5 : 0);
                if (score > bestScore) { bestScore = score; best = item; }
            }
            if (bestScore >= 130) break;
        }
        if (type === 'movie' && bestScore < 55) {
            for (var f = 0; f < fallbackTitles.length && bestScore < 55; f++) {
                var fallbackQuery = fallbackTitles[f];
                var fallbackData = await requestJson(base + '/api/search?q=' + encodeURIComponent(fallbackQuery), {
                    'User-Agent': UA,
                    'Accept': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                });
                var fallbackItems = Array.isArray(fallbackData) ? fallbackData : (fallbackData && Array.isArray(fallbackData.results) ? fallbackData.results : (fallbackData && Array.isArray(fallbackData.data) ? fallbackData.data : []));
                if (fallbackItems.length) jsonHadItems = true;
                for (var r = 0; r < fallbackItems.length; r++) {
                    var fallbackItem = fallbackItems[r];
                    if (!fallbackItem || !fallbackItem.url || !(fallbackItem.title || fallbackItem.name || fallbackItem.title_it || fallbackItem.title_ja)) continue;
                    var fallbackHasLanguage = typeof fallbackItem.ita !== 'undefined';
                    var fallbackDub = isDub(fallbackItem);
                    if (fallbackHasLanguage && fallbackDub !== wantedDub) continue;
                    var fallbackScore = titleScore(fallbackItem, meta, type, fallbackQuery, true) + (fallbackDub === wantedDub ? 5 : 0);
                    if (fallbackScore > bestScore) { bestScore = fallbackScore; best = fallbackItem; }
                }
            }
        }
        if (bestScore >= 55) return best;
        if (type !== 'movie' && jsonHadItems) return null;

        // HTML fallback for mirrors that do not expose the JSON search endpoint.
        var htmlTitles = titles.concat(fallbackTitles);
        for (var h = 0; h < htmlTitles.length; h++) {
            var htmlQuery = htmlTitles[h];
            var page = await request(base + '/filter?key=' + encodeURIComponent(htmlQuery), {
                'User-Agent': UA,
                'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
            });
            if (!page) continue;
            var seen = {};
            var re = /<a\b[^>]*href=["'](\/anime\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
            var match;
            while ((match = re.exec(page)) !== null) {
                if (seen[match[1]]) continue;
                seen[match[1]] = true;
                var body = match[2];
                var heading = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(body);
                var title = decodeEntities((heading ? heading[1] : body).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
                if (!title) continue;
                var fallbackType = type === 'movie' && /movie|film/i.test(body) ? 'Movie' : 'TV';
                var fallback = { title: title, url: match[1], ita: /\(\s*ita\s*\)/i.test(title), type: fallbackType, year: '' };
                var dubFallback = isDub(fallback);
                if (dubFallback !== wantedDub) continue;
                var fallbackScore = titleScore(fallback, meta, type, htmlQuery, type === 'movie') + 5;
                if (fallbackScore > bestScore) { bestScore = fallbackScore; best = fallback; }
            }
        }
        return bestScore >= 55 ? best : null;
    }

    function isSaturnEmbed(value) {
        if (!isSafeUrl(value)) return false;
        var m = /^https:\/\/([a-z0-9.-]+)/i.exec(value);
        if (!m || !/(^|\.)saturncdn\.net$/i.test(m[1])) return false;
        return /\/embed\/\d+(?:[/?#]|$)/i.test(value);
    }

    function parseEmbedParams(html, embedUrl) {
        var block = /window\.__E\s*=\s*\{([\s\S]*?)\}/.exec(String(html || ''));
        if (block) {
            var i = /\bi\s*:\s*(\d+)/.exec(block[1]);
            var k = /\bk\s*:\s*["']([^"']+)["']/.exec(block[1]);
            var e = /\be\s*:\s*(\d+)/.exec(block[1]);
            if (i && k && e) return { i: i[1], k: k[1], e: e[1] };
        }
        var id = /\/embed\/(\d+)(?:[/?#]|$)/i.exec(embedUrl);
        var token = /[?&]token=([^&]+)/i.exec(embedUrl);
        var expires = /[?&]expires=([^&]+)/i.exec(embedUrl);
        if (!id || !token || !expires) return null;
        try { return { i: id[1], k: decodeURIComponent(token[1]), e: decodeURIComponent(expires[1]) }; }
        catch (e) { return null; }
    }

    function base64Decode(input) {
        var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
        var clean = String(input || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/=]/g, '');
        clean = clean.replace(/=+$/, '');
        while (clean.length % 4) clean += '=';
        var out = [];
        for (var i = 0; i < clean.length; i += 4) {
            var c0 = alphabet.indexOf(clean.charAt(i));
            var c1 = alphabet.indexOf(clean.charAt(i + 1));
            var c2 = clean.charAt(i + 2) === '=' ? 0 : alphabet.indexOf(clean.charAt(i + 2));
            var c3 = clean.charAt(i + 3) === '=' ? 0 : alphabet.indexOf(clean.charAt(i + 3));
            if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return [];
            var n = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
            out.push((n >> 16) & 255);
            if (clean.charAt(i + 2) !== '=') out.push((n >> 8) & 255);
            if (clean.charAt(i + 3) !== '=') out.push(n & 255);
        }
        return out;
    }

    function xorDecrypt(payload, key) {
        if (!payload || !key) return '';
        var bytes = base64Decode(payload);
        if (!bytes.length) return '';
        var keyText = key;
        try { keyText = unescape(encodeURIComponent(key)); } catch (e) {}
        if (!keyText.length) return '';
        var out = '';
        for (var i = 0; i < bytes.length; i++) {
            out += String.fromCharCode(bytes[i] ^ keyText.charCodeAt(i % keyText.length));
        }
        return out;
    }

    async function probeHls(url, embedUrl, base) {
        var refs = [embedUrl, originOf(embedUrl) + '/', base + '/'];
        var seen = {};
        for (var i = 0; i < refs.length; i++) {
            if (seen[refs[i]]) continue;
            seen[refs[i]] = true;
            var headers = { 'User-Agent': UA, 'Accept': 'application/vnd.apple.mpegurl,application/x-mpegURL,text/plain,*/*;q=0.8', 'Referer': refs[i] };
            var body = await request(url, headers);
            if (body && body.replace(/^\uFEFF/, '').replace(/^\s+/, '').slice(0, 7) === '#EXTM3U') {
                return { body: body, headers: headers };
            }
        }
        return null;
    }

    async function resolveSaturnEmbed(base, embedUrl, verify) {
        if (!isSaturnEmbed(embedUrl)) return null;
        var html = await request(embedUrl, {
            'User-Agent': UA,
            'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
            'Referer': base + '/',
        });
        if (!html) return null;
        var params = parseEmbedParams(html, embedUrl);
        if (!params) return null;
        var playlistUrl = originOf(embedUrl) + '/embed/' + encodeURIComponent(params.i) +
            '/playlist?token=' + encodeURIComponent(params.k) + '&expires=' + encodeURIComponent(params.e);
        var data = await requestJson(playlistUrl, {
            'User-Agent': UA,
            'Accept': 'application/json, text/javascript, */*; q=0.01',
            'X-Requested-With': 'XMLHttpRequest',
            'Referer': embedUrl,
        });
        if (!data || typeof data.d !== 'string') return null;
        var decrypted = xorDecrypt(data.d, params.k);
        if (!decrypted) return null;
        var media = resolveUrl(decrypted, playlistUrl);
        if (!isSafeUrl(media)) return null;

        var playbackHeaders = { 'User-Agent': UA, 'Referer': embedUrl };
        var audioLanguage = '';
        var isHls = false;
        var mediaPath = pathOf(media);
        if (!isDirectMedia(media)) {
            var hlsProbe = await probeHls(media, embedUrl, base);
            if (!hlsProbe) return null;
            media = withHlsFragment(media);
            mediaPath = pathOf(media);
            playbackHeaders = hlsProbe.headers;
            audioLanguage = playlistAudioLanguageTags(hlsProbe.body).join(', ');
            isHls = true;
        } else if (/\.m3u8$/i.test(mediaPath) && verify) {
            var hls = await probeHls(media, embedUrl, base);
            if (!hls) return null;
            playbackHeaders = hls.headers;
            audioLanguage = playlistAudioLanguageTags(hls.body).join(', ');
            isHls = true;
        } else {
            isHls = /\.m3u8$/i.test(mediaPath) || /\.mpd$/i.test(mediaPath);
        }
        return {
            url: media,
            headers: playbackHeaders,
            language: audioLanguage,
            type: isHls ? (/\.mpd$/i.test(mediaPath) ? 'dash' : 'hls') : '',
        };
    }

    function qualityFromUrl(value) {
        var text = String(value || '').toLowerCase();
        if (/4k|2160/.test(text)) return '2160p';
        var match = /(1080|720|480|360)/.exec(text);
        return match ? match[1] + 'p' : 'Auto';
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
        var tmdbType = isTv ? 'tv' : 'movie';
        var language = settings.language === 'sub' ? 'sub' : 'it';
        var deadline = Date.now() + 45000;

        var meta = await getMetadata(id, tmdbType, settings);
        if (!meta.titles.length || Date.now() > deadline - 5000) return [];
        var candidate = await findCandidate(base, meta, tmdbType, language);
        if (!candidate) return [];
        var slug = slugFromUrl(candidate.url);
        if (!slug) return [];
        var absolute = isMovie ? 1 : absoluteEpisode(meta, seasonNumber, episodeNumber);
        var watchUrl = base + '/api/watch/' + encodeURIComponent(slug) + '/ep-' + absolute;
        var watch = await requestJson(watchUrl, {
            'User-Agent': UA,
            'Accept': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
        });
        if (!watch || watch.ok !== true) return [];

        var servers = Array.isArray(watch.servers) ? watch.servers.slice() : [];
        if (!servers.length && watch.videoUrl) servers.push({ name: 'Server principale', slug: 'serverstock', link: watch.videoUrl });
        servers.sort(function (a, b) {
            var aPrimary = a && (a.slug === 'serverstock' || a.auto === true) ? 0 : 1;
            var bPrimary = b && (b.slug === 'serverstock' || b.auto === true) ? 0 : 1;
            return aPrimary - bPrimary;
        });

        var results = [];
        var seen = {};
        var languageLabel = language === 'it' ? 'ITA' : 'Sub ITA';
        for (var i = 0; i < servers.length && i < MAX_SERVERS && results.length < MAX_SERVERS; i++) {
            if (Date.now() > deadline - 4000) break;
            var server = servers[i] || {};
            var link = typeof server.link === 'string' ? server.link : '';
            try {
                var resolved = await resolveSaturnEmbed(base, link, settings.verify !== false);
                if (!resolved || seen[resolved.url]) continue;
                seen[resolved.url] = true;
                var serverName = String(server.name || 'Server principale').replace(/[\r\n\t]+/g, ' ').slice(0, 80);
                var item = {
                    name: 'AnimeSaturn',
                    provider: 'AnimeSaturn',
                    title: 'AnimeSaturn · ' + languageLabel + ' · ' + serverName,
                    url: resolved.url,
                    quality: qualityFromUrl(resolved.url),
                    headers: resolved.headers,
                };
                if (resolved.type) item.type = resolved.type;
                // A dubbed catalog entry is explicitly Italian. For subtitled entries, only
                // report an audio language when the verified HLS playlist actually names one.
                var audioLanguage = resolved.language || (language === 'it' ? 'ITA' : '');
                if (audioLanguage) item.language = audioLanguage;
                results.push(item);
            } catch (e) { /* Try the next public server. */ }
        }
        return results;
    }

    if (typeof module !== 'undefined' && module.exports) module.exports.getStreams = getStreams;
    if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
})();
