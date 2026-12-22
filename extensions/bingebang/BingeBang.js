// BingeBang stream provider for ARVIO-Local (sideload build, plain getStreams contract).
// Standalone CommonJS script for QuickJS. Protocol reference: MIT fmhywebstremio (see README.md, LICENSE-MIT).
// @arvio-settings [{"key":"baseUrl","label":"Dominio BingeBang (opzionale)","type":"text","default":"","description":"Es. https://bingebang.sx — lascia vuoto per rilevamento automatico"},{"key":"maxServers","label":"Numero massimo di server da restituire","type":"integer","default":10,"description":"Quanti dei 10 server richiesti restituire al massimo (da 1 a 10)"},{"key":"deep_check","label":"Verifica playlist HLS (#EXTM3U)","type":"boolean","default":true,"description":"Controlla via HTTP che i link HLS risolvano davvero con #EXTM3U e usa per il player gli header che passano il controllo (gli MP4 diretti non vengono scaricati)"}]

(function () {
    'use strict';

    var DEFAULT_BASE = 'https://bingebang.sx';
    // Exact, case-sensitive server labels requested for bingebang.sx (no other servers, no renamed equivalents).
    var WANTED_LABELS = ['Sirius', 'Markab', 'Yildun', 'Vega', 'Canopus', 'Regulus', 'Wezen', 'Mira', 'Botein', 'Aldebaran'];
    var GATEWAY_URL = 'https://bingebang.club/';
    var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
    var ENVELOPE_SEED = '9e2b7c41a0f6d85b3c1e7a94f25d0b86';
    var BUDGET_MS = 42000;

    var K256 = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ];

    function rotr(x, n) {
        return (x >>> n) | (x << (32 - n));
    }

    function putWord(bytes, offset, value) {
        bytes[offset] = (value >>> 24) & 255;
        bytes[offset + 1] = (value >>> 16) & 255;
        bytes[offset + 2] = (value >>> 8) & 255;
        bytes[offset + 3] = value & 255;
    }

    function sha256(bytes) {
        var len = bytes.length;
        var padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
        var h = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
        var w = new Int32Array(64);
        var out = new Uint8Array(32);
        var off, i, p, s0, s1, a, b, c, d, e, f, g, t1, t2, h7;

        for (i = 0; i < len; i++) padded[i] = bytes[i] & 255;
        padded[len] = 0x80;
        putWord(padded, padded.length - 8, Math.floor((len * 8) / 4294967296));
        putWord(padded, padded.length - 4, (len * 8) >>> 0);

        for (off = 0; off < padded.length; off += 64) {
            for (i = 0; i < 16; i++) {
                p = off + i * 4;
                w[i] = (padded[p] << 24) | (padded[p + 1] << 16) | (padded[p + 2] << 8) | padded[p + 3];
            }
            for (i = 16; i < 64; i++) {
                s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
                s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
                w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
            }
            a = h[0]; b = h[1]; c = h[2]; d = h[3];
            e = h[4]; f = h[5]; g = h[6]; h7 = h[7];
            for (i = 0; i < 64; i++) {
                t1 = (h7 + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) | 0;
                t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
                h7 = g; g = f; f = e; e = (d + t1) | 0;
                d = c; c = b; b = a; a = (t1 + t2) | 0;
            }
            h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0;
            h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
            h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0;
            h[6] = (h[6] + g) | 0; h[7] = (h[7] + h7) | 0;
        }
        for (i = 0; i < 8; i++) putWord(out, i * 4, h[i]);
        return out;
    }

    function utf8Bytes(str) {
        var out = [];
        var text = String(str);
        var i, code, next;
        for (i = 0; i < text.length; i++) {
            code = text.charCodeAt(i);
            if (code >= 0xd800 && code < 0xdc00 && i + 1 < text.length) {
                next = text.charCodeAt(i + 1);
                if (next >= 0xdc00 && next < 0xe000) {
                    code = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
                    i++;
                }
            }
            if (code < 0x80) out.push(code);
            else if (code < 0x800) out.push(0xc0 | (code >> 6), 0x80 | (code & 63));
            else if (code < 0x10000) out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
            else out.push(0xf0 | (code >> 18), 0x80 | ((code >> 12) & 63), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
        }
        return out;
    }

    function utf8String(bytes) {
        var escaped = '';
        var raw = '';
        var i, hex;
        for (i = 0; i < bytes.length; i++) {
            hex = (bytes[i] & 255).toString(16);
            escaped += '%' + (hex.length < 2 ? '0' + hex : hex);
            raw += String.fromCharCode(bytes[i] & 255);
        }
        try {
            return decodeURIComponent(escaped).replace(/^\uFEFF/, '');
        } catch (e) {
            return raw;
        }
    }

    var B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

    function base64Decode(value) {
        var text = String(value || '').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
        var out = [];
        var buffer = 0;
        var bits = 0;
        for (var i = 0; i < text.length; i++) {
            var idx = B64_CHARS.indexOf(text.charAt(i));
            if (idx < 0) continue;
            buffer = (buffer << 6) | idx;
            bits += 6;
            if (bits >= 8) {
                bits -= 8;
                out.push((buffer >> bits) & 255);
            }
            buffer &= (1 << bits) - 1;
        }
        return out;
    }

    function decryptEnvelope(enc, ticket) {
        try {
            var raw = base64Decode(enc);
            if (raw.length <= 16) return '';
            var key = sha256(utf8Bytes(ENVELOPE_SEED + ticket));
            var block = new Uint8Array(52);
            block.set(key, 0);
            block.set(raw.slice(0, 16), 32);
            var out = new Uint8Array(raw.length - 16);
            var counter = 0;
            for (var pos = 16; pos < raw.length; pos += 32, counter++) {
                putWord(block, 48, counter);
                var stream = sha256(block);
                for (var j = 0; j < 32 && pos + j < raw.length; j++) {
                    out[pos + j - 16] = (raw[pos + j] & 255) ^ stream[j];
                }
            }
            return utf8String(out);
        } catch (e) {
            return '';
        }
    }

    function safeJsonParse(text) {
        try {
            return JSON.parse(text);
        } catch (e) {
            return null;
        }
    }

    // Handles plain JSON responses as well as {"enc":"..."} envelopes.
    function parsePlayerPayload(body, ticket) {
        if (typeof body !== 'string' || !body) return null;
        var trimmed = body.replace(/^\s+|\s+$/g, '');
        var obj = safeJsonParse(trimmed);
        if (obj !== null) {
            if (obj && typeof obj === 'object' && typeof obj.enc === 'string') {
                var dec = decryptEnvelope(obj.enc, ticket);
                return safeJsonParse(dec);
            }
            return obj;
        }
        var m = /"enc"\s*:\s*"([^"]+)"/.exec(trimmed);
        if (m) {
            var dec2 = decryptEnvelope(m[1], ticket);
            return safeJsonParse(dec2);
        }
        return null;
    }

    function readXorConfig(html) {
        if (!html) return null;
        var m = /k\s*=\s*\[([0-9,\s]+)\]\s*,\s*d\s*=\s*\[([0-9,\s]+)\]/.exec(html) ||
            /k\s*=\s*\[([0-9,\s]+)\][\s\S]{0,200}?d\s*=\s*\[([0-9,\s]+)\]/.exec(html);
        if (!m) return null;
        var key = m[1].split(',').map(function (x) { return parseInt(x, 10); });
        var data = m[2].split(',').map(function (x) { return parseInt(x, 10); });
        if (!key.length || !data.length) return null;
        var bytes = [];
        for (var i = 0; i < data.length; i++) {
            bytes.push((data[i] ^ key[i % key.length]) & 255);
        }
        return utf8String(bytes);
    }

    function pickTicketFromHtml(html) {
        if (!html) return '';
        var cleaned = html.replace(/<script\b[^>]*data-download-config[^>]*>[\s\S]*?<\/script>/gi, '');
        var meta = /<meta[^>]+name=["'](?:x-)?bb-ticket["'][^>]+content=["']([^"']+)["']/i.exec(cleaned) ||
            /<meta[^>]+content=["']([^"']+)["'][^>]+name=["'](?:x-)?bb-ticket["']/i.exec(cleaned);
        if (meta) return meta[1];
        var m = /["'](?:x-bb-ticket|bb-ticket|bbTicket|playerTicket)["']\s*:\s*["']([A-Za-z0-9._~+/=-]{8,1024})["']/i.exec(cleaned) ||
            /\bticket\s*:\s*["']([^"']{6,1024})["']/i.exec(cleaned) ||
            /["']ticket["']\s*:\s*["']([^"']{6,1024})["']/i.exec(cleaned) ||
            /data-(?:bb-ticket|ticket)=["']([^"']+)["']/i.exec(cleaned);
        return m ? m[1] : '';
    }

    function readPlayerConfig(html) {
        var decoded = readXorConfig(html);
        var ticket = '';
        var mediaType = '';
        var season = null;
        var episode = null;
        var sourcesUrl = '';
        if (decoded) {
            var tm = /["']?ticket["']?\s*:\s*["']([^"']+)["']/.exec(decoded);
            if (tm) ticket = tm[1];
            var mm = /["']?mediaType["']?\s*:\s*["']([^"']+)["']/.exec(decoded);
            if (mm) mediaType = mm[1];
            var sm = /["']?season["']?\s*:\s*(\d+)/.exec(decoded);
            var em = /["']?episode["']?\s*:\s*(\d+)/.exec(decoded);
            if (sm) season = parseInt(sm[1], 10);
            if (em) episode = parseInt(em[1], 10);
            var su = /["']?sourcesUrl["']?\s*:\s*["']([^"']+)["']/.exec(decoded);
            if (su) sourcesUrl = su[1];
        }
        if (!ticket) ticket = pickTicketFromHtml(html);
        return {
            ticket: ticket,
            mediaType: mediaType,
            season: season,
            episode: episode,
            sourcesUrl: sourcesUrl
        };
    }

    function isTurnstile(res, html) {
        var headers = (res && res.headers && typeof res.headers.get === 'function') ? res.headers : null;
        var mitigated = headers ? String(headers.get('cf-mitigated') || '') : '';
        if (mitigated.toLowerCase() === 'challenge') return true;
        var body = typeof html === 'string' ? html : '';
        var low = body.toLowerCase();
        if ((res && (res.status === 403 || res.status === 503)) &&
            (low.indexOf('cloudflare') !== -1 || low.indexOf('turnstile') !== -1 || low.indexOf('just a moment') !== -1)) {
            return true;
        }
        return (
            body.indexOf('challenges.cloudflare.com/turnstile') !== -1 ||
            body.indexOf('Quick check before you watch') !== -1 ||
            body.indexOf('cdn-cgi/challenge-platform') !== -1 ||
            body.indexOf('Just a moment...') !== -1 ||
            body.indexOf('cf_chl_opt') !== -1 ||
            body.indexOf('cf-turnstile') !== -1 ||
            body.indexOf('/api/player/gate') !== -1
        );
    }

    function normTitle(value) {
        return String(value || '')
            .toLowerCase()
            .replace(/[àáâãäå]/g, 'a')
            .replace(/[èéêë]/g, 'e')
            .replace(/[ìíîï]/g, 'i')
            .replace(/[òóôõö]/g, 'o')
            .replace(/[ùúûü]/g, 'u')
            .replace(/&/g, ' and ')
            .replace(/[^a-z0-9]+/g, ' ')
            .replace(/^\s+|\s+$/g, '');
    }

    function stripArticle(value) {
        return value.replace(/^(the|a|an)\s+/, '');
    }

    function decodeEntities(s) {
        return String(s || '')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&#x27;/g, "'")
            .replace(/&apos;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&amp;/g, '&');
    }

    function normalizeBase(raw) {
        if (!raw || typeof raw !== 'string') return '';
        var m = /^(https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?)/i.exec(raw.trim());
        return m ? m[1] : '';
    }

    function originOf(rawUrl, fallbackOrigin) {
        var m = /^(https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?)/i.exec(String(rawUrl || ''));
        return m ? m[1] : fallbackOrigin;
    }

    function isAsciiPrintable(text) {
        return /^[\x20-\x7E]+$/.test(text);
    }

    var DISALLOWED_EXT = /\.(?:ts|m4s|mp3|aac|js|mjs|css|html?|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|vtt|srt|ass|json)(?:$|\?|#)/i;

    function looksLikeMediaUrl(u) {
        if (typeof u !== 'string' || !/^https?:\/\//i.test(u)) return false;
        if (DISALLOWED_EXT.test(u)) return false;
        if (/(?:doubleclick|googlesyndication|googletagmanager|popads|exoclick|bingeapi\.)/i.test(u)) return false;
        if (/^https?:\/\/(?:localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.)/i.test(u)) return false;
        var pathOnly = u.split('?')[0].split('#')[0];
        if (/\/(?:watch|embed|play|iframe)(?:\/|$)/i.test(pathOnly)) return false;
        return true;
    }

    function isPagePlayUrl(u, base) {
        return u.indexOf(base + '/movie/play') === 0 || u.indexOf(base + '/tv/play') === 0 ||
            u.indexOf(base + '/play/') === 0 || u.indexOf(base + '/embed') === 0;
    }

    function stripHash(u) {
        var i = u.indexOf('#');
        return i === -1 ? u : u.slice(0, i);
    }

    function normalizeQuality(q, typeHint) {
        var s = String(q || '').toLowerCase();
        if (s.indexOf('4k') !== -1 || s.indexOf('2160') !== -1 || s.indexOf('ultra') !== -1) return '2160p';
        if (s.indexOf('1080') !== -1 || s.indexOf('full') !== -1) return '1080p';
        if (s.indexOf('720') !== -1) return '720p';
        if (s.indexOf('480') !== -1 || s.indexOf('sd') === 0) return '480p';
        if (s.indexOf('hd') !== -1) return '720p';
        return typeHint === 'hls' ? 'Auto' : 'Auto';
    }

    function qualityFromM3u8(text) {
        var best = 0;
        var re = /RESOLUTION\s*=\s*(\d+)\s*x\s*(\d+)/ig;
        var m;
        while ((m = re.exec(String(text || ''))) !== null) {
            var w = parseInt(m[1], 10);
            if (w > best) best = w;
        }
        if (best >= 3400) return '2160p';
        if (best >= 2400) return '1440p';
        if (best >= 1700) return '1080p';
        if (best >= 1150) return '720p';
        if (best >= 800) return '480p';
        return '';
    }

    // Scrape candidate title and year from an /explore HTML link.
    function candidatesFromExploreHtml(html, base, isTv) {
        var out = [];
        var re = /<a\b([^>]*?)href=["']((?:https?:\/\/[^"']*)?\/(?:movie|tv)\/watch\/[^"']+)["']([^>]*)>([\s\S]*?)<\/a>/gi;
        var m;
        while ((m = re.exec(html)) !== null) {
            var kind = (m[1] + m[2] + m[3]).indexOf('/tv/watch/') !== -1 ? 'tv' : 'movie';
            if ((isTv ? 'tv' : 'movie') !== kind) continue;
            var watchPath = m[2];
            var absWatch = watchPath.indexOf('http') === 0 ? watchPath : base + (watchPath.charAt(0) === '/' ? '' : '/') + watchPath;
            // Keep same origin (or path-only) on the active BingeBang host.
            absWatch = base + absWatch.slice(absWatch.indexOf('/movie/watch/') !== -1 ? absWatch.indexOf('/movie/watch/') : absWatch.indexOf('/tv/watch/'));
            var inner = m[4].replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<style\b[\s\S]*?<\/style>/gi, '');
            var titleAttr = /title\s*=\s*["']([^"']{2,160})["']/i.exec(m[1] + ' ' + m[3]);
            var headMatch = /<(?:h[1-6]|strong|b)[^>]*>([\s\S]*?)<\/(?:h[1-6]|strong|b)>/i.exec(inner);
            var altMatch = /<img[^>]+alt\s*=\s*["']([^"']+)["'][^>]*>/i.exec(inner);
            var blockText = decodeEntities(inner.replace(/<\/(?:div|span|p|h[1-6]|strong|b)>/gi, ' · ').replace(/<[^>]*>/g, ' '))
                .replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '');
            var candidatesText = [];
            if (headMatch) candidatesText.push(decodeEntities(headMatch[1].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, ''));
            if (titleAttr) candidatesText.push(decodeEntities(titleAttr[1]));
            if (altMatch) candidatesText.push(decodeEntities(altMatch[1]).replace(/\s+(?:poster|locandina|cover)\s*$/i, ''));
            candidatesText.push(blockText);

            var ym = /\b(19\d{2}|20\d{2})\b/.exec(blockText) || /-(19\d{2}|20\d{2})-/.exec(watchPath);
            var year = ym ? parseInt(ym[1], 10) : null;
            var playPath = absWatch.replace('/watch/', '/play/').slice(base.length);
            var added = {};
            for (var ci2 = 0; ci2 < candidatesText.length; ci2++) {
                var cleanTitle = String(candidatesText[ci2] || '').trim();
                if (!cleanTitle) continue;
                cleanTitle = cleanTitle.split(/\s+[·•|]\s+/)[0].replace(/\s+-\s*$/, '').trim();
                if (year && cleanTitle.indexOf(String(year)) !== -1 && cleanTitle.length > String(year).length + 1) {
                    cleanTitle = cleanTitle.slice(0, cleanTitle.indexOf(String(year))).trim();
                }
                if (cleanTitle.length > 1 && cleanTitle.length < 120 && !added[cleanTitle]) {
                    added[cleanTitle] = true;
                    out.push({ playPath: playPath, title: cleanTitle, year: year, media_type: kind });
                }
            }
            // Slug fallback: /movie/watch/inception-2010-uyknsn -> "inception" (year 2010)
            var slugM = /\/(?:movie|tv)\/watch\/([a-z0-9][a-z0-9-]{1,100})-([a-z0-9]{5,7})\/?(?:[?#]|$)/i.exec(watchPath);
            if (slugM) {
                var slugYearM = /-(19\d{2}|20\d{2})$/.exec(slugM[1]);
                var slugTitlePart = slugYearM ? slugM[1].slice(0, slugYearM.index) : slugM[1];
                var slugTitle = decodeURIComponent(slugTitlePart.replace(/-/g, ' '));
                if (slugTitle.length > 1 && !added[slugTitle]) {
                    out.push({
                        playPath: playPath,
                        title: slugTitle,
                        year: slugYearM ? parseInt(slugYearM[1], 10) : year,
                        media_type: kind
                    });
                }
            }
        }
        return out;
    }

    function scoreItem(item, meta, isTv, typeKey) {
        if (!item || typeof item !== 'object') return -999;
        var mt = String(item.media_type || '').toLowerCase();
        if (mt === 'tv' || mt === 'series' || mt === 'show') mt = 'tv';
        if (mt === 'movie' || mt === 'film') mt = 'movie';
        if (mt && mt !== typeKey) return -999;

        var path = String(item.play_url || item.url || '');
        if (!isTv && path.indexOf('/tv/') !== -1) return -999;
        if (isTv && path.indexOf('/movie/') !== -1) return -999;

        var title = String(item.title || item.name || '');
        if (!title) return -999;

        var score = 0;
        // Only the explicit tmdb_id field is a TMDB id; item.id is BingeBang's internal id.
        if (item.tmdb_id != null && String(item.tmdb_id) === String(meta.id)) {
            score += 10000;
        }
        var nt = normTitle(title);
        var wantedList = [];
        for (var i = 0; i < meta.titles.length; i++) wantedList.push(normTitle(meta.titles[i]));
        var exact = wantedList.indexOf(nt) !== -1;
        var exactLoose = false;
        if (!exact) {
            for (var j = 0; j < wantedList.length; j++) {
                if (stripArticle(nt) === stripArticle(wantedList[j])) { exactLoose = true; break; }
            }
        }
        if (exact) score += 200;
        else if (exactLoose) score += 160;
        else return -999;

        var itemYear = typeof item.year === 'number' ? item.year : parseInt(item.year, 10) || null;
        if (meta.year && itemYear) {
            var diff = Math.abs(meta.year - itemYear);
            var allowed = isTv ? 2 : 1;
            if (diff <= allowed) score += 40 - diff * 5;
            else score -= 500;
        }
        if (isTv && typeof item.number_of_seasons === 'number' && meta.season > 0 && meta.season <= item.number_of_seasons) {
            score += 15;
        }
        return score;
    }

    async function getStreams(tmdbId, mediaType, season, episode) {
        var startedAt = Date.now();
        var deadline = startedAt + BUDGET_MS;
        var typeKey = String(mediaType || '').toLowerCase();
        var isTv = (typeKey === 'tv' || typeKey === 'series' || typeKey === 'show');
        if (!isTv && typeKey !== 'movie') return [];
        var idClean = String(tmdbId == null ? '' : tmdbId).trim();
        if (!/^\d+$/.test(idClean)) return [];

        var seasonNum = season != null && isFinite(Number(season)) ? parseInt(Number(season), 10) : 1;
        var epNum = episode != null && isFinite(Number(episode)) ? parseInt(Number(episode), 10) : 1;
        if (isTv && (seasonNum < 0 || epNum < 1)) return [];

        var settings = (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS : {};
        var maxServers = parseInt(settings.maxServers, 10);
        if (!(maxServers >= 1)) maxServers = 10;
        if (maxServers > 10) maxServers = 10;
        var deepCheck = !(settings.deep_check === false || settings.deep_check === 'false' || settings.deep_check === 0 || settings.deep_check === '0');

        var jars = {}; // origin -> {name: value}, per invocation only (bridge has no CookieJar)
        var bases = [];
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
            var names = Object.keys(map);
            if (!names.length) return '';
            return names.map(function (n) { return n + '=' + map[n]; }).join('; ');
        }

        async function bbFetch(url, options) {
            var opts = options || {};
            var headers = {};
            var srcH = opts.headers || {};
            for (var k in srcH) {
                if (Object.prototype.hasOwnProperty.call(srcH, k)) headers[k] = srcH[k];
            }
            var reqUrl = String(url);
            var reqOrigin = originOf(reqUrl, '');
            // Send jar cookies to BingeBang origins only.
            if (reqOrigin && bases.some(function (b) { return b === reqOrigin; })) {
                var c = cookieHeaderFor(reqOrigin);
                if (c && !headers['Cookie']) headers['Cookie'] = c;
            }
            var fetchOpts = {
                method: opts.method || 'GET',
                headers: headers
            };
            if (opts.body != null && fetchOpts.method !== 'GET') fetchOpts.body = String(opts.body);
            var res = null;
            try {
                res = await fetch(reqUrl, fetchOpts);
            } catch (e) {
                return { status: 0, ok: false, text: function () { return Promise.resolve(''); }, headers: null, url: reqUrl };
            }
            absorbCookies(reqOrigin, res);
            var text = '';
            if (res && typeof res.text === 'function') {
                try { text = await res.text(); } catch (e) { text = ''; }
            }
            return {
                status: res && typeof res.status === 'number' ? res.status : 0,
                ok: !!(res && (res.ok || (res.status >= 200 && res.status < 300))),
                text: function () { return Promise.resolve(text); },
                headers: res ? res.headers : null,
                url: res && res.url ? res.url : reqUrl
            };
        }

        var overrideBase = normalizeBase(settings.baseUrl);
        if (overrideBase) bases.push(overrideBase);

        // Discover official domain from gateway when no explicit override; fall back to bingebang.sx.
        var candidatesBase = [];
        if (bases.length) candidatesBase.push(bases[0]);
        if (bases.indexOf(DEFAULT_BASE) === -1 && candidatesBase.indexOf(DEFAULT_BASE) === -1 &&
            Date.now() < deadline - 30000) {
            try {
                var gRes = await bbFetch(GATEWAY_URL, {
                    headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*' }
                });
                if (gRes.ok) {
                    var gh = await gRes.text();
                    var lm = gh.match(/https?:\/\/(?:www\.)?bingebang\.[a-z]{2,8}\b/gi) || [];
                    for (var li = 0; li < lm.length; li++) {
                        var nb = normalizeBase(lm[li]);
                        if (!nb || nb === normalizeBase(GATEWAY_URL)) continue;
                        if (candidatesBase.indexOf(nb) === -1) candidatesBase.push(nb);
                        break;
                    }
                }
            } catch (e) {}
        }
        if (candidatesBase.indexOf(DEFAULT_BASE) === -1) candidatesBase.push(DEFAULT_BASE);
        bases = candidatesBase.slice(0, 2);

        // 1) TMDB metadata (API when key exists, public HTML page fallback).
        var meta = { id: idClean, titles: [], year: null, season: seasonNum };
        var tmdbKey = '';
        try {
            if (typeof TMDB_API_KEY !== 'undefined' && TMDB_API_KEY) {
                tmdbKey = String(TMDB_API_KEY).trim();
            }
        } catch (e) {}
        if (tmdbKey && tmdbKey !== 'null' && tmdbKey !== 'undefined') {
            try {
                var tmUrl = 'https://api.themoviedb.org/3/' + (isTv ? 'tv' : 'movie') + '/' + idClean +
                    '?api_key=' + encodeURIComponent(tmdbKey) + '&language=en-US';
                var tmRes = await bbFetch(tmUrl, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
                if (tmRes.status >= 200 && tmRes.status < 300) {
                    var td = safeJsonParse(await tmRes.text());
                    if (td) {
                        var mainT = td.title || td.name || '';
                        var origT = td.original_title || td.original_name || '';
                        if (mainT) meta.titles.push(mainT);
                        if (origT && meta.titles.indexOf(origT) === -1) meta.titles.push(origT);
                        var dstr = td.release_date || td.first_air_date || '';
                        var ynum = parseInt(String(dstr).slice(0, 4), 10);
                        if (ynum > 1900) meta.year = ynum;
                    }
                }
            } catch (e) {}
        }
        if (!meta.titles.length && Date.now() < deadline - 5000) {
            try {
                var pubUrl = 'https://www.themoviedb.org/' + (isTv ? 'tv' : 'movie') + '/' + idClean + '?language=en';
                var pubRes = await bbFetch(pubUrl, { headers: { 'User-Agent': UA, 'Accept': 'text/html' } });
                if (pubRes.ok) {
                    var ph = await pubRes.text();
                    var tMatch = /<title>([\s\S]*?)<\/title>/i.exec(ph);
                    if (tMatch) {
                        var rawTitle = decodeEntities(tMatch[1]).replace(/—.*The Movie Database.*$/i, '').replace(/\s+/g, ' ').trim();
                        var py = /\((\d{4})\)/.exec(rawTitle);
                        var ptitle = rawTitle.replace(/\s*\(\d{4}\)\s*$/, '').trim();
                        if (ptitle) meta.titles.push(ptitle);
                        if (py) meta.year = parseInt(py[1], 10);
                    }
                }
            } catch (e) {}
        }
        if (!meta.titles.length) {
            console.warn('[BingeBang] Unable to resolve title metadata for TMDB ' + idClean);
            return [];
        }

        // Helper: page-level headers
        function pageHeaders(referer, base) {
            return {
                'User-Agent': UA,
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
                'Referer': referer || (base + '/')
            };
        }

        // Try searching on each candidate base until matches found.
        var chosen = null; // { base, playUrl }
        for (var bi = 0; bi < bases.length && !chosen; bi++) {
            var base = bases[bi];
            if (bases.indexOf(base) === -1) bases.push(base);
            if (Date.now() > deadline - 15000) break;
            var baseItems = null;
            var queries = meta.titles.slice(0, 2);

            for (var qi = 0; qi < queries.length && !chosen; qi++) {
                var q = queries[qi];
                if (!q) continue;
                var apiPaths = [
                    base + '/api/search/' + (isTv ? 'tv' : 'movie') + '?query=' + encodeURIComponent(q) + '&page=1',
                    base + '/api/search/multi?query=' + encodeURIComponent(q)
                ];
                var gotItems = null;
                for (var pi = 0; pi < apiPaths.length && gotItems === null; pi++) {
                    var r = await bbFetch(apiPaths[pi], {
                        headers: {
                            'User-Agent': UA,
                            'Accept': 'application/json, text/plain, */*',
                            'Referer': base + '/explore?type=' + (isTv ? 'tv' : 'movie') + '&q=' + encodeURIComponent(q)
                        }
                    });
                    if (r.ok) {
                        var j = safeJsonParse(await r.text());
                        if (j && Array.isArray(j.results)) gotItems = j.results;
                        else if (j && Array.isArray(j.data)) gotItems = j.data;
                        else if (Array.isArray(j)) gotItems = j;
                    }
                }

                if (gotItems !== null) {
                    // API responded with a valid list (possibly empty).
                    var scored = [];
                    for (var si = 0; si < gotItems.length; si++) {
                        var it = gotItems[si];
                        if (!it || (!it.url && !it.play_url)) continue;
                        var sc = scoreItem(it, meta, isTv, isTv ? 'tv' : 'movie');
                        if (sc >= 140) {
                            var rawP = it.play_url || it.url;
                            var pPath = String(rawP);
                            var idxSlash = pPath.indexOf('/movie/');
                            if (idxSlash === -1) idxSlash = pPath.indexOf('/tv/');
                            if (idxSlash >= 0) pPath = pPath.slice(idxSlash);
                            if (pPath.indexOf('/play/') === -1) pPath = pPath.replace('/watch/', '/play/');
                            if (isTv) {
                                pPath = pPath.replace(/\/+$/, '') + '/' + seasonNum + '/' + epNum;
                            }
                            scored.push({ score: sc, playUrl: base + pPath });
                        }
                    }
                    scored.sort(function (a, b) { return b.score - a.score; });
                    if (scored.length) {
                        chosen = { base: base, urls: scored.slice(0, 2).map(function (x) { return x.playUrl; }) };
                        break;
                    }
                } else {
                    // API unavailable/blocked: use server-rendered /explore search page (works without token).
                    var exUrl = base + '/explore?type=' + (isTv ? 'tv' : 'movie') + '&q=' + encodeURIComponent(q);
                    var exR = await bbFetch(exUrl, { headers: pageHeaders(exUrl, base) });
                    var exHtml = await exR.text();
                    if (exR.ok && !isTurnstile(exR, exHtml)) {
                        var cands = candidatesFromExploreHtml(exHtml, base, isTv);
                        var sc2 = [];
                        for (var ci = 0; ci < cands.length; ci++) {
                            var itemC = {
                                title: cands[ci].title,
                                year: cands[ci].year,
                                media_type: cands[ci].media_type,
                                url: cands[ci].playPath.replace('/play/', '/watch/')
                            };
                            var s2 = scoreItem(itemC, meta, isTv, isTv ? 'tv' : 'movie');
                            if (s2 >= 140) sc2.push({ score: s2, playUrl: base + cands[ci].playPath });
                        }
                        // Deduplicate by playUrl
                        var uniq = {};
                        var list2 = [];
                        for (var ui = 0; ui < sc2.length; ui++) {
                            var pu = sc2[ui].playUrl;
                            if (!uniq[pu]) { uniq[pu] = true; list2.push(pu); }
                        }
                        if (list2.length) {
                            chosen = { base: base, urls: list2.slice(0, 2) };
                            break;
                        }
                    }
                }
            }
        }

        if (!chosen) {
            console.warn('[BingeBang] No matching title found on BingeBang for TMDB ' + idClean);
            return [];
        }

        base = chosen.base;
        if (bases.indexOf(base) === -1) bases.push(base);
        var playUrl = '';
        var playHtml = '';
        var cfg = null;

        for (var pu = 0; pu < chosen.urls.length; pu++) {
            if (Date.now() > deadline - 10000) break;
            var pUrl = chosen.urls[pu];
            var pRes = await bbFetch(pUrl, { headers: pageHeaders(base + '/', base) });
            var pHtml = await pRes.text();
            if (isTurnstile(pRes, pHtml)) {
                // A challenge can be intermittent or limited to one play URL. Do not
                // abandon the other matching candidates.
                console.warn('[BingeBang] Player page gated by Cloudflare/Turnstile check (HTTP ' + pRes.status + '); trying another candidate');
                continue;
            }
            if (!pRes.ok) continue;
            var c = readPlayerConfig(pHtml);
            if (!c.ticket) continue;
            if (c.mediaType) {
                if (isTv) {
                    if (c.mediaType !== 'episode' && c.mediaType !== 'tv') continue;
                } else if (c.mediaType !== 'movie') continue;
            }
            if (isTv) {
                if (c.season !== null && c.season !== seasonNum) continue;
                if (c.episode !== null && c.episode !== epNum) continue;
            }
            playUrl = pUrl;
            playHtml = pHtml;
            cfg = c;
            break;
        }

        if (!cfg || !playUrl) {
            console.warn('[BingeBang] No play page with matching media type / episode');
            return [];
        }

        function playerHeaders(accept) {
            return {
                'User-Agent': UA,
                'Accept': accept || 'application/json, text/plain, */*',
                'Referer': playUrl,
                'Origin': base,
                'X-BB-Player': '1',
                'X-BB-Ticket': cfg.ticket
            };
        }

        // Best-effort player environment bootstrap (mirrors browser client).
        if (Date.now() < deadline - 12000) {
            await bbFetch(base + '/api/player/env', {
                method: 'POST',
                headers: {
                    'User-Agent': UA,
                    'Content-Type': 'application/json',
                    'Accept': '*/*',
                    'Origin': base,
                    'Referer': playUrl
                },
                body: '{"k":"b"}'
            });
        }

        var sourcesPath = (cfg.sourcesUrl && cfg.sourcesUrl.charAt(0) === '/' && cfg.sourcesUrl.charAt(1) !== '/')
            ? cfg.sourcesUrl : '/api/player/sources';
        var sRes = await bbFetch(base + sourcesPath, { headers: playerHeaders() });
        var sBody = await sRes.text();
        if (isTurnstile(sRes, sBody)) {
            console.warn('[BingeBang] /api/player/sources gated by Cloudflare/Turnstile check (HTTP ' + sRes.status + ')');
            return [];
        }
        if (!sRes.ok) {
            console.warn('[BingeBang] /api/player/sources failed with HTTP ' + sRes.status);
            return [];
        }
        var sPayload = parsePlayerPayload(sBody, cfg.ticket);
        var rawServers = [];
        if (Array.isArray(sPayload)) rawServers = sPayload;
        else if (sPayload && typeof sPayload === 'object') {
            if (Array.isArray(sPayload.servers)) rawServers = sPayload.servers;
            else if (Array.isArray(sPayload.sources)) rawServers = sPayload.sources;
            else if (Array.isArray(sPayload.data)) rawServers = sPayload.data;
        }

        // Page-level f / fn fallbacks (seen in BingeBang player pages).
        function pickParam(name) {
            var m = new RegExp('["\']' + name + '["\']\\s*[:=]\\s*["\']([^"\']+)["\']', 'i').exec(playHtml) ||
                new RegExp('\\b' + name + '=([^&"\'\\s]+)', 'i').exec(playHtml);
            if (!m) return '';
            try { return decodeURIComponent(m[1]); } catch (e) { return m[1]; }
        }
        var pageF = pickParam('f');
        var pageFn = pickParam('fn');

        // Keep only the exact 10 requested labels (case-sensitive); never synthesize labels like "Server N".
        var servers = [];
        var foundLabels = [];
        var receivedLabels = [];
        for (var ri = 0; ri < rawServers.length; ri++) {
            var sr = rawServers[ri];
            if (typeof sr === 'string') sr = { label: sr, src: sr };
            if (!sr || typeof sr !== 'object') continue;
            if (sr.disabled || sr.active === false) continue;
            var rawLabel = String(sr.label || sr.name || sr.server || '').replace(/[\r\n]+/g, ' ').replace(/^\s+|\s+$/g, '');
            if (rawLabel && receivedLabels.indexOf(rawLabel) === -1) receivedLabels.push(rawLabel.slice(0, 40));
            var labelIdx = WANTED_LABELS.indexOf(rawLabel);
            if (labelIdx === -1 || foundLabels.indexOf(rawLabel) !== -1) continue;
            var srcVal = String(sr.src || sr.source_url || sr.token || sr.id || '').trim();
            var fVal = String(sr.f || sr.provider || pageF || '').trim();
            var fnVal = String(sr.fn || sr.file || pageFn || '').trim();
            var directVal = '';
            var urlCand = sr.url && typeof sr.url === 'string' ? sr.url : '';
            if (urlCand && /^https?:\/\//i.test(urlCand) && (urlCand.indexOf('.m3u8') !== -1 || urlCand.indexOf('.mp4') !== -1) && looksLikeMediaUrl(urlCand)) {
                directVal = urlCand;
            }
            if (!srcVal && !directVal) continue;
            foundLabels.push(rawLabel);
            servers.push({ label: WANTED_LABELS[labelIdx], src: srcVal, f: fVal, fn: fnVal, direct: directVal, quality: sr.quality || '' });
        }

        if (!servers.length) {
            console.warn('[BingeBang] No exact requested server label matched' +
                (receivedLabels.length ? '; received: ' + receivedLabels.slice(0, 12).join(', ') : '; empty or unreadable server list'));
        }

        // Deterministic priority order in the user's requested label order (at most 10 unique labels).
        servers.sort(function (a, b) {
            return WANTED_LABELS.indexOf(a.label) - WANTED_LABELS.indexOf(b.label);
        });

        // Probe an HLS URL (always for .txt wrappers, and for HLS links when deep_check is enabled).
        // Tries plausible Referer headers in order and returns the exact headers object that got #EXTM3U,
        // so ExoPlayer receives the very headers verified to work.
        async function probeHlsPlaylist(playlistUrl, pageUrl, originBase) {
            var referers = [];
            var candidates = [originBase + '/', pageUrl, originOf(playlistUrl, originBase) + '/'];
            for (var ci = 0; ci < candidates.length; ci++) {
                var ref = String(candidates[ci] || '');
                if (ref && referers.indexOf(ref) === -1) referers.push(ref);
            }
            for (var vi = 0; vi < referers.length; vi++) {
                if (vi > 0 && Date.now() > deadline - 3000) break;
                var h = { 'Referer': referers[vi], 'User-Agent': UA };
                var res = await bbFetch(playlistUrl, { headers: h });
                if (!res || !(res.status === 200 || res.status === 206)) continue;
                var body = (await res.text()).replace(/^\s+/, '');
                if (body.slice(0, 7) === '#EXTM3U') {
                    return { headers: h, body: body };
                }
            }
            return null;
        }

        var results = [];
        var seenUrls = {};
        for (var i = 0; i < servers.length && results.length < maxServers; i++) {
            if (i > 0 && Date.now() > deadline - 4000) break;
            var s = servers[i];
            var candUrl = s.direct || '';
            var typeHint = '';

            if (!candUrl) {
                var qs = 'src=' + encodeURIComponent(s.src);
                if (s.f) qs += '&f=' + encodeURIComponent(s.f);
                if (s.fn) qs += '&fn=' + encodeURIComponent(s.fn);
                var rRes = await bbFetch(base + '/api/player/resolve?' + qs, { headers: playerHeaders() });
                var rBody = await rRes.text();
                if (isTurnstile(rRes, rBody)) {
                    console.warn('[BingeBang] /api/player/resolve gated by Cloudflare/Turnstile check for ' + s.label + ' (HTTP ' + rRes.status + ')');
                    continue;
                }
                if (!rRes.ok) continue;
                var rObj = parsePlayerPayload(rBody, cfg.ticket);
                if (!rObj || typeof rObj !== 'object') continue;
                if (rObj.ok === false || rObj.rateLimited) continue;
                var rawU = rObj.url || rObj.hls || rObj.playlist || rObj.file || rObj.stream || '';
                if (!rawU && Array.isArray(rObj.sources) && rObj.sources.length) {
                    var firstSrc = rObj.sources[0];
                    rawU = (typeof firstSrc === 'string') ? firstSrc : (firstSrc && (firstSrc.url || firstSrc.file)) || '';
                }
                if (typeof rawU !== 'string') continue;
                candUrl = rawU.replace(/^\s+|\s+$/g, '');
                typeHint = String(rObj.type || s.quality || '').toLowerCase();
            }

            if (!looksLikeMediaUrl(candUrl)) continue;
            if (isPagePlayUrl(candUrl, base)) continue;

            var urlNoHash = stripHash(candUrl);
            var quality = normalizeQuality(s.quality, typeHint);
            var pathOnly = urlNoHash.split('?')[0].toLowerCase();
            var isMp4 = pathOnly.slice(-4) === '.mp4';
            var isHls = !isMp4 && (pathOnly.indexOf('.m3u8') !== -1 || pathOnly.indexOf('/hls') !== -1 ||
                typeHint.indexOf('hls') !== -1 || pathOnly.slice(-4) === '.txt');

            // Never probe progressive MP4 files with #EXTM3U; .txt is always verified because it may wrap HTML.
            var chosenHeaders = { 'Referer': base + '/', 'User-Agent': UA };
            if (pathOnly.slice(-4) === '.txt' || (deepCheck && isHls)) {
                var probed = await probeHlsPlaylist(urlNoHash, playUrl, base);
                if (!probed) continue;
                chosenHeaders = probed.headers;
                if (quality === 'Auto') quality = qualityFromM3u8(probed.body) || quality;
            }

            var finalUrl = urlNoHash;
            // ARVIO sets MimeTypes.APPLICATION_M3U8 when URL contains ".m3u8" (also as fragment); fragment is not sent on HTTP.
            if (isHls && finalUrl.toLowerCase().indexOf('.m3u8') === -1 && finalUrl.toLowerCase().indexOf('/hls') === -1) {
                finalUrl = finalUrl + '#.m3u8';
            }

            if (seenUrls[finalUrl]) continue;
            seenUrls[finalUrl] = true;

            if (isAsciiPrintable(chosenHeaders['Referer']) && isAsciiPrintable(chosenHeaders['User-Agent']) && isAsciiPrintable(finalUrl)) {
                results.push({
                    name: s.label,
                    title: s.label,
                    url: finalUrl,
                    quality: quality,
                    headers: chosenHeaders
                });
            }
        }

        if (!results.length) {
            console.warn('[BingeBang] None of the 10 requested servers (Sirius..Aldebaran) produced a verified stream');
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
