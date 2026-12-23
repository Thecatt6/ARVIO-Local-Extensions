// Fprime stream provider for ARVIO-Local (sideload build, plain getStreams contract).
// Servers exposed: Aurora and Astra (fprime.at). Self-contained plain JS for QuickJS (no WASM, no crypto.subtle, no external decryption service).
// License: Apache-2.0 (written from scratch for this repository; protocol facts documented in README.md).
// @arvio-settings [{"key":"aurora","label":"Server Aurora","type":"boolean","default":true,"description":"Server storage firmato HMAC-SHA256 (fino a 2160p quando disponibile)"},{"key":"astra","label":"Server Astra","type":"boolean","default":true,"description":"Backend Astra HLS (playlist decifrata localmente con AES-256-CTR)"},{"key":"deep_check","label":"Verifica primo segmento","type":"boolean","default":true,"description":"Oltre al master .m3u8 controlla la variante e i primi byte del primo segmento; non elenca link rotti o redirect HTML"}]

(function () {
    'use strict';

    var FP_ORIGIN = 'https://fprime.at';
    var FP_REFERER = 'https://fprime.at/';
    var FP_STORE = 'https://storage.insidethisplaceiswarm.cc';
    var FP_ASTRA_API = 'https://serverone.insidethisplaceiswarm.cc/astra';
    var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

    // Build constants of fprime.at's public client (observed in its network requests, documented in README.md).
    var ASTRA_KEY_HEX = 'cc668a8304b57864709efdfc0051a619e146c0c8b486f190a06d1c1cf96af698';
    var SESSION_SEED_HEX = '9ffe87cc9d08c07d06514dda26178f231461ddd11af17847988e5faccfc61cc7';

    var DEAD_CDN_HOST = 'totallyacdn.cc';
    var LIVE_CDN_HOST = 'totallyacdn.fun';

    // Budget di avvio nuove richieste (ms dall'inizio di getStreams). Nel runtime ARVIO abilitiamo arvioPublicOnly: true
    // sulle richieste HTTPS: il bridge usa OkHttp con callTimeout(10s) e followRedirects(false) per ciascuna chiamata.
    // 30s di finestra per avviare richieste + max 10s per l'ultima richiesta = ~40s worst-case, sotto PLUGIN_TIMEOUT_MS (60s).
    var NEW_REQ_BUDGET_MS = 30000;
    var DEEP_CHECK_BUDGET_MS = 22000;

    var sessionCache = null;

    // ------------------------------------------------------------------ byte & string helpers

    function utf8Bytes(str) {
        var out = [], i, c, d;
        for (i = 0; i < str.length; i++) {
            c = str.charCodeAt(i);
            if (c >= 0xd800 && c < 0xdc00 && i + 1 < str.length) {
                d = str.charCodeAt(i + 1);
                if (d >= 0xdc00 && d < 0xe000) {
                    c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
                    i++;
                }
            }
            if (c < 0x80) {
                out.push(c);
            } else if (c < 0x800) {
                out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
            } else if (c < 0x10000) {
                out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
            } else {
                out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
            }
        }
        return out;
    }

    function utf8String(bytes) {
        var s = '', i = 0, c, n, cp;
        while (i < bytes.length) {
            c = bytes[i++] & 255;
            if (c < 0x80) {
                s += String.fromCharCode(c);
                continue;
            }
            n = c < 0xe0 ? 1 : (c < 0xf0 ? 2 : 3);
            cp = c & (n === 1 ? 31 : (n === 2 ? 15 : 7));
            for (var k = 0; k < n && i < bytes.length; k++) {
                cp = (cp << 6) | (bytes[i++] & 63);
            }
            if (cp >= 0x10000) {
                cp -= 0x10000;
                s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
            } else {
                s += String.fromCharCode(cp);
            }
        }
        return s;
    }

    function hexBytes(hex) {
        var clean = String(hex || '').replace(/[^0-9a-fA-F]/g, ''), out = [];
        for (var i = 0; i + 1 < clean.length; i += 2) out.push(parseInt(clean.substr(i, 2), 16));
        return out;
    }

    function bytesHex(bytes) {
        var s = '';
        for (var i = 0; i < bytes.length; i++) {
            var h = (bytes[i] & 255).toString(16);
            s += (h.length < 2 ? '0' : '') + h;
        }
        return s;
    }

    function concatBytes(a, b) {
        var out = new Array(a.length + b.length);
        for (var i = 0; i < a.length; i++) out[i] = a[i];
        for (var j = 0; j < b.length; j++) out[a.length + j] = b[j];
        return out;
    }

    function randHex(chars) {
        var s = '';
        while (s.length < chars) s += Math.floor(Math.random() * 16).toString(16);
        return s.slice(0, chars);
    }

    function safeJson(text) {
        if (typeof text !== 'string' || !text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
    }

    // Resolve a playlist URI reference (relative, root-relative, protocol-relative or absolute) without needing global URL.
    function resolveUrl(ref, base) {
        var r = String(ref || '').replace(/^\s+|\s+$/g, '');
        if (!r) return '';
        if (/^https?:\/\//i.test(r)) return r;
        if (r.indexOf('//') === 0) {
            var proto = /^([a-z]+:)/i.exec(String(base || ''));
            return (proto ? proto[1] : 'https:') + r;
        }
        var cleanBase = String(base || '').split('#')[0];
        var m = /^(https?:\/\/[^/?#]+)([^?#]*)/i.exec(cleanBase);
        if (!m) return '';
        var origin = m[1];
        if (r.charAt(0) === '/') {
            return m[1] + r;
        }
        var pathPart = m[2] || '/';
        var dir = pathPart.substring(0, pathPart.lastIndexOf('/') + 1);
        var combined = dir + r;
        var segs = combined.split('/');
        var out = [];
        for (var i = 0; i < segs.length; i++) {
            var s = segs[i];
            if (s === '.' || (s === '' && i > 0 && i < segs.length - 1)) continue;
            if (s === '..') {
                if (out.length > 1) out.pop();
            } else {
                out.push(s);
            }
        }
        return origin + out.join('/');
    }

    // ------------------------------------------------------------------ SHA-256 & HMAC-SHA256 (pure JS)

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

    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }

    function sha256(msg) {
        var h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
        var msgLen = msg.length;
        var bitLen = msgLen * 8;
        var padded = msg.slice();
        padded.push(0x80);
        while ((padded.length % 64) !== 56) padded.push(0);
        var hi = Math.floor(bitLen / 0x100000000);
        var lo = bitLen >>> 0;
        padded.push((hi >>> 24) & 255, (hi >>> 16) & 255, (hi >>> 8) & 255, hi & 255);
        padded.push((lo >>> 24) & 255, (lo >>> 16) & 255, (lo >>> 8) & 255, lo & 255);

        var w = new Array(64);
        for (var off = 0; off < padded.length; off += 64) {
            var i, x, y, s0, s1;
            for (i = 0; i < 16; i++) {
                w[i] = ((padded[off + i * 4] << 24) | (padded[off + i * 4 + 1] << 16) | (padded[off + i * 4 + 2] << 8) | padded[off + i * 4 + 3]) | 0;
            }
            for (i = 16; i < 64; i++) {
                x = w[i - 15];
                y = w[i - 2];
                s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
                s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
                w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
            }
            var a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
            for (i = 0; i < 64; i++) {
                var S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
                var ch = (e & f) ^ (~e & g);
                var t1 = (hh + S1 + ch + K256[i] + w[i]) | 0;
                var S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
                var maj = (a & b) ^ (a & c) ^ (b & c);
                var t2 = (S0 + maj) | 0;
                hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
            }
            h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
            h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
        }
        var out = [];
        for (var j = 0; j < 8; j++) {
            out.push((h[j] >>> 24) & 255, (h[j] >>> 16) & 255, (h[j] >>> 8) & 255, h[j] & 255);
        }
        return out;
    }

    function hmacSha256(keyBytes, msgBytes) {
        var key = keyBytes.slice();
        if (key.length > 64) key = sha256(key);
        while (key.length < 64) key.push(0);
        var ipad = new Array(64), opad = new Array(64);
        for (var i = 0; i < 64; i++) {
            ipad[i] = key[i] ^ 0x36;
            opad[i] = key[i] ^ 0x5c;
        }
        return sha256(concatBytes(opad, sha256(concatBytes(ipad, msgBytes))));
    }

    // ------------------------------------------------------------------ AES-256 ECB block + CTR (pure JS)

    var SBOX = (function () {
        var s = new Array(256);
        // S-Box FIPS-197 standard values in row-major order (16 per row).
        var table = [
            0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
            0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
            0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
            0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
            0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
            0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
            0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
            0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
            0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
            0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
            0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
            0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
            0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
            0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
            0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
            0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16
        ];
        for (var i = 0; i < 256; i++) s[i] = table[i];
        return s;
    })();

    function xtime(a) { return ((a << 1) ^ ((a & 0x80) ? 0x1b : 0)) & 255; }

    function aes256ExpandKey(keyBytes) {
        var w = [], i, j, t, rc = 1;
        for (i = 0; i < 8; i++) w.push([keyBytes[4 * i], keyBytes[4 * i + 1], keyBytes[4 * i + 2], keyBytes[4 * i + 3]]);
        for (i = 8; i < 60; i++) {
            t = w[i - 1].slice();
            if (i % 8 === 0) {
                t = [SBOX[t[1]] ^ rc, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]];
                rc = xtime(rc);
            } else if (i % 8 === 4) {
                t = [SBOX[t[0]], SBOX[t[1]], SBOX[t[2]], SBOX[t[3]]];
            }
            var prev = w[i - 8];
            var row = [];
            for (j = 0; j < 4; j++) row.push(prev[j] ^ t[j]);
            w.push(row);
        }
        return w;
    }

    function aes256EncryptBlock(rk, block16) {
        var s = block16.slice(), r, c, i;
        for (i = 0; i < 16; i++) s[i] ^= rk[i >> 2][i & 3];
        for (r = 1; r <= 14; r++) {
            for (i = 0; i < 16; i++) s[i] = SBOX[s[i]];
            var tmp = s.slice();
            for (c = 0; c < 4; c++) {
                for (i = 0; i < 4; i++) s[4 * c + i] = tmp[4 * ((c + i) % 4) + i];
            }
            if (r < 14) {
                for (c = 0; c < 4; c++) {
                    var a0 = s[4 * c], a1 = s[4 * c + 1], a2 = s[4 * c + 2], a3 = s[4 * c + 3];
                    var all = a0 ^ a1 ^ a2 ^ a3;
                    s[4 * c] = a0 ^ all ^ xtime(a0 ^ a1);
                    s[4 * c + 1] = a1 ^ all ^ xtime(a1 ^ a2);
                    s[4 * c + 2] = a2 ^ all ^ xtime(a2 ^ a3);
                    s[4 * c + 3] = a3 ^ all ^ xtime(a3 ^ a0);
                }
            }
            for (i = 0; i < 16; i++) s[i] ^= rk[r * 4 + (i >> 2)][i & 3];
        }
        return s;
    }

    // AES-256-CTR: encrypts/decrypts `data` using 16-byte initial counter block `counterBlock` incremented big-endian per 16-byte block.
    function aes256Ctr(keyBytes, counterBlock, data) {
        var rk = aes256ExpandKey(keyBytes);
        var ctr = counterBlock.slice(), out = [];
        for (var i = 0; i < data.length; i += 16) {
            var ks = aes256EncryptBlock(rk, ctr);
            for (var j = 0; j < 16 && (i + j) < data.length; j++) out.push(data[i + j] ^ ks[j]);
            for (var k = 15; k >= 0; k--) {
                ctr[k] = (ctr[k] + 1) & 255;
                if (ctr[k] !== 0) break;
            }
        }
        return out;
    }

    // GCM wire layout hex "iv(12 bytes) || ciphertext || tag(16 bytes)" -> plaintext string.
    // GCM's confidentiality keystream is AES-CTR with J0 = iv||1, i.e. first encrypted counter block = iv||2.
    function openSealedHex(keyBytes, hexStr) {
        if (typeof hexStr !== 'string' || hexStr.length < 56) return null;
        var iv = hexBytes(hexStr.slice(0, 24));
        if (iv.length !== 12) return null;
        var endIdx = hexStr.length - 32;
        var ct = hexBytes(hexStr.slice(24, endIdx));
        var counter = iv.concat([0, 0, 0, 2]);
        try {
            return utf8String(aes256Ctr(keyBytes, counter, ct));
        } catch (e) {
            return null;
        }
    }

    // ------------------------------------------------------------------ HTTP wrapper tuned for ARVIO's bridge

    // In ARVIO (sideload PluginRuntime.kt):
    // - fetch is async over a blocking native call; network failures usually come back as {ok:false, status:0} (not rejected promises).
    // - response supports text(), json(), headers.get(). There is NO arrayBuffer().
    // - passing arvioPublicOnly: true for public HTTPS URLs selects OkHttp's publicProviderClient (callTimeout 10s, no redirects followed).
    // - setTimeout is a dummy shim (never invokes the callback): never rely on timers.
    function httpGetOrPost(ctx, url, opts) {
        opts = opts || {};
        if (Date.now() - ctx.t0 > NEW_REQ_BUDGET_MS) {
            return Promise.resolve({ ok: false, status: 0, body: '' });
        }
        var headers = {}, k;
        for (k in (opts.headers || {})) {
            if (Object.prototype.hasOwnProperty.call(opts.headers, k)) headers[k] = String(opts.headers[k]);
        }
        if (!headers['User-Agent']) headers['User-Agent'] = UA;

        var requestOpts = {
            method: opts.method || 'GET',
            headers: headers
        };
        if (opts.body !== undefined && opts.body !== null) requestOpts.body = String(opts.body);
        // All endpoints used by Fprime are public HTTPS hostnames; this enforces a 10s hard call timeout per hop on ARVIO
        // and prevents 302 redirect traps from carrying our player to HTML pages (we validate #EXTM3U ourselves).
        if (/^https:\/\//i.test(url)) requestOpts.arvioPublicOnly = true;

        ctx.requests++;
        return Promise.resolve().then(function () {
            return fetch(url, requestOpts);
        }).then(function (r) {
            if (!r) return { ok: false, status: 0, body: '' };
            return r.text().then(function (txt) {
                return {
                    ok: !!r.ok,
                    status: typeof r.status === 'number' ? r.status : 0,
                    body: typeof txt === 'string' ? txt : ''
                };
            }, function () {
                return { ok: false, status: typeof r.status === 'number' ? r.status : 0, body: '' };
            });
        }).catch(function () {
            return { ok: false, status: 0, body: '' };
        });
    }

    function siteHeaders(extra) {
        var h = { 'Referer': FP_REFERER, 'Origin': FP_ORIGIN };
        if (extra) {
            for (var k in extra) {
                if (Object.prototype.hasOwnProperty.call(extra, k)) h[k] = extra[k];
            }
        }
        return h;
    }

    // ------------------------------------------------------------------ Aurora (signed session storage)

    function auroraSession(ctx, forceRefresh) {
        if (!forceRefresh && sessionCache && sessionCache.exp - (Math.floor(Date.now() / 1000) + sessionCache.dc) > 60) {
            return Promise.resolve(sessionCache);
        }
        var ts = Math.floor(Date.now() / 1000);
        var nonce = randHex(16);
        var key0 = sha256(concatBytes(utf8Bytes('aphrodite.z.v2'), hexBytes(SESSION_SEED_HEX)));
        var proof = bytesHex(hmacSha256(key0, utf8Bytes('v2:z:' + ts + ':' + nonce)));
        var body = JSON.stringify({ c: 'z', ts: ts, n: nonce, s: proof });

        return httpGetOrPost(ctx, FP_STORE + '/content/index', {
            method: 'POST',
            headers: siteHeaders({ 'Content-Type': 'application/json', 'Accept': 'application/json' }),
            body: body
        }).then(function (r) {
            if (r.status !== 200) return null;
            var j = safeJson(r.body);
            if (!j || typeof j.d !== 'string' || j.d.length < 60) return null;
            var sealKey = hmacSha256(key0, utf8Bytes('aphrodite-seal-v2|' + ts + '|' + nonce));
            var plain = openSealedHex(sealKey, j.d);
            var o = safeJson(plain);
            if (!o || typeof o.sid !== 'string' || !o.sid || !o.skey || !o.exp) return null;
            var nowSec = Math.floor(Date.now() / 1000);
            sessionCache = { sid: o.sid, skey: o.skey, exp: o.exp, dc: (o.now || nowSec) - nowSec };
            return sessionCache;
        }).catch(function () {
            return null;
        });
    }

    function auroraFetchOnce(ctx, path, forceRefreshSession) {
        return auroraSession(ctx, forceRefreshSession).then(function (sess) {
            if (!sess) return { retryable: true, url: null };
            var tsH = Math.floor(Date.now() / 1000) + sess.dc;
            var nonce = randHex(16);
            var skeyBytes = typeof sess.skey === 'string' ? hexBytes(sess.skey) : sess.skey;
            if (!skeyBytes || !skeyBytes.length) return { retryable: false, url: null };
            var tag = bytesHex(hmacSha256(skeyBytes, utf8Bytes('v2:' + sess.sid + ':' + path + ':' + tsH + ':' + nonce)));
            var h = siteHeaders({
                'X-Az-Id': sess.sid,
                'X-Az-Ts': String(tsH),
                'X-Az-Nonce': nonce,
                'X-Az-Tag': tag,
                'Accept': 'application/json'
            });
            return httpGetOrPost(ctx, FP_STORE + path, { method: 'GET', headers: h }).then(function (r) {
                if (r.status === 401 || r.status === 403) sessionCache = null;
                if (r.status !== 200) {
                    return { retryable: r.status === 0 || r.status === 429 || r.status >= 500 || r.status === 401 || r.status === 403, url: null };
                }
                var j = safeJson(r.body);
                // Only signed answers that explicitly affirm found === true are accepted (no decoy / placeholder fallback).
                if (!j || j.found !== true || typeof j.url !== 'string' || !/^https:\/\//i.test(j.url)) {
                    return { retryable: false, url: null };
                }
                return { retryable: false, url: j.url };
            });
        }).catch(function () {
            return { retryable: false, url: null };
        });
    }

    function auroraResolve(ctx) {
        var path = ctx.isTv ? ('/content/tv/' + ctx.tmdbId + '/' + ctx.season + '/' + ctx.episode) : ('/content/movie/' + ctx.tmdbId);
        return auroraFetchOnce(ctx, path, false).then(function (res) {
            res = res || { retryable: true, url: null };
            if (res.url) return res.url;
            // One single retry with a fresh session, only on transient/auth/network failure and with budget left.
            if (!res.retryable || Date.now() - ctx.t0 > 16000) return null;
            return auroraFetchOnce(ctx, path, true).then(function (res2) {
                return (res2 && res2.url) ? res2.url : null;
            });
        });
    }

    // The API still hands back the dead host totallyacdn.cc (no DNS records any more); the same signed HLS path is served on totallyacdn.fun.
    function rewriteDeadCdn(url) {
        var needle = '//' + DEAD_CDN_HOST + '/';
        if (typeof url === 'string' && url.indexOf(needle) !== -1) {
            return url.replace(needle, '//' + LIVE_CDN_HOST + '/');
        }
        return url;
    }

    // ------------------------------------------------------------------ Astra (local AES-256-CTR unsealing)

    function astraResolve(ctx) {
        var q = '?tmdbId=' + encodeURIComponent(ctx.tmdbId) + '&type=' + (ctx.isTv ? 'tv' : 'movie');
        if (ctx.isTv) q += '&seasonId=' + encodeURIComponent(String(ctx.season)) + '&episodeId=' + encodeURIComponent(String(ctx.episode));
        return httpGetOrPost(ctx, FP_ASTRA_API + q, {
            method: 'GET',
            headers: siteHeaders({ 'Accept': 'application/json' })
        }).then(function (r) {
            if (r.status !== 200) return null;
            var j = safeJson(r.body);
            var src = j && j.sources && j.sources.Astra;
            if (!src || typeof src.url !== 'string' || !src.url) return null;
            if (src.type && src.type !== 'hls') return null;
            var u = src.url;
            if (u.indexOf('as_') === 0) {
                u = openSealedHex(hexBytes(ASTRA_KEY_HEX), u.slice(3));
            }
            if (typeof u !== 'string' || !/^https:\/\//i.test(u)) return null;
            return u;
        }).catch(function () {
            return null;
        });
    }

    // ------------------------------------------------------------------ HLS validation (master + optional variant/segment)

    function qualityFromWidth(w) {
        if (!(w > 0)) return '';
        if (w >= 3400) return '2160p';
        if (w >= 2400) return '1440p';
        if (w >= 1700) return '1080p';
        if (w >= 1150) return '720p';
        if (w >= 800) return '480p';
        if (w >= 560) return '360p';
        return '240p';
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

    function parseMaster(text, masterUrl) {
        var clean = String(text || '').replace(/^\uFEFF/, '');
        var lines = clean.split(/\r?\n/);
        var vars = [];
        var audioLanguages = [];
        var seenAudio = {};
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i].replace(/^\s+|\s+$/g, '');
            if (line.indexOf('#EXT-X-MEDIA:') === 0) {
                var attrs = {};
                var attrRe = /([A-Z0-9-]+)\s*=\s*(?:"([^"]*)"|([^,]*))/gi;
                var attr;
                while ((attr = attrRe.exec(line.slice(13))) !== null) {
                    attrs[attr[1].toUpperCase()] = attr[2] !== undefined ? attr[2] : attr[3];
                }
                if (String(attrs.TYPE || '').toUpperCase() === 'AUDIO') {
                    var tag = audioLanguageTag(attrs.LANGUAGE);
                    if (!tag) tag = audioLanguageTag(attrs.NAME);
                    if (tag && !seenAudio[tag]) { seenAudio[tag] = true; audioLanguages.push(tag); }
                }
                continue;
            }
            if (line.indexOf('#EXT-X-STREAM-INF') !== 0) continue;
            var uri = '';
            for (var j = i + 1; j < lines.length; j++) {
                var cand = lines[j].replace(/^\s+|\s+$/g, '');
                if (!cand) continue;
                if (cand.charAt(0) !== '#') uri = cand;
                break;
            }
            if (!uri) continue;
            var res = /RESOLUTION=(\d+)x(\d+)/i.exec(line);
            vars.push({ url: resolveUrl(uri, masterUrl), w: res ? parseInt(res[1], 10) : 0, h: res ? parseInt(res[2], 10) : 0 });
        }
        if (!vars.length) return { media: true, variants: [], audioLanguages: audioLanguages };
        vars.sort(function (a, b) { return b.w - a.w; });
        return { media: false, variants: vars, audioLanguages: audioLanguages };
    }

    function firstSegmentOf(variantText) {
        var lines = String(variantText || '').split(/\r?\n/);
        for (var i = 0; i < lines.length; i++) {
            var l = lines[i].replace(/^\s+|\s+$/g, '');
            if (!l || l.charAt(0) === '#') continue;
            if (l.indexOf('...[truncated]') === 0) continue;
            return l;
        }
        return '';
    }

    function looksLikeM3u8(body) {
        return String(body || '').replace(/^\uFEFF/, '').replace(/^\s+/, '').indexOf('#EXTM3U') === 0;
    }

    function looksLikeSegmentBytes(body) {
        if (typeof body !== 'string' || body.length < 4) return false;
        var start = body.replace(/^\uFEFF/, '').replace(/^\s+/, '');
        // HTML pages, redirect landings or error documents start with '<' ('<html', '<!DOCTYPE', '<Error', ...). Media bytes do not.
        if (!start || start.charAt(0) === '<') return false;
        // A playlist returned for a segment URL is not media data.
        if (start.indexOf('#EXTM3U') === 0) return false;
        return true;
    }

    function checkHls(ctx, label, rawUrl) {
        var liveUrl = rewriteDeadCdn(rawUrl);
        if (!/^https:\/\//i.test(liveUrl)) return Promise.resolve(null);

        return httpGetOrPost(ctx, liveUrl, { method: 'GET', headers: siteHeaders() }).then(function (r) {
            if (r.status !== 200 || !looksLikeM3u8(r.body)) return null;
            var parsed = parseMaster(r.body, liveUrl);
            var quality = 'Auto';
            if (parsed.variants.length) {
                for (var i = 0; i < parsed.variants.length; i++) {
                    if (parsed.variants[i].w > 0) {
                        quality = qualityFromWidth(parsed.variants[i].w) || 'Auto';
                        break;
                    }
                }
            }
            var info = {
                label: label,
                name: label,
                url: liveUrl,
                quality: quality,
                language: (parsed.audioLanguages || []).join(', ')
            };

            var deep = isEnabled(ctx.settings.deep_check, true);
            if (!deep) return info;
            // Never start the extra variant + segment requests unless there is comfortable budget left for them.
            if (Date.now() - ctx.t0 > DEEP_CHECK_BUDGET_MS) return info;

            // deep_check policy:
            // - keep servers on inconclusive segment/variant failures (status 0 timeout/socket, 429, 5xx) since master #EXTM3U already passed;
            // - drop definite failures: HTML/trap content instead of playlist or segment, 401/403/404, or playlist returned as segment.
            var variantUrl = parsed.variants.length ? parsed.variants[0].url : liveUrl;
            if (!variantUrl) return info;
            var hv = siteHeaders({ 'Range': 'bytes=0-32767' });
            return httpGetOrPost(ctx, variantUrl, { method: 'GET', headers: hv }).then(function (vr) {
                if (vr.status === 200 || vr.status === 206) {
                    if (!looksLikeM3u8(vr.body)) return null;
                    var seg = firstSegmentOf(vr.body);
                    if (!seg) return info;
                    var segUrl = resolveUrl(seg, variantUrl);
                    if (!/^https:\/\//i.test(segUrl)) return info;
                    if (Date.now() - ctx.t0 > NEW_REQ_BUDGET_MS) return info;
                    return httpGetOrPost(ctx, segUrl, { method: 'GET', headers: siteHeaders({ 'Range': 'bytes=0-31' }) }).then(function (sr) {
                        if (sr.status === 200 || sr.status === 206) {
                            return looksLikeSegmentBytes(sr.body) ? info : null;
                        }
                        if (sr.status === 401 || sr.status === 403 || sr.status === 404) return null;
                        return info;
                    });
                }
                if (vr.status === 401 || vr.status === 403 || vr.status === 404) return null;
                return info;
            }).catch(function () {
                return info;
            });
        }).catch(function () {
            return null;
        });
    }

    function isEnabled(val, dflt) {
        if (val === undefined || val === null || val === '') return dflt;
        if (val === false || val === 0 || val === 'false' || val === '0') return false;
        return true;
    }

    function readSettings() {
        try {
            var s = (typeof SCRAPER_SETTINGS !== 'undefined' && SCRAPER_SETTINGS) ? SCRAPER_SETTINGS : {};
            return (s && typeof s === 'object') ? s : {};
        } catch (e) {
            return {};
        }
    }

    function buildStreamItem(info) {
        // Return headers used by ARVIO's Media3 player on the manifest AND segments (Referer fprime.at avoids anti-hotlink traps).
        var outUrl = info.url;
        // Keep native HLS detection in ARVIO (isLikelyHlsPlaybackUrl checks for ".m3u8" or "/hls").
        var lower = outUrl.toLowerCase();
        if (lower.indexOf('.m3u8') === -1 && lower.indexOf('/hls') === -1) {
            outUrl = outUrl + (outUrl.indexOf('#') === -1 ? '#' : '') + '.m3u8';
        }
        var item = {
            name: info.label,
            provider: 'Fprime',
            title: info.label,
            url: outUrl,
            quality: info.quality || 'Auto',
            type: 'hls',
            headers: {
                'Referer': FP_REFERER,
                'Origin': FP_ORIGIN,
                'User-Agent': UA
            }
        };
        if (info.language) item.language = info.language;
        return item;
    }

    function getStreams(tmdbId, mediaType, season, episode) {
        try {
            var id = String(tmdbId === null || tmdbId === undefined ? '' : tmdbId).replace(/^\s+|\s+$/g, '');
            if (!/^\d{1,9}$/.test(id)) return Promise.resolve([]);
            var rawType = String(mediaType || '').toLowerCase();
            var isTv = false;
            if (rawType === 'tv' || rawType === 'series' || rawType === 'show') isTv = true;
            else if (rawType !== 'movie') return Promise.resolve([]);

            var s = parseInt(season, 10), e = parseInt(episode, 10);
            if (isTv) {
                if (isNaN(s) || s < 1) s = 1;
                if (isNaN(e) || e < 1) e = 1;
            }

            var settings = readSettings();
            var wantAurora = isEnabled(settings.aurora, true);
            var wantAstra = isEnabled(settings.astra, true);
            if (!wantAurora && !wantAstra) return Promise.resolve([]);

            var ctx = {
                tmdbId: id,
                isTv: isTv,
                season: s,
                episode: e,
                settings: settings,
                t0: Date.now(),
                requests: 0
            };

            var tasks = [];
            if (wantAurora) tasks.push(function () { return auroraResolve(ctx); });
            if (wantAstra) tasks.push(function () { return astraResolve(ctx); });
            var labels = [];
            if (wantAurora) labels.push('Aurora');
            if (wantAstra) labels.push('Astra');

            var resolvedUrls = new Array(tasks.length);
            var index = 0;
            function runNext(i) {
                if (i >= tasks.length) return Promise.resolve();
                if (Date.now() - ctx.t0 > NEW_REQ_BUDGET_MS) return Promise.resolve();
                return Promise.resolve().then(tasks[i]).then(function (u) {
                    resolvedUrls[i] = u || null;
                    return runNext(i + 1);
                });
            }

            // Resolve API endpoints in a predictable sequential order (QuickJS native fetch blocks the JS thread per hop anyway),
            // then run the HLS checks.
            var results = new Array(resolvedUrls.length);
            for (var r0 = 0; r0 < results.length; r0++) results[r0] = null;
            function runChecks(k) {
                if (k >= resolvedUrls.length) return Promise.resolve();
                if (!resolvedUrls[k]) return runChecks(k + 1);
                if (Date.now() - ctx.t0 > NEW_REQ_BUDGET_MS) return Promise.resolve();
                return checkHls(ctx, labels[k], resolvedUrls[k]).then(function (info) {
                    results[k] = info;
                    return runChecks(k + 1);
                });
            }

            return runNext(index).then(function () {
                return runChecks(0);
            }).then(function () {
                var out = [];
                for (var i = 0; i < results.length; i++) {
                    if (results[i]) out.push(buildStreamItem(results[i]));
                }
                return out;
            }).catch(function () {
                return [];
            });
        } catch (err) {
            return Promise.resolve([]);
        }
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports.getStreams = getStreams;
    }
    if (typeof globalThis !== 'undefined') {
        globalThis.getStreams = getStreams;
    }
})();
