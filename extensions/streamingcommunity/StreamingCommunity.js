// StreamingCommunity stream provider for ARVIO-Local (sideload build, plain getStreams contract).
// Standalone CommonJS script for QuickJS. Returns direct HLS (.m3u8) URLs with Referer/User-Agent headers.
// @arvio-settings [{"key":"language","label":"Lingua audio preferita","type":"choice","options":["it","en"],"default":"it"},{"key":"includeVixSrc","label":"Includi anche il server VixSrc","type":"boolean","default":true,"description":"Aggiunge anche flussi dal server gemello VixSrc (riserva extra)"},{"key":"baseUrl","label":"Dominio StreamingCommunity (opzionale)","type":"text","default":"","description":"Lascia vuoto per rilevamento automatico"}]

(function () {
    'use strict';

    var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    var CHANNELS_JSON = 'https://raw.githubusercontent.com/Stream4me/addon/master/channels.json';
    var DEFAULT_VIXSRC = 'https://vixsrc.to';
    var FALLBACK_SC_HOSTS = ['https://streamingcommunityz.gratis', 'https://streamingcommunityz.mov'];
    var DEFAULT_SCWS = 'https://vixcloud.cc';
    var BUDGET_MS = 45000;

    function normalizeMediaType(mediaType) {
        var t = String(mediaType || '').toLowerCase().trim();
        if (t === 'tv' || t === 'series' || t === 'show' || t === 'tvshow') return 'tv';
        return t === 'movie' ? 'movie' : '';
    }

    function normalizeOrigin(raw) {
        if (!raw || typeof raw !== 'string') return '';
        var m = /^(https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?)/i.exec(raw.trim());
        return m ? m[1] : '';
    }

    function originOf(rawUrl, fallbackOrigin) {
        var m = /^(https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?)/i.exec(String(rawUrl || ''));
        return m ? m[1] : fallbackOrigin;
    }

    function isPrivateHostUrl(u) {
        return /^https?:\/\/(?:localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|\[::1\])/i.test(u);
    }

    function isSafeHttpUrl(u, httpsOnly) {
        if (typeof u !== 'string' || isPrivateHostUrl(u)) return false;
        if (httpsOnly) return /^https:\/\//i.test(u);
        return /^https?:\/\//i.test(u);
    }

    function decodeEntities(s) {
        return String(s || '')
            .replace(/&quot;/g, '"')
            .replace(/&#0?39;/g, "'")
            .replace(/&#x27;/g, "'")
            .replace(/&apos;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&amp;/g, '&');
    }

    function safeJsonParse(text) {
        try { return JSON.parse(text); } catch (e) { return null; }
    }

    function extractInertia(html) {
        if (!html || typeof html !== 'string') return null;
        var trimmed = html.replace(/^\s+/, '');
        if (trimmed.charAt(0) === '{') {
            var direct = safeJsonParse(trimmed);
            if (direct && typeof direct === 'object') return direct;
        }
        var m = /data-page\s*=\s*"([^"]+)"/.exec(html) || /data-page\s*=\s*'([^']+)'/.exec(html);
        if (!m) return null;
        return safeJsonParse(decodeEntities(m[1]));
    }

    function decodeEscapedUrl(raw) {
        if (!raw) return '';
        return String(raw)
            .replace(/\\\//g, '/')
            .replace(/\\u0026/gi, '&')
            .replace(/\\u003d/gi, '=')
            .replace(/\\&/g, '&')
            .replace(/&amp;/g, '&');
    }

    function scTitlePathId(id, slug) {
        var s = String(slug || '').replace(/^\/+|\/+$/g, '').trim();
        if (!s) s = 'title';
        return s.indexOf(String(id) + '-') === 0 ? s : (String(id) + '-' + s);
    }

    function parseQueryPairs(qs) {
        var out = [];
        var s = String(qs || '').replace(/^\?/, '').split('#')[0];
        if (!s) return out;
        var parts = s.split('&');
        for (var i = 0; i < parts.length; i++) {
            var p = parts[i];
            if (!p) continue;
            var eq = p.indexOf('=');
            var k = eq === -1 ? p : p.slice(0, eq);
            var v = eq === -1 ? '' : p.slice(eq + 1);
            try { k = decodeURIComponent(k.replace(/\+/g, ' ')); } catch (e) {}
            try { v = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e2) {}
            out.push([k, v]);
        }
        return out;
    }

    function setParam(pairs, key, val) {
        var found = false;
        var out = [];
        for (var i = 0; i < pairs.length; i++) {
            if (pairs[i][0] === key) {
                if (!found) { out.push([key, String(val)]); found = true; }
            } else {
                out.push(pairs[i]);
            }
        }
        if (!found) out.push([key, String(val)]);
        return out;
    }

    function hasParam(pairs, key) {
        for (var i = 0; i < pairs.length; i++) {
            if (pairs[i][0] === key) return true;
        }
        return false;
    }

    function buildUrlWithQuery(pathPart, pairs) {
        var q = '';
        for (var i = 0; i < pairs.length; i++) {
            q += (i === 0 ? '?' : '&') + encodeURIComponent(pairs[i][0]) + '=' + encodeURIComponent(pairs[i][1]);
        }
        return pathPart + q;
    }

    function ensureM3u8Path(url) {
        return url.replace(/(\/playlist\/[^/?#]+?)(?:\.m3u8)?(?=$|[?#])/i, '$1.m3u8');
    }

    function parseMasterPlaylistInfo(html) {
        if (!html || typeof html !== 'string') return null;
        var idx = html.indexOf('masterPlaylist');
        var region = idx !== -1 ? html.slice(idx, idx + 12000) : html;

        var rawUrl = '';
        var um = /url\s*:\s*['"]([^'"]+)['"]/.exec(region);
        if (um) rawUrl = decodeEscapedUrl(um[1]);
        if (!rawUrl || rawUrl.indexOf('/playlist') === -1) {
            var alt = /['"]url['"]\s*:\s*['"]([^'"]*\/playlist\/[^'"]+)['"]/i.exec(html) ||
                /['"]url['"]\s*:\s*['"]([^'"]+\.m3u8[^'"]*)['"]/i.exec(html) ||
                /\burl\s*:\s*['"]([^'"]+)['"]/.exec(html);
            if (alt) rawUrl = decodeEscapedUrl(alt[1]);
        }

        var paramPairs = [];
        var pm = /params\s*:\s*\{([\s\S]*?)\}/.exec(region);
        if (pm) {
            var re = /['"]?([a-zA-Z0-9_]+)['"]?\s*:\s*(?:'([^']*)'|"([^"]*)"|([0-9]+))/g;
            var m;
            while ((m = re.exec(pm[1])) !== null) {
                var val = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4]);
                paramPairs.push([m[1], val == null ? '' : String(val)]);
            }
        }

        // Fallback global token/expires (VixSrc format without nested params).
        var token = getParamFromPairs(paramPairs, 'token');
        if (!token) {
            var tm = /['"]token['"]\s*:\s*['"]([A-Za-z0-9._~-]+)['"]/.exec(html) ||
                /\btoken\s*:\s*['"]([A-Za-z0-9._~-]+)['"]/.exec(html);
            if (tm) token = tm[1];
        }
        var expires = getParamFromPairs(paramPairs, 'expires');
        if (!expires) {
            var em = /['"]expires['"]\s*:\s*['"]([0-9]+)['"]/.exec(html) || /\bexpires\s*:\s*['"]([0-9]+)['"]/.exec(html);
            if (em) expires = em[1];
        }
        if (token && !getParamFromPairs(paramPairs, 'token')) paramPairs = setParam(paramPairs, 'token', token);
        if (expires && !getParamFromPairs(paramPairs, 'expires')) paramPairs = setParam(paramPairs, 'expires', expires);

        var canPlayFHD = /window\.canPlayFHD\s*=\s*true/.test(html) || /["']?canPlayFHD["']?\s*:\s*true/.test(html);

        if (!rawUrl || !token) return null;
        return { rawUrl: rawUrl, paramPairs: paramPairs, token: token, expires: expires, canPlayFHD: canPlayFHD };
    }

    function getParamFromPairs(pairs, key) {
        for (var i = 0; i < pairs.length; i++) {
            if (pairs[i][0] === key) return pairs[i][1];
        }
        return '';
    }

    function buildPlaylistUrl(info, embedUrl) {
        if (!info || !info.rawUrl || !/^https:\/\//i.test(info.rawUrl)) return '';
        if (/\/(?:embed|watch)(?:\/|\?|$)/i.test(info.rawUrl.split('?')[0])) return '';

        var cleanUrl = ensureM3u8Path(info.rawUrl);
        var qi = cleanUrl.indexOf('?');
        var pathPart = qi === -1 ? cleanUrl : cleanUrl.slice(0, qi);
        var pairs = parseQueryPairs(qi === -1 ? '' : cleanUrl.slice(qi + 1));

        // Master playlist params are applied to the source URL, then authentication and FHD
        // flags. A `lang` already supplied by the player is preserved: it is source metadata,
        // not the user's preference. Do not inject the site's preferred `lang` here; the
        // preference is still used for SC/VixSrc search, detail and embed pages.
        var mpPairs = info.paramPairs || [];
        for (var i = 0; i < mpPairs.length; i++) {
            pairs = setParam(pairs, mpPairs[i][0], mpPairs[i][1]);
        }
        if (info.token) pairs = setParam(pairs, 'token', info.token);
        if (info.expires) pairs = setParam(pairs, 'expires', info.expires);
        if (info.canPlayFHD) pairs = setParam(pairs, 'h', '1');

        var embedPairs = parseQueryPairs(embedUrl && embedUrl.indexOf('?') !== -1 ? embedUrl.slice(embedUrl.indexOf('?') + 1) : '');
        if (hasParam(embedPairs, 'b') || /[?&]b=1\b/.test(info.rawUrl)) pairs = setParam(pairs, 'b', '1');
        return buildUrlWithQuery(pathPart, pairs);
    }

    function parseM3u8Attrs(line) {
        var attrs = {};
        var re = /([A-Z0-9-]+)\s*=\s*(?:"([^"]*)"|([^,]*))/gi;
        var m;
        while ((m = re.exec(line)) !== null) {
            attrs[m[1].toUpperCase()] = m[2] !== undefined ? m[2] : m[3];
        }
        return attrs;
    }

    function langTagFromCode(codeOrName) {
        var s = String(codeOrName || '').toLowerCase();
        if (!s || s === 'und' || s === 'unknown') return '';
        if (/^(it|ita)\b/.test(s) || s.indexOf('italian') !== -1 || s.indexOf('italiano') !== -1) return 'ITA';
        if (/^(en|eng)\b/.test(s) || s.indexOf('english') !== -1) return 'ENG';
        if (/^(ja|jp|jpn|jap)\b/.test(s) || s.indexOf('japanese') !== -1) return 'JPN';
        var m = /^[a-z]{2,3}\b/.exec(s);
        return m ? m[0].slice(0, 2).toUpperCase() : '';
    }

    function parseM3u8Info(text, canPlayFHD) {
        var info = { quality: canPlayFHD ? '1080p' : 'Auto', maxHeight: 0, audioTags: [], subTags: [], audioTracks: 0 };
        if (typeof text !== 'string' || text.indexOf('#EXTM3U') === -1) return info;
        var seenA = {}, seenS = {};
        var lines = text.split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i].replace(/^\s+|\s+$/g, '');
            if (line.indexOf('#EXT-X-MEDIA:') === 0) {
                var a = parseM3u8Attrs(line.slice(13));
                var t = String(a.TYPE || '').toUpperCase();
                var tag = langTagFromCode(a.LANGUAGE);
                if (!tag) tag = langTagFromCode(a.NAME);
                if (t === 'AUDIO') {
                    info.audioTracks++;
                    if (tag && !seenA[tag]) { seenA[tag] = true; info.audioTags.push(tag); }
                } else if (t === 'SUBTITLES') {
                    if (tag && !seenS[tag]) { seenS[tag] = true; info.subTags.push(tag); }
                }
            } else if (line.indexOf('#EXT-X-STREAM-INF:') === 0) {
                var st = parseM3u8Attrs(line.slice(18));
                var res = String(st.RESOLUTION || '');
                var parts = res.split('x');
                var h = parseInt(parts[1] || '0', 10);
                if (!isNaN(h) && h > info.maxHeight) info.maxHeight = h;
            }
        }
        if (info.maxHeight >= 2160) info.quality = '2160p';
        else if (info.maxHeight >= 1080) info.quality = '1080p';
        else if (info.maxHeight >= 720) info.quality = '720p';
        else if (info.maxHeight >= 480) info.quality = '480p';
        return info;
    }

    function hasCamFlag(detail) {
        if (!detail || typeof detail !== 'object') return false;
        var q = String(detail.quality || '').toUpperCase().trim();
        if (q === 'TS' || q === 'CAM' || q === 'CINEMA') return true;
        if (Array.isArray(detail.tags)) {
            for (var i = 0; i < detail.tags.length; i++) {
                var t = detail.tags[i];
                var n = String((t && (t.name || t)) || '').toUpperCase().trim();
                if (n === 'TS' || n === 'CAM' || n === 'CINEMA') return true;
            }
        }
        return false;
    }

    function normTitle(value) {
        return String(value || '')
            .toLowerCase()
            .replace(/[àáâãäå]/g, 'a')
            .replace(/[èéêë]/g, 'e')
            .replace(/[ìíîï]/g, 'i')
            .replace(/[òóôõö]/g, 'o')
            .replace(/[ùúûü]/g, 'u')
            .replace(/[^a-z0-9]+/g, ' ')
            .replace(/^\s+|\s+$/g, '');
    }

    function titleSimilarity(a, b) {
        var na = normTitle(a), nb = normTitle(b);
        if (!na || !nb) return 0;
        if (na === nb) return 1;
        var wa = na.split(' '), wb = nb.split(' ');
        var setB = {}, setA = {}, common = 0, i;
        for (i = 0; i < wb.length; i++) setB[wb[i]] = true;
        for (i = 0; i < wa.length; i++) {
            if (!setA[wa[i]] && setB[wa[i]]) { common++; setA[wa[i]] = true; }
        }
        var jacc = common / (wa.length + wb.length - common);
        if (na.indexOf(nb) !== -1 || nb.indexOf(na) !== -1) return Math.max(jacc, 0.75);
        return jacc;
    }

    function scoreScCandidate(item, meta, typeKey) {
        if (!item || typeof item !== 'object') return -999;
        var itType = String(item.type || item.media_type || '').toLowerCase().trim();
        if (itType === 'series' || itType === 'show' || itType === 'tvshow') itType = 'tv';
        if (itType === 'film') itType = 'movie';
        if (itType !== 'movie' && itType !== 'tv') itType = '';
        var score = 0;
        if (itType) score += (itType === typeKey) ? 30 : -120;
        var sim = titleSimilarity(meta.query, item.name || item.title || '');
        score += sim * 100;
        var dateStr = item.release_date || item.first_air_date || '';
        var itemYear = parseInt(String(item.year || dateStr.slice(0, 4)), 10) || null;
        if (meta.year && itemYear) {
            var diff = Math.abs(meta.year - itemYear);
            if (diff === 0) score += 15;
            else if (diff === 1) score += 5;
            else score -= Math.min(30, diff * 4);
        }
        return score;
    }

    function resolveRelativeUrl(baseOrigin, pathOrUrl, pageBase) {
        var t = decodeEntities(String(pathOrUrl || '').replace(/^\s+|\s+$/g, ''));
        if (!t) return '';
        if (t.indexOf('//') === 0) return 'https:' + t;
        if (/^https?:\/\//i.test(t)) return t;
        if (t.charAt(0) === '/') return baseOrigin + t;
        // Relative segment on current page path.
        var pb = String(pageBase || baseOrigin + '/');
        var baseDir = pb.split('?')[0].replace(/\/[^/]*$/, '');
        return baseDir + '/' + t;
    }

    function isAllowedEmbedUrl(u) {
        if (!isSafeHttpUrl(u, false)) return false;
        var origin = originOf(u, '');
        // Only follow embed/player hosts used by StreamingCommunity / VixCloud.
        return /^https?:\/\/(?:[a-z0-9-]+\.)?(?:vixcloud|vixsrc)\.[a-z]{2,10}(?::\d+)?$/i.test(origin) || u.indexOf('/embed/') !== -1;
    }

    function extractScEmbedUrl(iframeHtml, iframePageUrl, scHost) {
        if (!iframeHtml) return '';
        var ifr = /<iframe\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i.exec(iframeHtml) ||
            /embed_url\s*=\s*["']([^"']+)["']/i.exec(iframeHtml);
        if (ifr) {
            var u = resolveRelativeUrl(scHost, ifr[1], iframePageUrl);
            if (u) return u;
        }
        var page = extractInertia(iframeHtml);
        if (page && page.props) {
            var props = page.props;
            var scwsUrl = normalizeOrigin(props.scws_url) || DEFAULT_SCWS;
            if (props.embedUrl && typeof props.embedUrl === 'string') {
                var eu = props.embedUrl;
                if (eu.indexOf('//') === 0) eu = 'https:' + eu;
                else if (eu.indexOf('/') === 0) eu = scwsUrl + eu;
                if (/^https?:\/\//i.test(eu)) return eu;
            }
            var video = props.video || {};
            if (video.scws_id) {
                return scwsUrl + '/embed/' + encodeURIComponent(String(video.scws_id));
            }
        }
        return '';
    }

    async function getStreams(tmdbId, mediaType, season, episode) {
        var startedAt = Date.now();
        var deadline = startedAt + BUDGET_MS;
        var typeKey = normalizeMediaType(mediaType);
        if (!typeKey) return [];
        var isTv = typeKey === 'tv';
        var idClean = String(tmdbId == null ? '' : tmdbId).trim();
        if (!/^\d+$/.test(idClean)) return [];

        var seasonNum = season != null && isFinite(Number(season)) ? parseInt(Number(season), 10) : 1;
        var epNum = episode != null && isFinite(Number(episode)) ? parseInt(Number(episode), 10) : 1;
        if (isTv && (seasonNum < 1 || epNum < 1)) return [];

        var settings = (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS : {};
        var prefLang = (settings.language === 'en') ? 'en' : 'it';
        var includeVixSrc = settings.includeVixSrc !== false;
        var scOverride = normalizeOrigin(settings.baseUrl || '');

        var jars = {}; // origin -> { name: value }
        function absorbCookies(origin, res) {
            if (!origin || !res || !res.headers || typeof res.headers.get !== 'function') return;
            var raw = null;
            try { raw = res.headers.get('set-cookie'); } catch (e) {}
            if (!raw || typeof raw !== 'string') return;
            var firstSemi = raw.indexOf(';');
            var pair = (firstSemi === -1 ? raw : raw.slice(0, firstSemi)).replace(/^\s+|\s+$/g, '');
            var eq = pair.indexOf('=');
            if (eq > 0) {
                var name = pair.slice(0, eq);
                var val = pair.slice(eq + 1);
                if (name.length > 0 && name.length < 80 && !/[;\s]/.test(name) && val.indexOf('\n') === -1) {
                    if (!jars[origin]) jars[origin] = {};
                    jars[origin][name] = val;
                }
            }
        }

        function cookieHeaderFor(origin) {
            var map = jars[origin] || {};
            var keys = Object.keys(map);
            if (!keys.length) return '';
            return keys.map(function (k) { return k + '=' + map[k]; }).join('; ');
        }

        async function reqText(url, options) {
            var opts = options || {};
            var headers = {};
            var h = opts.headers || {};
            for (var k in h) if (Object.prototype.hasOwnProperty.call(h, k)) headers[k] = h[k];
            if (!headers['User-Agent']) headers['User-Agent'] = UA;
            var origin = originOf(url, '');
            if (origin && opts.useJar !== false) {
                var c = cookieHeaderFor(origin);
                if (c && !headers['Cookie']) headers['Cookie'] = c;
            }
            var res = null;
            try {
                res = await fetch(url, { method: opts.method || 'GET', headers: headers });
            } catch (e) {
                return { ok: false, status: 0, text: '', headers: null };
            }
            if (opts.useJar !== false) absorbCookies(origin, res);
            var body = '';
            try { body = res && typeof res.text === 'function' ? await res.text() : ''; } catch (e) { body = ''; }
            return {
                ok: !!(res && (res.ok || (res.status >= 200 && res.status < 300))),
                status: res && typeof res.status === 'number' ? res.status : 0,
                text: body,
                headers: res ? res.headers : null
            };
        }

        // Probe m3u8 with EXACT header objects (no extra cookies), returning the variant that serves #EXTM3U.
        async function probeM3u8(playlistUrl, headerVariants, budgetFloorMs) {
            for (var i = 0; i < headerVariants.length; i++) {
                if (i > 0 && Date.now() > budgetFloorMs) break;
                var hdrs = headerVariants[i];
                try {
                    var res = await fetch(playlistUrl, { method: 'GET', headers: hdrs });
                    if (!res || !(res.ok || (res.status >= 200 && res.status < 300))) continue;
                    var body = await res.text();
                    var clean = String(body || '').replace(/^\uFEFF/, '').replace(/^\s+/, '');
                    if (clean.slice(0, 7) !== '#EXTM3U') continue;
                    return { headers: hdrs, m3u8: body };
                } catch (e) {}
            }
            return null;
        }

        function playlistHeadersVariants(playlistUrl, embedUrl, pageUrl) {
            var embedOrigin = originOf(embedUrl, originOf(playlistUrl, ''));
            var cleanOrigin = originOf(playlistUrl, embedOrigin);
            var v1 = { 'User-Agent': UA, 'Referer': embedOrigin + '/' };
            var v2 = { 'User-Agent': UA, 'Referer': embedUrl || (cleanOrigin + '/') };
            var v3 = { 'User-Agent': UA, 'Referer': cleanOrigin + '/' };
            // Deduplicate identical Referer variants.
            var out = [], seen = {};
            var list = [v1, v2, v3];
            for (var i = 0; i < list.length; i++) {
                if (!seen[list[i]['Referer']]) { seen[list[i]['Referer']] = true; out.push(list[i]); }
            }
            return out;
        }

        var results = [];
        var seenUrls = {};
        function pushResult(url, quality, tag, prefixLabel, headers, audioLanguage) {
            if (!isSafeHttpUrl(url, true) || isPrivateHostUrl(url)) return;
            var pathOnly = String(url).split('?')[0].split('#')[0];
            if (url.indexOf('/embed/') !== -1 || /\/(?:watch|play)(\?|$|\/)/.test(pathOnly)) return;
            if (!/[a-zA-Z0-9_\-]/.test(url)) return;
            // Ensure ARVIO identifies this as HLS for ExoPlayer (MimeTypes.APPLICATION_M3U8).
            var u = url;
            var lu = u.toLowerCase();
            if (lu.indexOf('.m3u8') === -1 && lu.indexOf('/hls') === -1 && lu.indexOf('format=hls') === -1) {
                u = u.split('#')[0] + '#.m3u8';
            }
            if (seenUrls[u]) return;
            seenUrls[u] = true;
            var cleanHeaders = {};
            for (var k in headers) {
                if (Object.prototype.hasOwnProperty.call(headers, k) && /^[\x20-\x7E]+$/.test(String(headers[k]))) {
                    cleanHeaders[k] = String(headers[k]);
                }
            }
            var item = {
                name: prefixLabel,
                provider: prefixLabel,
                title: prefixLabel + (tag ? (' · ' + tag) : ''),
                url: u,
                quality: quality || 'Auto',
                type: 'hls',
                headers: cleanHeaders
            };
            // Keep every audio tag, not just the first one used for the display title.
            // This is metadata for ARVIO; the master URL remains the source of the actual tracks.
            if (audioLanguage) item.language = audioLanguage;
            results.push(item);
        }

        // -------------------------------------------------------------------
        // Path 2: Native StreamingCommunity site (verified tmdb_id match on
        // detail page, episode_id resolution on season page, /iframe/ -> vixcloud).
        // -------------------------------------------------------------------
        var scDeadline = includeVixSrc ? Math.min(deadline - 12000, startedAt + 32000) : (deadline - 1500);
        if (Date.now() < scDeadline - 4000) {
            try {
                var scHosts = [];
                if (scOverride) scHosts.push(scOverride);
                var fetchedHostsJson = false;
                async function loadChannelsJson() {
                    if (fetchedHostsJson) return null;
                    fetchedHostsJson = true;
                    var r = await reqText(CHANNELS_JSON, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
                    if (!r.ok) return null;
                    return safeJsonParse(r.text);
                }
                if (!scOverride) {
                    var ch = await loadChannelsJson();
                    var scFromJson = ch && ch.direct && ch.direct.streamingcommunity;
                    var normSc = normalizeOrigin(scFromJson);
                    if (normSc && normSc.toLowerCase().indexOf('streamingcommunity') !== -1) scHosts.push(normSc);
                    for (var fi = 0; fi < FALLBACK_SC_HOSTS.length; fi++) {
                        if (scHosts.indexOf(FALLBACK_SC_HOSTS[fi]) === -1) scHosts.push(FALLBACK_SC_HOSTS[fi]);
                    }
                }

                // Metadata for text search: prefer TMDB API when key is present, then VixSrc title hint.
                var meta = { query: '', titles: [], year: null };
                var tmdbKey = '';
                try { if (typeof TMDB_API_KEY !== 'undefined' && TMDB_API_KEY) tmdbKey = String(TMDB_API_KEY).trim(); } catch (e) {}
                if (tmdbKey && tmdbKey !== 'undefined' && tmdbKey !== 'null') {
                    var tmUrl = 'https://api.themoviedb.org/3/' + (isTv ? 'tv' : 'movie') + '/' + idClean +
                        '?api_key=' + encodeURIComponent(tmdbKey) + '&language=' + (prefLang === 'it' ? 'it-IT' : 'en-US');
                    var tmR = await reqText(tmUrl, { headers: { 'User-Agent': UA, 'Accept': 'application/json' }, useJar: false });
                    if (tmR.ok) {
                        var td = safeJsonParse(tmR.text);
                        if (td) {
                            var mtTitle = td.title || td.name || '';
                            var otTitle = td.original_title || td.original_name || '';
                            if (mtTitle) meta.titles.unshift(mtTitle);
                            if (otTitle && meta.titles.indexOf(otTitle) === -1) meta.titles.push(otTitle);
                            var d = td.release_date || td.first_air_date || '';
                            var y = parseInt(String(d).slice(0, 4), 10);
                            if (y > 1900) meta.year = y;
                        }
                    }
                }
                if (!meta.titles.length) {
                    // No usable TMDB API metadata: fetch title from public TMDB HTML page.
                    var pubR = await reqText('https://www.themoviedb.org/' + (isTv ? 'tv' : 'movie') + '/' + idClean + '?language=en',
                        { headers: { 'User-Agent': UA, 'Accept': 'text/html' } });
                    if (pubR.ok) {
                        var tmTitleM = /<title>([\s\S]*?)<\/title>/i.exec(pubR.text);
                        if (tmTitleM) {
                            var tRaw = decodeEntities(tmTitleM[1]).replace(/—.*The Movie Database.*$/i, '').trim();
                            var pyM = /\((\d{4})\)/.exec(tRaw);
                            var tClean = tRaw.replace(/\s*\(\d{4}\)\s*$/, '').trim();
                            if (tClean) meta.titles.push(tClean);
                            if (pyM) meta.year = parseInt(pyM[1], 10);
                        }
                    }
                }

                if (meta.titles.length) {
                    for (var shi = 0; shi < scHosts.length && Date.now() < scDeadline - 2500; shi++) {
                        var sh = scHosts[shi];
                        var foundMatch = null;
                        for (var ti = 0; ti < meta.titles.length && !foundMatch && Date.now() < scDeadline - 1800; ti++) {
                            var q = meta.titles[ti];
                            if (!q) continue;
                            var searchUrl = sh + '/' + prefLang + '/search?q=' + encodeURIComponent(q);
                            var sR = await reqText(searchUrl, {
                                headers: {
                                    'User-Agent': UA,
                                    'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
                                    'Referer': sh + '/' + prefLang
                                }
                            });
                            if (!sR.ok) continue;
                            var sPage = extractInertia(sR.text);
                            var titlesList = (sPage && sPage.props && sPage.props.titles) ? sPage.props.titles : [];
                            if (!Array.isArray(titlesList) && titlesList && Array.isArray(titlesList.data)) titlesList = titlesList.data;
                            if (!Array.isArray(titlesList) || !titlesList.length) continue;

                            meta.query = q;
                            var scored = [];
                            var seenIds = {};
                            for (var ci = 0; ci < titlesList.length; ci++) {
                                var cand = titlesList[ci];
                                if (!cand || cand.id == null || seenIds[cand.id]) continue;
                                seenIds[cand.id] = true;
                                var sc = scoreScCandidate(cand, meta, typeKey);
                                if (sc >= 45) scored.push({ score: sc, item: cand });
                            }
                            scored.sort(function (a, b) { return b.score - a.score; });

                            var toCheck = scored.slice(0, 4);
                            for (var di = 0; di < toCheck.length && !foundMatch; di++) {
                                if (Date.now() > scDeadline - 1500) break;
                                var itm = toCheck[di].item;
                                var pathId = scTitlePathId(itm.id, itm.slug);
                                var detailUrl = sh + '/' + prefLang + '/titles/' + pathId;
                                var dR = await reqText(detailUrl, { headers: { 'User-Agent': UA, 'Referer': searchUrl } });
                                if (!dR.ok) continue;
                                var dPage = extractInertia(dR.text);
                                var detail = (dPage && dPage.props && dPage.props.title) ? dPage.props.title : null;
                                if (!detail) continue;

                                var hasExactTmdb = false;
                                if (detail.tmdb_id != null && detail.tmdb_id !== '') {
                                    if (String(detail.tmdb_id) !== String(idClean)) continue;
                                    hasExactTmdb = true;
                                } else {
                                    var detailName = detail.name || itm.name || '';
                                    if (normTitle(detailName) !== normTitle(q)) continue;
                                    hasExactTmdb = true;
                                }
                                if (!hasExactTmdb) continue;
                                foundMatch = { detail: detail, cand: itm, titleId: detail.id || itm.id, slug: detail.slug || itm.slug || '', searchUrl: detailUrl, isSubIta: (itm.sub_ita === 1 || itm.sub_ita === true || detail.sub_ita === 1 || detail.sub_ita === true), version: dPage ? dPage.version : '' };
                            }
                        }

                        if (!foundMatch) continue;

                        var tId = foundMatch.titleId;
                        var foundPathId = scTitlePathId(tId, foundMatch.slug);
                        var iframeUrl = '';
                        var watchUrl = '';
                        if (typeKey === 'movie') {
                            iframeUrl = sh + '/' + prefLang + '/iframe/' + tId;
                            watchUrl = sh + '/' + prefLang + '/watch/' + tId;
                        } else {
                            var seasonUrl = sh + '/' + prefLang + '/titles/' + foundPathId + '/season-' + seasonNum;
                            var seR = await reqText(seasonUrl, {
                                headers: { 'User-Agent': UA, 'Referer': foundMatch.searchUrl, 'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8' }
                            });
                            var sePage = seR.ok ? extractInertia(seR.text) : null;
                            var loaded = (sePage && sePage.props && sePage.props.loadedSeason) ? sePage.props.loadedSeason : null;

                            if (!loaded && foundMatch.version && Date.now() < scDeadline - 1800) {
                                var seJsonR = await reqText(seasonUrl, {
                                    headers: {
                                        'User-Agent': UA,
                                        'Referer': foundMatch.searchUrl,
                                        'Accept': 'application/json, text/plain, */*',
                                        'X-Inertia': 'true',
                                        'X-Inertia-Version': String(foundMatch.version)
                                    }
                                });
                                if (seJsonR.ok) {
                                    var sj = safeJsonParse(seJsonR.text);
                                    if (sj && sj.props && sj.props.loadedSeason) loaded = sj.props.loadedSeason;
                                }
                            }

                            // StreamingCommunity can answer 200 with season 1 episodes when a season is missing!
                            if (!loaded) continue;
                            if (loaded.number != null && String(loaded.number) !== String(seasonNum)) {
                                console.warn('[StreamingCommunity] Season page returned season ' + loaded.number + ' instead of ' + seasonNum);
                                continue;
                            }
                            var eps = Array.isArray(loaded.episodes) ? loaded.episodes : [];
                            var matchedEp = null;
                            for (var ei = 0; ei < eps.length; ei++) {
                                var eNum = eps[ei] && eps[ei].number != null ? Number(eps[ei].number) : (ei + 1);
                                if (eNum === epNum) { matchedEp = eps[ei]; break; }
                            }
                            if (!matchedEp || matchedEp.id == null) {
                                console.warn('[StreamingCommunity] Episode S' + seasonNum + 'E' + epNum + ' not in season list');
                                continue;
                            }
                            var epId = matchedEp.id;
                            iframeUrl = sh + '/' + prefLang + '/iframe/' + tId + '?episode_id=' + encodeURIComponent(String(epId)) + '&next_episode=1';
                            watchUrl = sh + '/' + prefLang + '/watch/' + tId + '?e=' + encodeURIComponent(String(epId));
                        }

                        var ifR = await reqText(iframeUrl, {
                            headers: {
                                'User-Agent': UA,
                                'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
                                'Referer': watchUrl
                            }
                        });
                        if (!ifR.ok) continue;
                        var embedUrl = extractScEmbedUrl(ifR.text, iframeUrl, sh);
                        if (!embedUrl || !isSafeHttpUrl(embedUrl, true) || isPrivateHostUrl(embedUrl)) continue;

                        var embR = await reqText(embedUrl, {
                            headers: {
                                'User-Agent': UA,
                                'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
                                'Referer': iframeUrl
                            }
                        });
                        if (!embR.ok) {
                            embR = await reqText(embedUrl, {
                                headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*;q=0.8', 'Referer': sh + '/' }
                            });
                        }
                        if (!embR.ok && Date.now() < scDeadline - 2000) {
                            embR = await reqText(embedUrl, {
                                headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*;q=0.8', 'Referer': (originOf(embedUrl, '') || DEFAULT_SCWS) + '/' }
                            });
                        }
                        if (!embR.ok) continue;

                        var scInfo = parseMasterPlaylistInfo(embR.text);
                        var scPlaylist = buildPlaylistUrl(scInfo, embedUrl);
                        if (!scPlaylist) continue;

                        var scVariants = playlistHeadersVariants(scPlaylist, embedUrl, iframeUrl);
                        var scProbe = await probeM3u8(scPlaylist, scVariants, scDeadline);
                        if (!scProbe || !scProbe.m3u8) continue;
                        var scMInfo = parseM3u8Info(scProbe.m3u8, scInfo.canPlayFHD);
                        var tagSc = '';
                        if (scMInfo.audioTracks > 0) {
                            tagSc = scMInfo.audioTags.indexOf('ITA') !== -1 ? 'ITA' :
                                (scMInfo.subTags.indexOf('ITA') !== -1 ? 'Sub ITA' : (scMInfo.audioTags[0] || (prefLang === 'it' ? 'ITA' : 'ENG')));
                        } else {
                            tagSc = foundMatch.isSubIta ? 'Sub ITA' : (prefLang === 'it' ? 'ITA' : 'ENG');
                        }
                        var scPrefix = hasCamFlag(foundMatch.detail) ? 'StreamingCommunity CAM' : 'StreamingCommunity';
                        // Only explicit audio tags become language metadata. If the playlist
                        // has untagged tracks, the existing display fallback remains, but we do
                        // not turn the site's language preference into a false audio claim.
                        var scAudioLanguage = scMInfo.audioTags.join(', ');
                        pushResult(scPlaylist, hasCamFlag(foundMatch.detail) ? 'CAM' : scMInfo.quality, tagSc, scPrefix, scProbe.headers, scAudioLanguage);
                    }
                }
            } catch (e) {
                console.warn('[StreamingCommunity] Native site path failed: ' + (e && e.message ? String(e.message).slice(0, 80) : 'error'));
            }
        }

        // -------------------------------------------------------------------
        // VixSrc companion (vixsrc.to, VixCloud/VixSrc network): direct TMDB ID endpoint
        // used as an extra/alternative source when includeVixSrc is enabled.
        // -------------------------------------------------------------------
        if (includeVixSrc && Date.now() < deadline - 3500) {
            try {
                var vixHosts = [];
                var ovVix = normalizeOrigin(settings.vixsrcUrl || '');
                if (ovVix) vixHosts.push(ovVix);
                vixHosts.push(DEFAULT_VIXSRC);

                var vixAdded = 0;
                for (var vi = 0; vi < vixHosts.length && vixAdded < 2 && Date.now() < deadline - 2500; vi++) {
                    var vh = vixHosts[vi];
                    var pageUrl = isTv
                        ? (vh + '/tv/' + idClean + '/' + seasonNum + '/' + epNum + '?lang=' + prefLang)
                        : (vh + '/movie/' + idClean + '?lang=' + prefLang);
                    var apiUrl = isTv
                        ? (vh + '/api/tv/' + idClean + '/' + seasonNum + '/' + epNum + '?lang=' + prefLang)
                        : (vh + '/api/movie/' + idClean + '?lang=' + prefLang);

                    var apiRes = await reqText(apiUrl, {
                        headers: { 'User-Agent': UA, 'Accept': 'application/json, text/plain, */*', 'Referer': vh + '/', 'Origin': vh }
                    });
                    var targetUrl = '';
                    if (apiRes.ok) {
                        var aj = safeJsonParse(apiRes.text);
                        if (aj && typeof aj.src === 'string' && aj.src) {
                            var resolvedSrc = resolveRelativeUrl(vh, aj.src, apiUrl);
                            if (resolvedSrc && !isPrivateHostUrl(resolvedSrc) && originOf(resolvedSrc, '') === vh) {
                                targetUrl = resolvedSrc;
                            }
                        }
                    }
                    if (!targetUrl) targetUrl = pageUrl;

                    var wp = await reqText(targetUrl, {
                        headers: {
                            'User-Agent': UA,
                            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                            'Accept-Language': prefLang + '-' + prefLang.toUpperCase() + ',' + prefLang + ';q=0.9',
                            'Referer': vh + '/',
                            'Origin': vh
                        }
                    });
                    if (!wp.ok && wp.status === 403) {
                        // Some embed endpoints check referer strictly; retry with page referer.
                        wp = await reqText(targetUrl, {
                            headers: {
                                'User-Agent': UA,
                                'Accept': 'text/html,*/*;q=0.8',
                                'Referer': pageUrl,
                                'Origin': vh
                            }
                        });
                    }
                    if (!wp.ok) continue;

                    var wpHtml = wp.text;
                    var hasToken = /['"]token['"]\s*:\s*['"][A-Za-z0-9._~-]+['"]/.test(wpHtml) || /\btoken\s*:\s*['"][A-Za-z0-9._~-]+['"]/.test(wpHtml);
                    // Follow up to 2 nested iframes only if the first HTML had no token yet.
                    var hopUrl = targetUrl;
                    for (var hop = 0; !hasToken && hop < 2 && Date.now() < deadline - 2500; hop++) {
                        var im = /<iframe\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i.exec(wpHtml);
                        if (!im) break;
                        var nextUrl = resolveRelativeUrl(originOf(hopUrl, vh), im[1], hopUrl);
                        if (!isAllowedEmbedUrl(nextUrl) && originOf(nextUrl, '') !== vh) break;
                        var nr = await reqText(nextUrl, {
                            headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*;q=0.8', 'Referer': hopUrl }
                        });
                        if (!nr.ok) break;
                        wpHtml = nr.text;
                        hopUrl = nextUrl;
                        hasToken = /['"]token['"]\s*:\s*['"][A-Za-z0-9._~-]+['"]/.test(wpHtml) || /\btoken\s*:\s*['"][A-Za-z0-9._~-]+['"]/.test(wpHtml);
                    }

                    var info = parseMasterPlaylistInfo(wpHtml);
                    if (!info || !info.token) {
                        // Fallback plain token/url regexes like Stream4me vixsrc server
                        var urlOnly = decodeEscapedUrl((/['"]url['"]\s*:\s*['"]([^'"]*\/playlist\/[^'"]+)['"]/i.exec(wpHtml) || [])[1] || '');
                        var tOnly = (/['"]token['"]\s*:\s*['"]([A-Za-z0-9._~-]+)['"]/i.exec(wpHtml) || [])[1] || '';
                        if (urlOnly && tOnly) {
                            info = { rawUrl: urlOnly, token: tOnly, expires: '', paramPairs: [], canPlayFHD: false };
                            var expM = /['"]expires['"]\s*:\s*['"]?(\d+)/i.exec(wpHtml);
                            if (expM) info.expires = expM[1];
                            info.canPlayFHD = /["']?canPlayFHD["']?\s*[:=]\s*true/.test(wpHtml);
                        }
                    }
                    var playlistUrl = buildPlaylistUrl(info, hopUrl || targetUrl);
                    if (!playlistUrl) continue;

                    var variants = playlistHeadersVariants(playlistUrl, hopUrl || targetUrl, pageUrl);
                    var probed = await probeM3u8(playlistUrl, variants, deadline - 1000);
                    if (!probed || !probed.m3u8) continue;
                    var mInfo = parseM3u8Info(probed.m3u8, info.canPlayFHD);
                    var tag = '';
                    if (mInfo.audioTracks > 0) {
                        tag = mInfo.audioTags.indexOf('ITA') !== -1 ? 'ITA' : (mInfo.subTags.indexOf('ITA') !== -1 ? 'Sub ITA' : (mInfo.audioTags[0] || prefLang.toUpperCase()));
                    } else {
                        tag = prefLang === 'it' ? 'ITA' : 'ENG';
                    }
                    var audioLanguage = mInfo.audioTags.join(', ');
                    pushResult(playlistUrl, mInfo.quality, tag, 'VixSrc', probed.headers, audioLanguage);
                    vixAdded++;
                    break; // one VixSrc host succeeded
                }
            } catch (e) {
                console.warn('[StreamingCommunity] VixSrc path failed: ' + (e && e.message ? String(e.message).slice(0, 80) : 'error'));
            }
        }

        return results;
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports.getStreams = getStreams;
    }
    if (typeof globalThis !== 'undefined') {
        globalThis.getStreams = getStreams;
    }
})();
