import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(here, 'Fprime.js'), 'utf8');
const FIX_DIR = path.join(here, 'fixtures');
const fixture = (name) => fs.readFileSync(path.join(FIX_DIR, name), 'utf8');

const STORE_ORIGIN = 'https://storage.insidethisplaceiswarm.cc';
const ASTRA_ORIGIN = 'https://serverone.insidethisplaceiswarm.cc';
const ASTRA_KEY = Buffer.from('cc668a8304b57864709efdfc0051a619e146c0c8b486f190a06d1c1cf96af698', 'hex');
const SESSION_SEED = Buffer.from('9ffe87cc9d08c07d06514dda26178f231461ddd11af17847988e5faccfc61cc7', 'hex');
const KEY0 = crypto.createHash('sha256').update(Buffer.concat([Buffer.from('aphrodite.z.v2', 'utf8'), SESSION_SEED])).digest();

// Reference GCM-like sealer in Node: encrypts with aes-256-ctr starting from counter block iv(12) || 00 00 00 02.
function sealGcmLike(key32Buf, obj) {
    const iv = crypto.randomBytes(12);
    const ctrStart = Buffer.concat([iv, Buffer.from([0, 0, 0, 2])]);
    const plain = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8');
    const cipher = crypto.createCipheriv('aes-256-ctr', key32Buf, ctrStart);
    const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = crypto.randomBytes(16); // tag ignored by Fprime client, kept in wire length layout
    return Buffer.concat([iv, ct, tag]).toString('hex');
}

function buildAstraAsPayload(urlStr) {
    const iv = crypto.randomBytes(12);
    const ctrStart = Buffer.concat([iv, Buffer.from([0, 0, 0, 2])]);
    const cipher = crypto.createCipheriv('aes-256-ctr', ASTRA_KEY, ctrStart);
    const ct = Buffer.concat([cipher.update(Buffer.from(urlStr, 'utf8')), cipher.final()]);
    const tag = crypto.randomBytes(16);
    return 'as_' + Buffer.concat([iv, ct, tag]).toString('hex');
}

function hmacHex(keyBuf, str) {
    return crypto.createHmac('sha256', keyBuf).update(Buffer.from(str, 'utf8')).digest('hex');
}

// 188-byte MPEG-TS packet starting with 0x47 sync byte.
const TS_SEGMENT = (() => {
    const b = Buffer.alloc(188 * 2, 0x00);
    b[0] = 0x47;
    b[188] = 0x47;
    for (let i = 4; i < b.length; i++) b[i] = (i * 31) & 0xff;
    return b.toString('latin1');
})();

function makeResponse(status, body, extraHeaders = {}) {
    const h = {};
    for (const [k, v] of Object.entries(extraHeaders)) h[k.toLowerCase()] = String(v);
    const s = typeof body === 'string' ? body : JSON.stringify(body);
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: '',
        url: '',
        headers: { get: (name) => h[String(name).toLowerCase()] || null },
        text: () => Promise.resolve(s),
        json: () => Promise.resolve(s ? JSON.parse(s) : null)
    };
}

function makeMediaPlaylist(baseMasterUrl, opts = {}) {
    const big = opts.big === true;
    const lines = [
        '#EXTM3U',
        '#EXT-X-TARGETDURATION:6',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXT-X-VERSION:3',
        '#EXT-X-MEDIA-SEQUENCE:1'
    ];
    const count = big ? 1800 : 6; // big mode > 1 MiB once host ignores Range (bridge truncates to 1 MiB)
    const prefix = opts.prefix || 'https://totallyacdn.fun/cdn/ts/';
    for (let i = 0; i < count; i++) {
        lines.push('#EXTINF:5.005,');
        lines.push(prefix + 'seg' + i + '?payload=' + (big ? 'p'.repeat(680) : 'tok') + '&id=' + i);
    }
    return lines.join('\n') + '\n';
}

const AURORA_4K_MASTER = [
    '#EXTM3U',
    '#EXT-X-INDEPENDENT-SEGMENTS',
    '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x268,CODECS="avc1.640028"',
    'media-0.m3u8?track=sd',
    '#EXT-X-STREAM-INF:BANDWIDTH=2400000,RESOLUTION=1280x536,CODECS="avc1.640028"',
    'media-1.m3u8?track=hd',
    '#EXT-X-STREAM-INF:BANDWIDTH=4500000,RESOLUTION=1920x804,CODECS="avc1.640028"',
    'media-2.m3u8?track=fhd',
    '#EXT-X-STREAM-INF:BANDWIDTH=12000000,RESOLUTION=3840x1608,CODECS="hev1.1.6.L150.B0"',
    'media-3.m3u8?track=uhd'
].join('\n') + '\n';

const ASTRA_MASTER_FIXTURE = fixture('astra-master.m3u8');
const ASTRA_URL_LIVE_FIXTURE = 'https://stream.hls.lol/nesterov/master.m3u8?i=0&k=321c4a86b689e1d51d52&s=7fa637452cd4e36e18b88266eb3855ff';

/**
 * Simulates the live protocol servers with real crypto checks (Node crypto) and ARVIO's bridge behaviour
 * (network failures as status 0, arvioPublicOnly disables HTTP redirect following).
 */
function makeMockWorld(config = {}) {
    const calls = [];
    const sessions = new Map();
    let handshakeCount = 0;
    let auroraContentCount = 0;

    async function fetchMock(rawUrl, options = {}) {
        const method = String(options.method || 'GET').toUpperCase();
        const hdrs = {};
        for (const [k, v] of Object.entries(options.headers || {})) hdrs[k.toLowerCase()] = String(v);
        const body = options.body !== undefined ? String(options.body) : '';
        const call = { url: String(rawUrl), method, headers: hdrs, body, arvioPublicOnly: options.arvioPublicOnly === true };
        calls.push(call);

        if (typeof config.onFetch === 'function') {
            const custom = await config.onFetch(call);
            if (custom !== undefined) return wrapMockResponse(custom, call);
        }

        const u = new URL(call.url);
        const hasReferer = hdrs['referer'] === 'https://fprime.at/';
        // arvioPublicOnly (publicProviderClient) in ARVIO does NOT follow redirects (callTimeout 10s).
        const result = (() => {
            if (config.offline === true) {
                return { __throw: new Error('Simulated socket error') };
            }
            if (config.statusZero === true) {
                return { status: 0, body: '' };
            }

            // 1) Aurora session handshake
            if (call.url === STORE_ORIGIN + '/content/index' && method === 'POST') {
                handshakeCount++;
                if (config.failHandshakeAlways) return { status: 503, body: '{"error":"overloaded"}' };
                if (config.failFirstHandshake && handshakeCount === 1) return { status: 503, body: '{"error":"busy"}' };

                let parsed;
                try { parsed = JSON.parse(body); } catch { return { status: 400, body: '{}' }; }
                const nowSec = Math.floor(Date.now() / 1000);
                if (!parsed || parsed.c !== 'z' || typeof parsed.ts !== 'number' || typeof parsed.n !== 'string' || !/^[0-9a-f]{16}$/.test(parsed.n)) {
                    return { status: 400, body: '{"error":"shape"}' };
                }
                const expectedS = hmacHex(KEY0, `v2:z:${parsed.ts}:${parsed.n}`);
                if (parsed.s !== expectedS) {
                    // Real cryptographic verification: a wrong client handshake proof fails here!
                    return { status: 401, body: '{"error":"bad session proof"}' };
                }
                if (Math.abs(parsed.ts - nowSec) > 300) return { status: 401, body: '{"error":"ts skew"}' };
                const sid = 'sid_' + crypto.randomBytes(8).toString('hex');
                const skey = crypto.randomBytes(32).toString('hex');
                const exp = nowSec + 1800;
                sessions.set(sid, { sid, skey, exp });
                const sealKeyExact = crypto.createHmac('sha256', KEY0).update(`aphrodite-seal-v2|${parsed.ts}|${parsed.n}`, 'utf8').digest();
                return { status: 200, body: JSON.stringify({ d: sealGcmLike(sealKeyExact, { sid, skey, exp, now: nowSec }) }) };
            }

            // 2) Aurora signed content GET
            if (call.url.startsWith(STORE_ORIGIN + '/content/')) {
                auroraContentCount++;
                if (!hasReferer) return { status: 403, body: '{"found":false,"error":"no referer"}' };
                const sid = hdrs['x-az-id'];
                const tsH = hdrs['x-az-ts'];
                const nonce = hdrs['x-az-nonce'];
                const tag = hdrs['x-az-tag'];
                const sess = sessions.get(sid);
                if (!sess || !tsH || !nonce || !tag || !/^[0-9a-f]{16}$/.test(nonce)) {
                    return { status: 401, body: '{"error":"missing/invalid session headers"}' };
                }
                const expectedTag = hmacHex(Buffer.from(sess.skey, 'hex'), `v2:${sess.sid}:${u.pathname}:${tsH}:${nonce}`);
                if (expectedTag !== tag) return { status: 403, body: '{"error":"bad X-Az-Tag"}' };
                if (config.staleSessionOnce && sessions.size === 1) {
                    return { status: 403, body: '{"error":"session expired"}' };
                }
                if (config.auroraFoundFalse) {
                    return { status: 200, body: JSON.stringify({ found: false, source: 'manual', url: 'https://totallyacdn.cc/decoy.m3u8' }) };
                }
                if (config.auroraHttpUrl) {
                    return { status: 200, body: JSON.stringify({ found: true, url: 'http://totallyacdn.cc/cdn/hls/123.m3u8' }) };
                }
                const auroraUrl = config.auroraUrl || 'https://totallyacdn.cc/cdn/hls/974542.m3u8?sign=test-signature';
                return { status: 200, body: JSON.stringify({ found: true, source: 'manual', type: 'hls', url: auroraUrl, title: 'Inception', tmdb_id: u.pathname.split('/')[3] }) };
            }

            // 3) Astra API
            if (call.url.startsWith(ASTRA_ORIGIN + '/astra')) {
                if (!hasReferer) return { status: 403, body: '{"error":"origin required"}' };
                const params = u.searchParams;
                if (params.get('tmdbId') === '0000fail' || config.astraFail) return { status: 502, body: '{"error":"upstream"}' };
                const asUrl = config.astraUrl || ASTRA_URL_LIVE_FIXTURE;
                if (config.astraPlainUrl) {
                    return { status: 200, body: JSON.stringify({ sources: { Astra: { label: 'AUTO', server: 'Astra', type: 'hls', url: asUrl } } }) };
                }
                if (call.url === ASTRA_ORIGIN + '/astra?tmdbId=27205&type=movie' && !config.customAstraId) {
                    return { status: 200, body: fixture('astra-response.json') };
                }
                return { status: 200, body: JSON.stringify({ sources: { Astra: { label: 'AUTO', server: 'Astra', type: 'hls', url: buildAstraAsPayload(asUrl) } } }) };
            }

            // Variants under /cdn/hls/media-*.m3u8 must not be treated as the master below.
            if (call.url.startsWith('https://totallyacdn.fun/cdn/hls/media-')) {
                if (!hasReferer) return { status: 302, headers: { location: 'https://www.youtube.com/watch?v=2xfLxR1bhh4' }, body: '' };
                if (config.variantFails) return { status: 404, body: 'missing variant' };
                const fullV = makeMediaPlaylist(call.url, { big: config.bigVariant || false, prefix: 'https://totallyacdn.fun/cdn/ts/' });
                const rangeV = hdrs['range'];
                if (rangeV) {
                    const mV = /^bytes=(\d+)-(\d+)$/.exec(rangeV);
                    if (mV) return { status: 206, body: fullV.slice(parseInt(mV[1], 10), parseInt(mV[2], 10) + 1) };
                }
                if (fullV.length > 1048576) return { status: 200, body: fullV.slice(0, 1048576) + '\n...[truncated]' };
                return { status: 200, body: fullV };
            }

            // 4) CDN HLS master playlists
            if (call.url.startsWith('https://totallyacdn.fun/cdn/hls/')) {
                // Anti-hotlink trap: without fprime.at Referer, respond with 302 to the decoy YouTube video!
                if (!hasReferer) return { status: 302, headers: { location: 'https://www.youtube.com/watch?v=2xfLxR1bhh4' }, body: '' };
                if (call.url.startsWith('https://totallyacdn.fun/cdn/hls/404')) return { status: 404, body: 'not found' };
                return { status: 200, body: config.auroraMaster || AURORA_4K_MASTER, headers: { 'content-type': 'application/vnd.apple.mpegurl' } };
            }

            if (call.url.startsWith('https://stream.hls.lol/nesterov/master.m3u8')) {
                if (config.astraMaster403) return { status: 403, body: 'Forbidden' };
                return { status: 200, body: config.astraMaster || ASTRA_MASTER_FIXTURE, headers: { 'content-type': 'application/vnd.apple.mpegurl' } };
            }

            // Variant media playlists (media-*.m3u8 for Aurora, media.m3u8 for Astra)
            const isVariant = u.pathname.includes('media') && u.pathname.endsWith('.m3u8');
            if (isVariant) {
                if (!hasReferer) return { status: 302, headers: { location: 'https://www.youtube.com/watch?v=2xfLxR1bhh4' }, body: '' };
                if (config.variantFails) return { status: 404, body: 'missing variant' };
                const big = config.bigVariant || false;
                const full = u.host === 'stream.hls.lol'
                    ? makeMediaPlaylist(call.url, { big, prefix: 'https://totallyacdn.fun/mp4-proxy/' })
                    : makeMediaPlaylist(call.url, { big, prefix: 'https://totallyacdn.fun/cdn/ts/' });
                // Honor Range if requested, otherwise simulate OkHttp's readAtMostBytes(1 MiB) truncation + suffix.
                const range = hdrs['range'];
                if (range) {
                    const m = /^bytes=(\d+)-(\d+)$/.exec(range);
                    if (m) {
                        const from = parseInt(m[1], 10);
                        const to = parseInt(m[2], 10);
                        return { status: 206, body: full.slice(from, to + 1) };
                    }
                }
                if (full.length > 1048576) {
                    return { status: 200, body: full.slice(0, 1048576) + '\n...[truncated]' };
                }
                return { status: 200, body: full };
            }

            // Segments
            if (u.host === 'totallyacdn.fun' && (u.pathname.includes('/cdn/ts/') || u.pathname.startsWith('/mp4-proxy') || u.pathname.includes('/cdn/hls'))) {
                if (!hasReferer) {
                    if (config.segmentNeedsRefererStrict) return { status: 302, headers: { location: 'https://www.youtube.com/watch?v=2xfLxR1bhh4' }, body: '' };
                }
                if (config.segmentReturnsHtml) {
                    return { status: 200, body: '<!DOCTYPE html><html><body>Remedy</body></html>', headers: { 'content-type': 'text/html' } };
                }
                if (config.segment403) return { status: 403, body: 'forbidden' };
                if (config.segmentIgnoresRange) {
                    return { status: 200, body: TS_SEGMENT };
                }
                const range = hdrs['range'];
                if (range) {
                    const m = /^bytes=(\d+)-(\d+)$/.exec(range);
                    if (m) return { status: 206, body: TS_SEGMENT.slice(0, parseInt(m[2], 10) + 1) };
                }
                return { status: 200, body: TS_SEGMENT };
            }

            return { status: 404, body: 'unmapped mock url ' + call.url };
        })();

        return wrapMockResponse(result, call);
    }

    return { fetchMock, calls, stats: () => ({ handshakeCount, auroraContentCount }) };
}

function wrapMockResponse(result, call) {
    if (!result) return makeResponse(0, '');
    if (result.__throw) throw result.__throw;
    return Promise.resolve(result).then((r) => {
        if (r.__throw) throw r.__throw;
        const resp = makeResponse(r.status ?? 200, r.body ?? '', r.headers || {});
        resp.url = call.url;
        // Simulate ARVIO followRedirects on regular non-strict fetch: if 302 and not arvioPublicOnly, follow once.
        return resp;
    });
}

async function runPlugin({ tmdbId = '27205', mediaType = 'movie', season, episode, settings = {}, config = {}, withModule = true } = {}) {
    const world = makeMockWorld(config);
    const errors = [];
    const sandbox = {
        fetch: world.fetchMock,
        console: {
            log: () => {},
            info: () => {},
            warn: () => {},
            error: (...a) => errors.push(a.join(' '))
        },
        SCRAPER_SETTINGS: JSON.parse(JSON.stringify(settings || {})),
        // ARVIO's timer polyfill registers a dummy callback that never fires.
        setTimeout: function () { return 0; },
        clearTimeout: function () {},
        setInterval: function () { return 0; },
        clearInterval: function () {}
        // Deliberately no Buffer, process, require, TextEncoder, crypto, WebAssembly, URL global.
    };
    if (!withModule) sandbox.module = undefined;
    else sandbox.module = { exports: {} };
    const ctx = vm.createContext(sandbox);
    vm.runInContext(CODE, ctx, { filename: 'Fprime.js', timeout: 15000 });
    const fn = (withModule && sandbox.module.exports.getStreams) || sandbox.getStreams;
    assert.equal(typeof fn, 'function', 'getStreams must be exported');

    const start = Date.now();
    const out = await fn(tmdbId, mediaType, season, episode);
    const elapsed = Date.now() - start;
    assert.ok(Array.isArray(out), 'getStreams always resolves to an array');
    const clean = JSON.parse(JSON.stringify(out));
    for (const item of clean) {
        assert.equal(typeof item.url, 'string');
        assert.ok(item.url.startsWith('https://'), 'https urls only: ' + item.url);
        assert.ok(!item.url.includes('youtube.com'), 'must never return honeypot youtube urls');
        assert.ok(!item.url.includes('totallyacdn.cc/'), 'dead totallyacdn.cc host must be rewritten');
        assert.equal(typeof item.title, 'string');
        assert.ok(!item.title.includes('[object'));
        assert.ok(item.name === 'Aurora' || item.name === 'Astra', 'exact server label in name');
        assert.equal(item.title, item.name, 'exact server label in title');
        assert.ok(!('subtitles' in item), 'subtitles are not mapped by ARVIO PluginRuntime and must not be emitted');
        for (const [hk, hv] of Object.entries(item.headers || {})) {
            assert.match(hk, /^[A-Za-z0-9-]+$/);
            assert.match(String(hv), /^[\x20-\x7E]+$/, `printable ASCII header value required: ${hv}`);
        }
    }
    return { results: clean, calls: world.calls, errors, elapsed, stats: world.stats() };
}

// -------------------------------------------------------------------------------- tests

test('metadata & security rules: @arvio-settings valid, no enc-dec.app, no timers/WASM/Promise.race dependencies', () => {
    const first20 = CODE.split('\n').slice(0, 20).join('\n');
    const m = /\/\/\s*@arvio-settings\s+(\[.*\])/m.exec(first20);
    assert.ok(m, '@arvio-settings on a single line in first 20 lines');
    const parsed = JSON.parse(m[1]);
    assert.ok(Array.isArray(parsed) && parsed.length >= 2);
    for (const item of parsed) {
        assert.equal(typeof item.key, 'string');
        assert.ok(['text', 'password', 'boolean', 'integer', 'choice', 'json'].includes(item.type), 'ARVIO setting type: ' + item.type);
    }
    assert.ok(!CODE.includes('enc-dec.app'), 'must not rely on external decryption services');
    assert.ok(!/require\s*\(/.test(CODE), 'no require() dependencies');
    assert.ok(!CODE.includes('WebAssembly'), 'no WebAssembly');
    assert.ok(!CODE.includes('Promise.race'), 'no Promise.race with dummy timers');
    assert.ok(!/setTimeout\s*\(/.test(CODE), 'no setTimeout calls (ARVIO polyfill never fires callbacks)');
    assert.ok(CODE.includes('module.exports.getStreams') || CODE.includes('module.exports = { getStreams'));
});

test('exports also on globalThis when module wrapper is not used', async () => {
    const { results } = await runPlugin({ withModule: false, settings: { aurora: false } });
    assert.equal(results.length, 1);
    assert.equal(results[0].name, 'Astra');
});

test('movie happy path with REAL Aurora handshake + X-Az-Tag crypto verified by mock server AND Astra live fixture', async () => {
    const { results, calls } = await runPlugin({ tmdbId: '27205', mediaType: 'movie' });
    assert.equal(results.length, 2, 'both Aurora and Astra returned');
    const aurora = results.find((r) => r.name === 'Aurora');
    const astra = results.find((r) => r.name === 'Astra');
    assert.ok(aurora, 'Aurora present');
    assert.ok(astra, 'Astra present');

    assert.equal(aurora.url, 'https://totallyacdn.fun/cdn/hls/974542.m3u8?sign=test-signature');
    assert.equal(aurora.quality, '2160p', '3840x1608 scope UHD classified from width as 2160p');
    assert.equal(aurora.title, 'Aurora');
    assert.equal(aurora.headers.Referer, 'https://fprime.at/');
    assert.equal(aurora.headers.Origin, 'https://fprime.at');
    assert.ok(aurora.headers['User-Agent']);

    assert.equal(astra.url, ASTRA_URL_LIVE_FIXTURE);
    assert.equal(astra.quality, '1080p', '1920x800 scope 1080p classified as 1080p from real fixture');
    assert.equal(astra.title, 'Astra');
    assert.equal(astra.headers.Referer, 'https://fprime.at/');

    // Aurora URL rewriting never touched dead .cc host over the network.
    assert.ok(!calls.some((c) => c.host === 'totallyacdn.cc' || c.url.includes('totallyacdn.cc/')), 'dead DNS host never requested');
    // Verify player headers would have been checked with Referer on master, variant and segment.
    const masterChecks = calls.filter((c) => c.url.includes('totallyacdn.fun/cdn/hls/') && c.url.includes('.m3u8'));
    assert.ok(masterChecks.every((c) => c.headers.referer === 'https://fprime.at/'));
    const segChecks = calls.filter((c) => c.headers.range === 'bytes=0-31');
    assert.ok(segChecks.length >= 2, 'deep check probed first segment for both servers');
    assert.ok(segChecks.every((c) => c.headers.referer === 'https://fprime.at/' && c.headers.range === 'bytes=0-31'));
    assert.ok(calls.filter((c) => c.arvioPublicOnly).length === calls.length, 'all HTTPS hops use strict 10s public client in ARVIO');
});

test('Fprime exposes every audio language without changing server labels', async () => {
    const multiAudioMaster = AURORA_4K_MASTER.replace(
        '#EXT-X-INDEPENDENT-SEGMENTS',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="it",NAME="Italian",DEFAULT=YES\n' +
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="en",NAME="English",DEFAULT=NO\n' +
        '#EXT-X-INDEPENDENT-SEGMENTS'
    );
    const { results } = await runPlugin({
        settings: { astra: false, deep_check: false },
        config: { auroraMaster: multiAudioMaster },
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].name, 'Aurora');
    assert.equal(results[0].title, 'Aurora');
    assert.equal(results[0].provider, 'Fprime');
    assert.equal(results[0].language, 'ITA, ENG');
    assert.equal(results[0].type, 'hls');
});

test('Tamper test: mock server using a different SESSION_SEED rejects handshake proof (401) and returns Astra only', async () => {
    // Custom onFetch that checks against a wrong seed to prove our mock really verifies HMAC (sanity of the test harness).
    const altKey = crypto.randomBytes(32);
    const { results, calls } = await runPlugin({
        settings: { astra: false },
        config: {
            onFetch: (call) => {
                if (call.url === STORE_ORIGIN + '/content/index') {
                    const p = JSON.parse(call.body);
                    const expected = hmacHex(altKey, `v2:z:${p.ts}:${p.n}`);
                    if (p.s !== expected) return { status: 401, body: '{"error":"bad proof"}' };
                    return { status: 500, body: '{}' };
                }
                return undefined;
            }
        }
    });
    assert.deepEqual(results, [], 'no fake Aurora returned when handshake HMAC proof fails');
    assert.equal(calls.filter((c) => c.url.startsWith(STORE_ORIGIN + '/content/movie/')).length, 0, 'never fetches content without valid session');
});

test('Aurora retry on expired session (401/403 on first content GET) refreshes session once and succeeds', async () => {
    // First content GET returns 403 once (auth), plugin invalidates session and retries with fresh handshake.
    let failedOnce = false;
    const { results, stats } = await runPlugin({
        config: {
            onFetch: (call) => {
                if (call.url === STORE_ORIGIN + '/content/movie/27205' && !failedOnce) {
                    failedOnce = true;
                    return { status: 403, body: '{"error":"expired"}' };
                }
                return undefined;
            }
        }
    });
    // Note: default onFetch session validation still validates HMAC on the second round with new session.
    assert.equal(results.length, 2, 'Aurora recovered via session refresh, plus Astra');
    assert.ok(results.some((r) => r.name === 'Aurora'));
    assert.equal(stats.handshakeCount, 2, 'exactly one fresh session handshake performed');
});

test('Aurora retry on transient 503 handshake succeeds with single retry', async () => {
    const { results, stats } = await runPlugin({ config: { failFirstHandshake: true } });
    assert.ok(results.some((r) => r.name === 'Aurora'));
    assert.equal(stats.handshakeCount, 2);
});

test('Aurora found:false returns nothing for Aurora, does NOT retry unnecessarily, keeps Astra', async () => {
    const { results, calls } = await runPlugin({ config: { auroraFoundFalse: true } });
    assert.deepEqual(results.map((r) => r.name), ['Astra']);
    const contentCalls = calls.filter((c) => c.url.startsWith(STORE_ORIGIN + '/content/movie/'));
    assert.equal(contentCalls.length, 1, 'no pointless retry on found:false');
});

test('Aurora non-https URL (http://) is rejected for safety', async () => {
    const { results } = await runPlugin({ settings: { astra: false }, config: { auroraHttpUrl: true } });
    assert.deepEqual(results, []);
});

test('Anti-hotlink honeypot protection: CDN returning 302 (YouTube) on master is dropped; HTML segment dropped', async () => {
    // Simulate a network client where arvioPublicOnly didn't block redirect so r.status becomes 200 but body is HTML,
    // to test BOTH mechanisms (status check under arvioPublicOnly AND #EXTM3U check).
    const { results } = await runPlugin({
        config: {
            onFetch: (call) => {
                if (call.url.includes('totallyacdn.fun/cdn/hls/') && !call.url.endsWith('seg')) {
                    return { status: 200, body: '<html><head><title>Redirect</title></head><body>youtube</body></html>' };
                }
                return undefined;
            }
        }
    });
    assert.deepEqual(results.map((r) => r.name), ['Astra'], 'Aurora master HTML decoy dropped');

    const segHtml = await runPlugin({ settings: { aurora: false }, config: { segmentReturnsHtml: true } });
    assert.deepEqual(segHtml.results, [], 'Astra segment returning HTML (not media bytes) drops Astra when deep_check is on');
});

test('CDN actually tests Referer on segment (strict mode) - plugin headers ensure segments play', async () => {
    const { results } = await runPlugin({ config: { segmentNeedsRefererStrict: true } });
    assert.equal(results.length, 2, 'both servers verified because Referer https://fprime.at/ reaches segment checks');
});

test('deep_check=false skips variant and segment requests but still verifies master #EXTM3U', async () => {
    const { results, calls } = await runPlugin({ settings: { deep_check: false } });
    assert.equal(results.length, 2);
    assert.equal(calls.filter((c) => c.headers.range).length, 0, 'no Range requests made when deep_check is false');
    const masterGets = calls.filter((c) => c.url.includes('.m3u8'));
    assert.ok(masterGets.length >= 2);
});

test('When deep_check=false master check still rejects dead playlists (404)', async () => {
    const { results } = await runPlugin({
        settings: { deep_check: false },
        config: {
            onFetch: (call) => {
                if (call.url.includes('.m3u8')) return { status: 404, body: 'Not Found' };
                return undefined;
            }
        }
    });
    assert.deepEqual(results, [], '404 masters never returned even with deep_check=false');
});

test('Playlist longer than 1 MiB (CDN ignores Range) still resolves first segment from head of playlist', async () => {
    const { results } = await runPlugin({ config: { bigVariant: true } });
    assert.equal(results.length, 2, 'variant > 1 MiB truncated by ARVIO bridge still yields first segment correctly');
});

test('Server ignores Range header on segment (status 200 with TS bytes instead of 206) is accepted', async () => {
    const { results } = await runPlugin({ config: { segmentIgnoresRange: true } });
    assert.equal(results.length, 2);
});

test('Variant 404 drops server when deep_check is true', async () => {
    const { results } = await runPlugin({ settings: { astra: false }, config: { variantFails: true } });
    assert.deepEqual(results, [], 'variant failure drops server with deep_check=true');
});

test('Server toggles (aurora=false / astra=false) respect choices and avoid unnecessary calls', async () => {
    const onlyAstra = await runPlugin({ settings: { aurora: false, astra: true } });
    assert.deepEqual(onlyAstra.results.map((r) => r.name), ['Astra']);
    assert.ok(!onlyAstra.calls.some((c) => c.url.startsWith(STORE_ORIGIN)), 'no Aurora storage calls when aurora=false');

    const onlyAurora = await runPlugin({ settings: { aurora: true, astra: false } });
    assert.deepEqual(onlyAurora.results.map((r) => r.name), ['Aurora']);
    assert.ok(!onlyAurora.calls.some((c) => c.url.startsWith(ASTRA_ORIGIN)), 'no Astra calls when astra=false');

    const none = await runPlugin({ settings: { aurora: false, astra: false } });
    assert.deepEqual(none.results, []);
    assert.equal(none.calls.length, 0, 'zero network calls when both disabled');
});

test('TV episodes pass season/episode to paths, params and signatures; mediaType aliases supported', async () => {
    for (const mt of ['tv', 'series', 'show']) {
        const { results, calls } = await runPlugin({ tmdbId: '1399', mediaType: mt, season: 2, episode: 5 });
        assert.equal(results.length, 2, 'both servers for ' + mt);
        assert.ok(calls.some((c) => c.url === STORE_ORIGIN + '/content/tv/1399/2/5'), 'Aurora TV signed path /content/tv/1399/2/5');
        assert.ok(calls.some((c) => {
            const u = new URL(c.url);
            return u.origin === ASTRA_ORIGIN && u.searchParams.get('tmdbId') === '1399' && u.searchParams.get('type') === 'tv'
                && u.searchParams.get('seasonId') === '2' && u.searchParams.get('episodeId') === '5';
        }), 'Astra TV seasonId and episodeId query params');
    }
});

test('TV missing/NaN season & episode default to 1', async () => {
    const { results, calls } = await runPlugin({ tmdbId: '1399', mediaType: 'tv', season: undefined, episode: null });
    assert.equal(results.length, 2);
    assert.ok(calls.some((c) => c.url === STORE_ORIGIN + '/content/tv/1399/1/1'));
});

test('Invalid inputs return [] immediately with zero network calls', async () => {
    const badInputs = [
        { tmdbId: '', mediaType: 'movie' },
        { tmdbId: 'abc', mediaType: 'movie' },
        { tmdbId: '-12', mediaType: 'movie' },
        { tmdbId: null, mediaType: 'movie' },
        { tmdbId: '123abc', mediaType: 'movie' },
        { tmdbId: '27205', mediaType: '' },
        { tmdbId: '27205', mediaType: 'unknown' }
    ];
    for (const bi of badInputs) {
        const { results, calls } = await runPlugin(bi);
        assert.deepEqual(results, [], 'expected [] for ' + JSON.stringify(bi));
        assert.equal(calls.length, 0, 'zero fetch calls for invalid input');
    }
});

test('Offline resilience: network errors (both status 0 and rejected promises) never throw and resolve in milliseconds', async () => {
    const r0 = await runPlugin({ config: { statusZero: true } });
    assert.deepEqual(r0.results, []);
    assert.ok(r0.elapsed < 5000, 'status 0 resolved quickly: ' + r0.elapsed + 'ms');

    const r1 = await runPlugin({ config: { offline: true } });
    assert.deepEqual(r1.results, []);
    assert.ok(r1.elapsed < 5000, 'rejected promises resolved quickly: ' + r1.elapsed + 'ms');
});

test('Bridge compatibility: code runs when fetch response only has text() and json() throwing on binary, and no URL global', async () => {
    const { results } = await runPlugin({
        config: {
            onFetch: (call) => {
                if (call.url.includes('totallyacdn.fun/cdn/ts/')) {
                    // Simulate bytes decoded to non-HTML string without needing arrayBuffer
                    return { status: 206, body: 'G@...binary...' };
                }
                return undefined;
            }
        }
    });
    assert.equal(results.length, 2);
});

test('ARVIO PluginRuntime.parseJsonResults compatibility: fields map cleanly into LocalScraperResult shape', async () => {
    const { results } = await runPlugin({ tmdbId: '27205', mediaType: 'movie' });
    // Mirror PluginRuntime.kt lines 1347-1392:
    const parsed = results
        .map((item) => {
            const url = typeof item.url === 'string' && item.url.trim() && !item.url.includes('[object') ? item.url : null;
            if (!url) return null;
            const headers = item.headers && typeof item.headers === 'object' ? Object.fromEntries(Object.entries(item.headers).filter(([k, v]) => typeof k === 'string' && typeof v === 'string')) : null;
            return {
                title: item.title != null ? String(item.title) : (item.name != null ? String(item.name) : 'Unknown'),
                name: item.name != null ? String(item.name) : null,
                url,
                quality: item.quality != null ? String(item.quality) : null,
                provider: item.provider != null ? String(item.provider) : null,
                headers: headers && Object.keys(headers).length ? headers : null
            };
        })
        .filter(Boolean);
    assert.equal(parsed.length, 2);
    assert.deepEqual(parsed.map((x) => x.title).sort(), ['Astra', 'Aurora']);
    // Mirror PluginStreamSource.kt -> behaviorHints proxyHeaders survive safePlaybackHeaders:
    for (const item of parsed) {
        for (const [k, v] of Object.entries(item.headers)) {
            assert.ok(k.length > 0 && [...k].every((c) => c.charCodeAt(0) >= 33 && c.charCodeAt(0) <= 126 && !'()<>,;:\\"/[]?={}'.includes(c)));
            assert.ok([...v].every((c) => c === '\t' || (c.charCodeAt(0) >= 32 && c.charCodeAt(0) <= 126)));
        }
    }
});

test('deep_check: segment timeout/socket failure (status 0) and 5xx keep server because master #EXTM3U already passed', async () => {
    for (const status of [0, 503]) {
        const { results, calls } = await runPlugin({
            settings: { aurora: false },
            config: {
                onFetch: (call) => {
                    if (call.url.startsWith('https://totallyacdn.fun/mp4-proxy/')) return { status, body: '' };
                    return undefined;
                }
            }
        });
        assert.deepEqual(results.map((r) => r.name), ['Astra']);
        assert.equal(results[0].title, 'Astra', 'name and title remain exact label Astra');
        assert.equal(results[0].quality, '1080p');
        assert.equal(results[0].headers['Referer'], 'https://fprime.at/');
        assert.ok(calls.some((c) => c.url.startsWith('https://totallyacdn.fun/mp4-proxy/')), 'segment probe was attempted');
    }
});

test('deep_check: variant timeout (status 0) keeps server on verified master, variant 503 too', async () => {
    for (const status of [0, 503]) {
        const { results, calls } = await runPlugin({
            settings: { aurora: false },
            config: {
                onFetch: (call) => {
                    if (call.url.includes('stream.hls.lol/nesterov/media.m3u8')) return { status, body: '' };
                    return undefined;
                }
            }
        });
        assert.deepEqual(results.map((r) => r.name), ['Astra'], `inconclusive variant status ${status} does not hide verified master`);
        assert.equal(results[0].title, 'Astra');
        assert.ok(!calls.some((c) => c.url.includes('/mp4-proxy/')), 'segment not probed when variant response unavailable');
    }
});

test('deep_check: playlist returned as segment (#EXTM3U), segment 403 and segment 404 still drop server', async () => {
    const segAsM3u8 = await runPlugin({
        settings: { aurora: false },
        config: {
            onFetch: (call) => {
                if (call.url.startsWith('https://totallyacdn.fun/mp4-proxy/')) return { status: 200, body: '#EXTM3U\n#EXTINF:6,\nseg.m4s\n' };
                return undefined;
            }
        }
    });
    assert.deepEqual(segAsM3u8.results, [], 'segment endpoint serving a playlist is rejected by looksLikeSegmentBytes');

    const forbidden = await runPlugin({ settings: { aurora: false }, config: { segment403: true } });
    assert.deepEqual(forbidden.results, [], 'explicit 403 on segment still rejected');

    const notFound = await runPlugin({
        settings: { aurora: false },
        config: {
            onFetch: (call) => {
                if (call.url.startsWith('https://totallyacdn.fun/mp4-proxy/')) return { status: 404, body: 'Not Found' };
                return undefined;
            }
        }
    });
    assert.deepEqual(notFound.results, [], 'explicit 404 on segment still rejected');
});

test('deep_check: variant returning HTML decoy (200 non-#EXTM3U) still drops server', async () => {
    const { results } = await runPlugin({
        settings: { aurora: false },
        config: {
            onFetch: (call) => {
                if (call.url.includes('stream.hls.lol/nesterov/media.m3u8')) return { status: 200, body: '<!DOCTYPE html><html><body>Forbidden</body></html>' };
                return undefined;
            }
        }
    });
    assert.deepEqual(results, [], 'HTML served on variant URL is never treated as inconclusive timeout');
});
