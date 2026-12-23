// AnimeUnity HTTP adapter for ARVIO-Local (sideload build, plain getStreams contract).
// Uses the public JSON API and the public VixCloud embed protocol.
// Returns direct HLS URLs only; no login, DRM, CAPTCHA or challenge bypass.
// @arvio-settings [{"key":"baseUrl","label":"Dominio AnimeUnity","type":"text","default":"https://animeunity.cv"},{"key":"language","label":"Lingua","type":"choice","options":["it","sub"],"default":"it"},{"key":"title","label":"Titolo override (opzionale)","type":"text","default":""},{"key":"verify","label":"Verifica la playlist HLS","type":"boolean","default":true}]

(function () {
    'use strict';

    var DEFAULT_BASE = 'https://animeunity.cv';
    var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    var MAX_BODY = 4 * 1024 * 1024;
    var MAX_EPISODE_PAGES = 20;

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
                for (var i = 0; i < qWords.length; i++) if (cWords.indexOf(qWords[i]) !== -1) common++;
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

    function titleScore(item, meta, isMovie, queryTitle, movieFallback) {
        var query = queryTitle || meta.titles[0] || '';
        // A fallback alias discovers catalog entries; it must not make an
        // unrelated sequel eligible without evidence from the TMDB title.
        var score = movieFallback ? 0 : titleTextScore(item, query);
        if (isMovie && movieFallback) {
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
        var compatibleType = isMovie ? itemType === 'movie' : (itemType === 'tv' || itemType === 'series' || itemType === 'show' || itemType === 'tvshow');
        if (itemType && !compatibleType) score -= 120;
        else if (compatibleType) score += 10;
        return score;
    }

    function hasLanguage(item, language) {
        var variants = Array.isArray(item.variants) ? item.variants : [];
        if (!variants.length) return true;
        for (var i = 0; i < variants.length; i++) {
            var lang = String(variants[i] && variants[i].language || '').toLowerCase();
            if (language === 'it' && (lang === 'ita' || lang === 'it' || lang === 'dub')) return true;
            if (language === 'sub' && lang && lang !== 'ita' && lang !== 'it' && lang !== 'dub') return true;
        }
        return false;
    }

    async function findCandidate(base, meta, isMovie, language) {
        var best = null;
        var bestScore = -1;
        var titles = meta.titles.slice(0, 4);
        for (var t = 0; t < titles.length; t++) {
            var query = titles[t];
            if (!query) continue;
            var search = await requestJson(base + '/api/search?q=' + encodeURIComponent(query), {
                'User-Agent': UA,
                'Accept': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
            });
            var records = Array.isArray(search) ? search : (search && Array.isArray(search.data) ? search.data : []);
            for (var i = 0; i < records.length; i++) {
                var item = records[i];
                if (!item || item.id == null || !item.slug || !(item.title || item.name || item.title_it || item.title_ja)) continue;
                if (!hasLanguage(item, language)) continue;
                var score = titleScore(item, meta, isMovie, query) + 5;
                if (score > bestScore) { bestScore = score; best = item; }
            }
            if (bestScore >= 130) break;
        }
        if (isMovie && bestScore < 55) {
            var fallbackTitles = movieFallbackMeta(meta).titles;
            for (var f = 0; f < fallbackTitles.length && bestScore < 55; f++) {
                var fallbackQuery = fallbackTitles[f];
                var fallbackSearch = await requestJson(base + '/api/search?q=' + encodeURIComponent(fallbackQuery), {
                    'User-Agent': UA,
                    'Accept': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                });
                var fallbackRecords = Array.isArray(fallbackSearch) ? fallbackSearch : (fallbackSearch && Array.isArray(fallbackSearch.data) ? fallbackSearch.data : []);
                for (var r = 0; r < fallbackRecords.length; r++) {
                    var fallbackItem = fallbackRecords[r];
                    if (!fallbackItem || fallbackItem.id == null || !fallbackItem.slug || !(fallbackItem.title || fallbackItem.name || fallbackItem.title_it || fallbackItem.title_ja)) continue;
                    if (!hasLanguage(fallbackItem, language)) continue;
                    var fallbackScore = titleScore(fallbackItem, meta, isMovie, fallbackQuery, true) + 5;
                    if (fallbackScore > bestScore) { bestScore = fallbackScore; best = fallbackItem; }
                }
            }
        }
        return bestScore >= 55 ? best : null;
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

    function episodeMatches(ep, target, season, episode) {
        var seasonValue = ep.season_number != null ? ep.season_number : ep.season;
        var episodeValue = ep.episode_number != null ? ep.episode_number : ep.episode;
        if (seasonValue != null && episodeValue != null && isFinite(Number(seasonValue)) && isFinite(Number(episodeValue))) {
            return Number(seasonValue) === Number(season) && Number(episodeValue) === Number(episode);
        }
        var videos = Array.isArray(ep.videos) ? ep.videos : [];
        var file = String(ep.file_name || (videos[0] && videos[0].file_name) || '');
        var match = /[sS](\d+)[eE](\d+)/.exec(file);
        if (match) return Number(match[1]) === Number(season) && Number(match[2]) === Number(episode);
        if (Number(ep.number) === Number(target)) return true;
        if (ep.seq_number_start != null && Number(ep.seq_number_start) === Number(target)) return true;
        return false;
    }

    async function findEpisode(base, candidate, meta, isMovie, season, episode) {
        var target = absoluteEpisode(meta, season, episode);
        var start = 1;
        var limit = 120;
        for (var page = 0; page < MAX_EPISODE_PAGES; page++) {
            var data = await requestJson(base + '/api/anime/' + encodeURIComponent(String(candidate.id)) +
                '/episodes?start=' + start + '&end=' + (start + limit - 1), {
                'User-Agent': UA,
                'Accept': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
            });
            var episodes = data && Array.isArray(data.episodes) ? data.episodes : [];
            if (!episodes.length) return null;
            for (var i = 0; i < episodes.length; i++) {
                if (isMovie || episodeMatches(episodes[i], target, season, episode)) return episodes[i];
            }
            var total = Number(data.total) || 0;
            if (!total || start + episodes.length > total) return null;
            var last = episodes[episodes.length - 1];
            var lastNumber = Number(last && (last.seq_number_start != null ? last.seq_number_start : last.number));
            var next = start + episodes.length;
            if (isFinite(lastNumber) && lastNumber >= start) next = lastNumber + 1;
            if (next <= start) return null;
            start = next;
        }
        return null;
    }

    function videoLanguage(video) {
        return String(video && video.language || '').toLowerCase();
    }

    function audioLanguageTag(value) {
        var s = String(value || '').toLowerCase().trim();
        if (!s || s === 'und' || s === 'unknown') return '';
        if (/^(it|ita)\b/.test(s) || s.indexOf('italian') !== -1 || s.indexOf('italiano') !== -1 || s === 'dub') return 'ITA';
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

    function videoMatches(video, language) {
        var lang = videoLanguage(video);
        if (!lang) return true;
        if (language === 'it') return lang === 'ita' || lang === 'it' || lang === 'dub';
        return lang !== 'ita' && lang !== 'it' && lang !== 'dub';
    }

    async function selectVideos(base, ep, language) {
        var downloads = await requestJson(base + '/api/episodes/' + encodeURIComponent(String(ep.id)) + '/downloads', {
            'User-Agent': UA,
            'Accept': 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
        });
        var list = Array.isArray(downloads) ? downloads : (downloads && Array.isArray(downloads.data) ? downloads.data : []);
        if (!list.length && Array.isArray(ep.videos)) list = ep.videos;
        var selected = [];
        var seen = {};
        for (var i = 0; i < list.length; i++) {
            var video = list[i];
            if (!video || video.id == null || seen[String(video.id)] || !videoMatches(video, language)) continue;
            seen[String(video.id)] = true;
            selected.push(video);
        }
        return selected.slice(0, 2);
    }

    function extractInertia(html) {
        if (!html || typeof html !== 'string') return null;
        var trimmed = html.replace(/^\s+/, '');
        if (trimmed.charAt(0) === '{') {
            var direct = safeJson(trimmed);
            if (direct && typeof direct === 'object') return direct;
        }
        var match = /data-page\s*=\s*"([^"]+)"/.exec(html) || /data-page\s*=\s*'([^']+)'/.exec(html);
        return match ? safeJson(decodeEntities(match[1])) : null;
    }

    function decodeEscapedUrl(raw) {
        return String(raw || '')
            .replace(/\\\//g, '/')
            .replace(/\\u0026/gi, '&')
            .replace(/\\u003d/gi, '=')
            .replace(/\\&/g, '&')
            .replace(/&amp;/g, '&');
    }

    function isVixEmbed(value) {
        if (!isSafeUrl(value)) return false;
        var match = /^https:\/\/([a-z0-9.-]+)/i.exec(value);
        if (!match) return false;
        var host = match[1].toLowerCase();
        return /(^|\.)vixcloud\.(?:cc|co|net|to)$/.test(host) || /(^|\.)vixsrc\.to$/.test(host);
    }

    function parseQueryPairs(query) {
        var out = [];
        var value = String(query || '').replace(/^\?/, '').split('#')[0];
        if (!value) return out;
        var parts = value.split('&');
        for (var i = 0; i < parts.length; i++) {
            if (!parts[i]) continue;
            var eq = parts[i].indexOf('=');
            var key = eq === -1 ? parts[i] : parts[i].slice(0, eq);
            var val = eq === -1 ? '' : parts[i].slice(eq + 1);
            try { key = decodeURIComponent(key.replace(/\+/g, ' ')); } catch (e) {}
            try { val = decodeURIComponent(val.replace(/\+/g, ' ')); } catch (e2) {}
            out.push([key, val]);
        }
        return out;
    }

    function setParam(pairs, key, value) {
        var found = false;
        var out = [];
        for (var i = 0; i < pairs.length; i++) {
            if (pairs[i][0] === key) {
                if (!found) { out.push([key, String(value)]); found = true; }
            } else out.push(pairs[i]);
        }
        if (!found) out.push([key, String(value)]);
        return out;
    }

    function buildUrlWithQuery(path, pairs) {
        var query = '';
        for (var i = 0; i < pairs.length; i++) {
            query += (i === 0 ? '?' : '&') + encodeURIComponent(pairs[i][0]) + '=' + encodeURIComponent(pairs[i][1]);
        }
        return path + query;
    }

    function getParamFromPairs(pairs, key) {
        for (var i = 0; i < pairs.length; i++) {
            if (pairs[i][0] === key) return pairs[i][1];
        }
        return '';
    }

    function hasParam(pairs, key) {
        for (var i = 0; i < pairs.length; i++) if (pairs[i][0] === key) return true;
        return false;
    }

    function ensureM3u8Path(value) {
        var text = String(value || '');
        var match = /^([^?#]*)([\s\S]*)$/.exec(text);
        if (!match) return text;
        var path = match[1];
        var suffix = match[2];
        if (/\/playlist\//i.test(path) && !/\.m3u8$/i.test(path)) path += '.m3u8';
        return path + suffix;
    }

    function extractActiveStreamUrl(html) {
        var match = /window\.streams\s*=\s*(\[[\s\S]*?\])\s*;/.exec(String(html || ''));
        if (!match) return '';
        var streams = null;
        try { streams = JSON.parse(match[1]); } catch (e) {}
        if (Array.isArray(streams)) {
            var fallback = '';
            for (var i = 0; i < streams.length; i++) {
                var item = streams[i];
                if (!item || typeof item.url !== 'string') continue;
                if (!fallback) fallback = item.url;
                if (item.active === true) return item.url;
            }
            return fallback;
        }
        // Some player builds emit JavaScript object literals rather than strict JSON.
        var objects = match[1].match(/\{[^{}]*\}/g) || [];
        var first = '';
        for (var j = 0; j < objects.length; j++) {
            var url = /url\s*:\s*['"]([^'"]+)['"]/.exec(objects[j]);
            if (!url) continue;
            if (!first) first = url[1];
            if (/active\s*:\s*true/i.test(objects[j])) return url[1];
        }
        return first;
    }

    function extractDirectM3u8(html) {
        var match = /https?:\/\/[^\s"'<>]+?\.m3u8(?:\?[^\s"'<>]*)?/i.exec(String(html || ''));
        if (!match) return '';
        return decodeEscapedUrl(match[0]).replace(/[),;]+$/, '');
    }

    function parseVixPlaylist(html, embedUrl) {
        if (!html || typeof html !== 'string') return null;

        // Current players may expose the final playlist directly.
        var direct = extractDirectM3u8(html);
        if (direct) {
            var directUrl = resolveUrl(direct, embedUrl);
            if (isSafeUrl(directUrl) && !/\/(?:embed|watch)(?:\/|\?|$)/i.test(directUrl.split('?')[0])) {
                return { url: directUrl, canPlayFHD: /[?&]canPlayFHD=1(?:&|$)/i.test(embedUrl) };
            }
        }

        var index = html.indexOf('masterPlaylist');
        if (index === -1) return null;
        var region = html.slice(index, index + 16000);

        // Newer embeds keep the base URL in window.streams; older ones put
        // it in masterPlaylist.url. Both carry authentication in params.
        var rawUrl = extractActiveStreamUrl(html);
        if (!rawUrl) {
            var urlMatch = /url\s*:\s*['"]([^'"]+)['"]/.exec(region);
            if (urlMatch) rawUrl = urlMatch[1];
        }
        if (!rawUrl) {
            var alternative = /['"]url['"]\s*:\s*['"]([^'"]*\/playlist(?:\/|\?)[^'"]+)['"]/.exec(html);
            if (alternative) rawUrl = alternative[1];
        }
        rawUrl = decodeEscapedUrl(rawUrl).replace(/([?&])b:1(?=&|$)/g, '$1b=1');
        if (!rawUrl) return null;
        var clean = resolveUrl(rawUrl, embedUrl);
        if (!isSafeUrl(clean) || /\/(?:embed|watch)(?:\/|\?|$)/i.test(clean.split('?')[0])) return null;
        clean = ensureM3u8Path(clean);

        var queryAt = clean.indexOf('?');
        var path = queryAt === -1 ? clean : clean.slice(0, queryAt);
        var pairs = parseQueryPairs(queryAt === -1 ? '' : clean.slice(queryAt + 1));
        var paramPairs = [];
        var paramsMatch = /params\s*:\s*\{([\s\S]*?)\}/.exec(region);
        if (paramsMatch) {
            var paramRe = /['"]?([a-zA-Z0-9_]+)['"]?\s*:\s*(?:'([^']*)'|"([^"]*)"|([0-9]+))/g;
            var param;
            while ((param = paramRe.exec(paramsMatch[1])) !== null) {
                var value = param[2] !== undefined ? param[2] : (param[3] !== undefined ? param[3] : param[4]);
                paramPairs.push([param[1], value == null ? '' : String(value)]);
            }
        }
        for (var i = 0; i < paramPairs.length; i++) pairs = setParam(pairs, paramPairs[i][0], paramPairs[i][1]);

        var tokenMatch = /['"]?token['"]?\s*:\s*['"]([^'"]+)['"]/i.exec(region);
        var expiresMatch = /['"]?expires['"]?\s*:\s*['"]?(\d+)['"]?/i.exec(region);
        var token = getParamFromPairs(paramPairs, 'token') || (tokenMatch ? tokenMatch[1] : '');
        var expires = getParamFromPairs(paramPairs, 'expires') || (expiresMatch ? expiresMatch[1] : '');
        if (!token || !expires) return null;
        pairs = setParam(pairs, 'token', token);
        pairs = setParam(pairs, 'expires', expires);
        var asn = getParamFromPairs(paramPairs, 'asn');
        if (!asn) {
            var asnMatch = /['"]?asn['"]?\s*:\s*['"]([^'"]*)['"]/i.exec(region);
            if (asnMatch) asn = asnMatch[1];
        }
        if (asn) pairs = setParam(pairs, 'asn', asn);

        var canFHD = /window\.canPlayFHD\s*=\s*true/i.test(html) || /canPlayFHD\s*[:=]\s*(?:true|1)/i.test(region) || /[?&]canPlayFHD=1(?:&|$)/i.test(embedUrl);
        if (canFHD) pairs = setParam(pairs, 'h', '1');
        if (hasParam(parseQueryPairs(embedUrl.indexOf('?') === -1 ? '' : embedUrl.slice(embedUrl.indexOf('?') + 1)), 'b')) {
            pairs = setParam(pairs, 'b', '1');
        }
        var looksHls = /\.m3u8$/i.test(path) || /\/hls(?:\/|$)/i.test(path) || /[?&]format=hls(?:&|$)/i.test(clean);
        if (!looksHls) return null;
        return { url: buildUrlWithQuery(path, pairs), canPlayFHD: canFHD };
    }

    async function probePlaylist(url, embedUrl, base) {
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

    function qualityFromRenditions(renditions) {
        var max = 0;
        if (Array.isArray(renditions)) {
            for (var i = 0; i < renditions.length; i++) {
                var quality = Number(renditions[i] && renditions[i].quality) || 0;
                if (quality > max) max = quality;
            }
        }
        return max ? max + 'p' : 'Auto';
    }

    function qualityFromPlaylist(text) {
        var max = 0;
        var re = /RESOLUTION\s*=\s*"?\d+x(\d+)/gi;
        var match;
        while ((match = re.exec(String(text || ''))) !== null) {
            var height = Number(match[1]) || 0;
            if (height > max) max = height;
        }
        return max ? max + 'p' : 'Auto';
    }

    function ensureHlsMarker(value) {
        var text = String(value || '');
        var lower = text.toLowerCase();
        if (lower.indexOf('.m3u8') !== -1 || lower.indexOf('/hls') !== -1 || lower.indexOf('format=hls') !== -1) return text;
        return text.split('#')[0] + '#.m3u8';
    }

    async function resolveVideo(base, candidate, video, language, verify) {
        var slug = String(candidate.slug || '').replace(/^\/+|\/+$/g, '');
        if (slug.indexOf(String(candidate.id) + '-') !== 0) slug = String(candidate.id) + '-' + slug;
        var pageUrl = base + '/anime/' + encodeURIComponent(slug) + '/' + encodeURIComponent(String(video.id));
        var page = await request(pageUrl, { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8', 'Referer': base + '/' });
        if (!page) return null;
        var inertia = extractInertia(page);
        var embedUrl = inertia && inertia.props && typeof inertia.props.embedUrl === 'string' ? resolveUrl(inertia.props.embedUrl, base + '/') : '';
        if (!isVixEmbed(embedUrl)) return null;
        var embedHtml = await request(embedUrl, { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8', 'Referer': base + '/' });
        if (!embedHtml) return null;
        var playlist = parseVixPlaylist(embedHtml, embedUrl);
        if (!playlist) return null;
        var probe = verify ? await probePlaylist(playlist.url, embedUrl, base) : null;
        if (verify && !probe) return null;
        var quality = qualityFromRenditions(video.renditions);
        if (quality === 'Auto' && probe) quality = qualityFromPlaylist(probe.body);
        var languageLabel = videoLanguage(video) === 'ita' ? 'ITA' : (language === 'it' ? 'ITA' : 'Sub ITA');
        var audioLanguages = probe ? playlistAudioLanguageTags(probe.body) : [];
        var apiAudioLanguage = audioLanguageTag(videoLanguage(video));
        if (apiAudioLanguage && audioLanguages.indexOf(apiAudioLanguage) === -1) audioLanguages.push(apiAudioLanguage);
        return {
            url: ensureHlsMarker(playlist.url),
            quality: quality,
            title: 'AnimeUnity · ' + languageLabel,
            language: audioLanguages.join(', '),
            headers: probe ? probe.headers : { 'User-Agent': UA, 'Referer': embedUrl },
        };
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
        var language = settings.language === 'sub' ? 'sub' : 'it';
        var deadline = Date.now() + 45000;
        var meta = await getMetadata(id, isTv ? 'tv' : 'movie', settings);
        if (!meta.titles.length || Date.now() > deadline - 5000) return [];
        var candidate = await findCandidate(base, meta, isMovie, language);
        if (!candidate) return [];
        var ep = await findEpisode(base, candidate, meta, isMovie, seasonNumber, episodeNumber);
        if (!ep || ep.id == null || Date.now() > deadline - 4000) return [];
        var videos = await selectVideos(base, ep, language);
        if (!videos.length) return [];

        var results = [];
        var seen = {};
        for (var i = 0; i < videos.length && results.length < 2; i++) {
            if (Date.now() > deadline - 3000) break;
            try {
                var resolved = await resolveVideo(base, candidate, videos[i], language, settings.verify !== false);
                if (!resolved || seen[resolved.url]) continue;
                seen[resolved.url] = true;
                var item = {
                    name: 'AnimeUnity',
                    provider: 'AnimeUnity',
                    title: resolved.title,
                    url: resolved.url,
                    quality: resolved.quality,
                    type: 'hls',
                    headers: resolved.headers,
                };
                if (resolved.language) item.language = resolved.language;
                results.push(item);
            } catch (e) { /* Try the next language variant. */ }
        }
        return results;
    }

    if (typeof module !== 'undefined' && module.exports) module.exports.getStreams = getStreams;
    if (typeof globalThis !== 'undefined') globalThis.getStreams = getStreams;
})();
