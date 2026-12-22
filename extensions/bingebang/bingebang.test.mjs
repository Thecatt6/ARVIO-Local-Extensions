import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(here, 'BingeBang.js'), 'utf8');
const FIX_DIR = path.join(here, 'fixtures');
const fixture = (name) => fs.readFileSync(path.join(FIX_DIR, name), 'utf8');
const M3U8 = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nindex_1.m3u8\n';

function makeBridgeResponse(status, body = '', headers = {}) {
    const lower = {};
    for (const [k, v] of Object.entries(headers || {})) lower[k.toLowerCase()] = String(v);
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: '',
        url: '',
        headers: { get: (name) => lower[String(name).toLowerCase()] || null },
        text: () => Promise.resolve(String(body ?? '')),
        json: () => Promise.resolve(JSON.parse(String(body || 'null')))
    };
}

function xorHtml(configObjLiteral, keyArr = [124, 203, 19, 140, 29, 205, 170]) {
    const str = configObjLiteral;
    const bytes = Buffer.from(str, 'utf8');
    const data = Array.from(bytes).map((b, i) => b ^ keyArr[i % keyArr.length]);
    return `<!doctype html><html><head><title>BB</title></head><body data-page="player"><script>(function(){var k=[${keyArr.join(',')}],d=[${data.join(',')}];})();</script></body></html>`;
}

// Standard SHA-256 CTR envelope used by BingeBang (for fresh-ticket tests)
function encryptEnvelope(jsonStr, ticket) {
    const seed = '9e2b7c41a0f6d85b3c1e7a94f25d0b86';
    const key = crypto.createHash('sha256').update(seed + ticket).digest();
    const iv = Buffer.from('MDEyMzQ1Njc4OWFiY2RlZg==', 'base64'); // 16 bytes deterministic test IV
    const iv16 = iv.subarray(0, 16);
    const plain = Buffer.from(jsonStr, 'utf8');
    const out = Buffer.alloc(plain.length);
    let ctr = 0;
    for (let pos = 0; pos < plain.length; pos += 32, ctr++) {
        const block = Buffer.concat([key, iv16, Buffer.alloc(4)]);
        block.writeUInt32BE(ctr, 48);
        const stream = crypto.createHash('sha256').update(block).digest();
        for (let j = 0; j < 32 && pos + j < plain.length; j++) out[pos + j] = plain[pos + j] ^ stream[j];
    }
    const enc = Buffer.concat([iv16, out]).toString('base64')
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return JSON.stringify({ enc });
}

async function runPlugin({ tmdbId = '27205', mediaType = 'movie', season, episode, settings = {}, tmdbKey = 'tmdb-key-abc', routes, fetchBehavior = 'bridge' }) {
    const calls = [];
    const warnings = [];
    const fetchMock = async (url, options = {}) => {
        const method = String(options.method || 'GET').toUpperCase();
        const headers = {};
        for (const [k, v] of Object.entries(options.headers || {})) headers[k] = String(v);
        calls.push({ url: String(url), method, headers, body: options.body || '' });
        if (fetchBehavior === 'throw') throw new Error('Simulated offline failure');
        const target = routes({ url: String(url), method, headers, body: options.body || '' });
        if (target === undefined) return makeBridgeResponse(0, '', {});
        if (typeof target === 'function') return target({ url: String(url), method, headers });
        if (target && typeof target.status === 'number' && 'body' in target) {
            const r = makeBridgeResponse(target.status, target.body, target.headers || {});
            return r;
        }
        return makeBridgeResponse(target?.status ?? 200, target?.body ?? '', target?.headers || {});
    };

    const silentConsole = {
        log: () => {},
        info: () => {},
        error: (...args) => warnings.push(args.join(' ')),
        warn: (...args) => warnings.push(args.join(' '))
    };

    const sandbox = {
        module: { exports: {} },
        console: silentConsole,
        fetch: fetchMock,
        URL,
        URLSearchParams,
        AbortController,
        AbortSignal
    };
    sandbox.SCRAPER_SETTINGS = JSON.parse(JSON.stringify(settings || {}));
    if (tmdbKey !== null) sandbox.TMDB_API_KEY = tmdbKey;
    // Deliberately NO Buffer, process, require, TextEncoder, crypto in sandbox (QuickJS parity).

    vm.runInNewContext(CODE, sandbox, { filename: 'BingeBang.js', timeout: 10000 });
    const fn = sandbox.module.exports.getStreams || sandbox.getStreams;
    assert.equal(typeof fn, 'function', 'getStreams must be exported');
    const rawRes = await fn(tmdbId, mediaType, season, episode);
    assert.ok(Array.isArray(rawRes), 'getStreams must always return an array');
    const res = JSON.parse(JSON.stringify(rawRes));
    for (const item of res) {
        assert.equal(typeof item.url, 'string');
        assert.ok(item.url.startsWith('http'), 'stream url must be absolute http(s)');
        assert.ok(!item.url.includes('/watch/'), 'must not return /watch HTML page URLs');
        assert.ok(!item.url.includes('/play/'), 'must not return /play HTML page URLs');
        assert.equal(typeof item.title, 'string');
        assert.ok(!item.title.includes('[object'));
        assert.ok(Array.isArray(res));
        if (item.headers) {
            for (const [hk, hv] of Object.entries(item.headers)) {
                assert.match(hk, /^[A-Za-z0-9-]+$/);
                assert.match(String(hv), /^[\x20-\x7E]+$/, `header value non-printable ASCII: ${hv}`);
            }
        }
    }
    return { results: res, rawCount: rawRes.length, calls, warnings };
}

test('metadata & contract header rules (@arvio-settings, plain getStreams, no local addon)', () => {
    const first20 = CODE.split('\n').slice(0, 20).join('\n');
    const m = /\/\/\s*@arvio-settings\s+(\[.*\])/m.exec(first20);
    assert.ok(m, '@arvio-settings on a single line in first 20 lines');
    const parsed = JSON.parse(m[1]);
    assert.ok(Array.isArray(parsed) && parsed.length >= 1);
    assert.ok(!CODE.includes('// @arvio-addon'));
    assert.ok(!CODE.includes('// @arvio-update'));
    assert.ok(CODE.includes('module.exports.getStreams'));
    const byKey = Object.fromEntries(parsed.map((x) => [x.key, x]));
    assert.equal(byKey.maxServers.default, 10);
    assert.equal(byKey.deep_check.default, true);
});

test('happy path movie (Inception, MIT fixtures): TMDB -> search -> play k/d ticket -> sources -> resolve', async () => {
    const { results, calls } = await runPlugin({
        tmdbId: '27205',
        mediaType: 'movie',
        routes: ({ url, method, headers }) => {
            if (url.startsWith('https://bingebang.club/')) {
                return { status: 200, body: '<a href="https://bingebang.sx/">BingeBang</a>' };
            }
            if (url.startsWith('https://api.themoviedb.org/3/movie/27205')) {
                return { status: 200, body: JSON.stringify({ title: 'Inception', original_title: 'Inception', release_date: '2010-07-15' }) };
            }
            if (url.startsWith('https://bingebang.sx/api/search/movie')) {
                return { status: 200, body: fixture('search-inception.json') };
            }
            if (url === 'https://bingebang.sx/movie/play/inception-2010-uyknsn') {
                return { status: 200, body: fixture('play-movie.html'), headers: { 'set-cookie': 'bb_session=abc123; Path=/; HttpOnly' } };
            }
            if (url === 'https://bingebang.sx/api/player/env' && method === 'POST') {
                return { status: 200, body: '{"ok":true}', headers: { 'set-cookie': 'bb_env=ok777; Path=/' } };
            }
            if (url === 'https://bingebang.sx/api/player/sources') {
                return { status: 200, body: fixture('sources.json') };
            }
            if (url.startsWith('https://bingebang.sx/api/player/resolve?src=server-4k')) {
                return { status: 200, body: fixture('resolve-server-4k.json') };
            }
            if (url.startsWith('https://bingebang.sx/api/player/resolve?src=server-progressive')) {
                return { status: 200, body: fixture('resolve-server-progressive.json') };
            }
            if (url === 'https://os.bingebangstream.online/fixture-4k.m3u8') return { status: 200, body: M3U8 };
            if (url.startsWith('https://bingebang.sx/api/player/resolve?src=server-unavailable')) {
                return { status: 200, body: fixture('resolve-server-unavailable.json') };
            }
            return undefined;
        }
    });

    assert.equal(results.length, 2, 'Yildun and Wezen returned; Fomalhaut is NOT among the 10 requested labels');
    assert.equal(results[0].name, 'Yildun');
    assert.equal(results[0].title, 'Yildun');
    assert.equal(results[0].quality, '2160p');
    assert.equal(results[0].url, 'https://os.bingebangstream.online/fixture-4k.m3u8');
    assert.deepEqual(Object.assign({}, results[0].headers), { Referer: 'https://bingebang.sx/', 'User-Agent': results[0].headers['User-Agent'] });

    assert.equal(results[1].name, 'Wezen');
    assert.equal(results[1].title, 'Wezen');
    assert.equal(results[1].quality, '1080p');
    assert.equal(results[1].url, 'https://os.bingebangstream.online/fixture-1080p.mp4');

    // Fomalhaut (not in the 10 exact labels) must not even be resolved, saving time/budget:
    assert.equal(calls.filter((c) => c.url.includes('src=server-unavailable')).length, 0);
    assert.ok(calls.some((c) => c.url === 'https://os.bingebangstream.online/fixture-4k.m3u8'), 'deep_check probed HLS master URL');
    assert.ok(!calls.some((c) => c.url === 'https://os.bingebangstream.online/fixture-1080p.mp4'), 'progressive MP4 is never fetched by HLS probe');

    // Never query TMDB with TMDB key sent to BingeBang:
    const tmdbCalls = calls.filter((c) => c.url.includes('api.themoviedb.org'));
    assert.equal(tmdbCalls.length, 1);
    for (const c of calls.filter((x) => x.url.startsWith('https://bingebang.sx'))) {
        assert.ok(!c.url.includes('tmdb-key-abc'), 'TMDB API key must never be sent to BingeBang');
    }

    // Player API calls must carry X-BB-Player, X-BB-Ticket, play Referer, and manual cookies from play/env responses:
    const srcCall = calls.find((c) => c.url === 'https://bingebang.sx/api/player/sources');
    assert.ok(srcCall, 'sources endpoint called');
    assert.equal(srcCall.headers['X-BB-Player'], '1');
    assert.equal(srcCall.headers['X-BB-Ticket'], 'fixture-ticket');
    assert.equal(srcCall.headers['Referer'], 'https://bingebang.sx/movie/play/inception-2010-uyknsn');
    assert.equal(srcCall.headers['X-Requested-With'], undefined);
    assert.ok(srcCall.headers['Cookie']?.includes('bb_session=abc123'), 'session cookie forwarded to sources');
    assert.ok(srcCall.headers['Cookie']?.includes('bb_env=ok777'), 'env cookie forwarded to sources');
});

test('does NOT confuse BingeBang internal id with TMDB id (internal id 12 != TMDB 12)', async () => {
    const { results, calls } = await runPlugin({
        tmdbId: '12',
        mediaType: 'movie',
        tmdbKey: '',
        settings: { baseUrl: 'https://bingebang.sx' },
        routes: ({ url }) => {
            if (url.startsWith('https://www.themoviedb.org/movie/12')) {
                return { status: 200, body: '<html><head><title>A Completely Different Movie (1999) — The Movie Database (TMDB)</title></head></html>' };
            }
            if (url.startsWith('https://bingebang.sx/api/search/movie')) {
                // search-inception.json has internal id 12 (Inception is TMDB 27205)!
                return { status: 200, body: fixture('search-inception.json') };
            }
            return { status: 404, body: 'not found' };
        }
    });
    assert.deepEqual(results, []);
    assert.equal(calls.filter((c) => c.url.includes('/movie/play/')).length, 0, 'never fetch play page for wrong title');
});

test('TMDB public HTML metadata fallback works when TMDB_API_KEY is missing', async () => {
    const { results } = await runPlugin({
        tmdbId: '27205',
        mediaType: 'movie',
        tmdbKey: '',
        settings: { baseUrl: 'https://bingebang.sx' },
        routes: ({ url }) => {
            if (url.startsWith('https://www.themoviedb.org/movie/27205')) {
                return { status: 200, body: '<!doctype html><title>Inception (2010) — The Movie Database (TMDB)</title><body></body>' };
            }
            if (url.startsWith('https://bingebang.sx/api/search/movie')) return { status: 200, body: fixture('search-inception.json') };
            if (url === 'https://bingebang.sx/movie/play/inception-2010-uyknsn') return { status: 200, body: fixture('play-movie.html') };
            if (url === 'https://bingebang.sx/api/player/sources') return { status: 200, body: fixture('sources.json') };
            if (url.includes('/api/player/resolve?src=server-4k')) return { status: 200, body: fixture('resolve-server-4k.json') };
            if (url.includes('/api/player/resolve?src=server-progressive')) return { status: 200, body: fixture('resolve-server-progressive.json') };
            if (url === 'https://os.bingebangstream.online/fixture-4k.m3u8') return { status: 200, body: M3U8 };
            if (url.includes('/api/player/resolve?src=server-unavailable')) return { status: 200, body: fixture('resolve-server-unavailable.json') };
            return { status: 404, body: '' };
        }
    });
    assert.equal(results.length, 2);
});

test('TV episode appends /season/episode to play_url and rejects mismatched episode from page config', async () => {
    const okRun = await runPlugin({
        tmdbId: '76479',
        mediaType: 'tv',
        season: 2,
        episode: 1,
        settings: { baseUrl: 'https://bingebang.sx' },
        routes: ({ url }) => {
            if (url.startsWith('https://api.themoviedb.org/3/tv/76479')) {
                return { status: 200, body: JSON.stringify({ name: 'The Boys', original_name: 'The Boys', first_air_date: '2019-07-25' }) };
            }
            if (url.startsWith('https://bingebang.sx/api/search/tv')) return { status: 200, body: fixture('search-the-boys.json') };
            if (url === 'https://bingebang.sx/tv/play/the-boys-azkuo5/2/1') return { status: 200, body: fixture('play-episode.html') };
            if (url === 'https://bingebang.sx/api/player/sources') return { status: 200, body: fixture('sources.json') };
            if (url.includes('/api/player/resolve?src=server-4k')) return { status: 200, body: fixture('resolve-server-4k.json') };
            if (url.includes('/api/player/resolve?src=server-progressive')) return { status: 200, body: fixture('resolve-server-progressive.json') };
            if (url === 'https://os.bingebangstream.online/fixture-4k.m3u8') return { status: 200, body: M3U8 };
            if (url.includes('/api/player/resolve?src=server-unavailable')) return { status: 200, body: fixture('resolve-server-unavailable.json') };
            return { status: 404, body: '' };
        }
    });
    assert.ok(okRun.results.length >= 1);
    assert.ok(okRun.calls.some((c) => c.url === 'https://bingebang.sx/tv/play/the-boys-azkuo5/2/1'));

    const badRun = await runPlugin({
        tmdbId: '76479',
        mediaType: 'tv',
        season: 2,
        episode: 1,
        settings: { baseUrl: 'https://bingebang.sx' },
        routes: ({ url }) => {
            if (url.startsWith('https://api.themoviedb.org/3/tv/76479')) {
                return { status: 200, body: JSON.stringify({ name: 'The Boys', release_date: '2019-07-25' }) };
            }
            if (url.startsWith('https://bingebang.sx/api/search/tv')) {
                // Return only wrong-episode-capable item (single result)
                return { status: 200, body: fixture('search-the-boys.json') };
            }
            if (url.includes('/tv/play/the-boys-azkuo5')) return { status: 200, body: fixture('play-wrong-episode.html') };
            if (url === 'https://bingebang.sx/api/player/sources') return { status: 200, body: fixture('sources.json') };
            return { status: 404, body: '' };
        }
    });
    assert.deepEqual(badRun.results, [], 'wrong episode config (S01E01 instead of S02E01) must be rejected');
    assert.equal(badRun.calls.filter((c) => c.url === 'https://bingebang.sx/api/player/sources').length, 0, 'sources not queried for wrong episode');
});

test('explore HTML fallback used when /api/search is blocked', async () => {
    const exploreHtml = `<!doctype html><html><body>
    <div id="results">
      <a href="/movie/watch/inception-the-cobol-job-2010-27hkf6"><span>Inception: The Cobol Job</span> <span>Action · 2010</span></a>
      <a href="/movie/watch/inception-2010-uyknsn"><img src="/p.jpg"> <strong>Inception</strong> <span>Action · 2010</span></a>
      <a href="/tv/watch/the-matrix-show-123"><strong>Matrix Show</strong></a>
    </div></body></html>`;
    const { results } = await runPlugin({
        tmdbId: '27205',
        mediaType: 'movie',
        settings: { baseUrl: 'https://bingebang.sx' },
        routes: ({ url }) => {
            if (url.startsWith('https://api.themoviedb.org/3/movie/27205')) {
                return { status: 200, body: JSON.stringify({ title: 'Inception', release_date: '2010-07-15' }) };
            }
            if (url.startsWith('https://bingebang.sx/api/search/')) return { status: 403, body: 'Forbidden' };
            if (url.startsWith('https://bingebang.sx/explore?type=movie')) return { status: 200, body: exploreHtml };
            if (url === 'https://bingebang.sx/movie/play/inception-2010-uyknsn') return { status: 200, body: fixture('play-movie.html') };
            if (url === 'https://bingebang.sx/api/player/sources') return { status: 200, body: fixture('sources.json') };
            if (url.includes('/api/player/resolve?src=server-4k')) return { status: 200, body: fixture('resolve-server-4k.json') };
            if (url.includes('/api/player/resolve?src=server-progressive')) return { status: 200, body: fixture('resolve-server-progressive.json') };
            if (url === 'https://os.bingebangstream.online/fixture-4k.m3u8') return { status: 200, body: M3U8 };
            return { status: 404, body: '' };
        }
    });
    assert.ok(results.length >= 1, 'fallback explore HTML yielded stream');
});

test('Turnstile / Cloudflare gate on /play returns [] cleanly without touching sources API', async () => {
    const { results, calls } = await runPlugin({
        tmdbId: '27205',
        mediaType: 'movie',
        settings: { baseUrl: 'https://bingebang.sx' },
        routes: ({ url }) => {
            if (url.startsWith('https://api.themoviedb.org/')) return { status: 200, body: JSON.stringify({ title: 'Inception' }) };
            if (url.startsWith('https://bingebang.sx/api/search/')) return { status: 200, body: fixture('search-inception.json') };
            if (url.includes('/movie/play/')) {
                return {
                    status: 403,
                    headers: { 'cf-mitigated': 'challenge' },
                    body: '<html><head><title>Just a moment...</title><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script></head><body>Quick check before you watch</body></html>'
                };
            }
            return { status: 200, body: '' };
        }
    });
    assert.deepEqual(results, []);
    assert.equal(calls.filter((c) => c.url.includes('/api/player/sources')).length, 0);
});

test('Cloudflare on the first play candidate does not prevent trying the second candidate', async () => {
    const twoResults = {
        results: [
            { id: 41, media_type: 'movie', title: 'Inception', year: 2010, play_url: '/movie/play/inception-2010-uyknsn' },
            { id: 42, media_type: 'movie', title: 'Inception', year: 2010, play_url: '/movie/play/inception-alt-2010-abc123' }
        ]
    };
    const { results, calls, warnings } = await runPlugin({
        tmdbId: '27205',
        mediaType: 'movie',
        settings: { baseUrl: 'https://bingebang.sx' },
        routes: ({ url, method }) => {
            if (url.startsWith('https://api.themoviedb.org/')) return { status: 200, body: JSON.stringify({ title: 'Inception', release_date: '2010-07-15' }) };
            if (url.startsWith('https://bingebang.sx/api/search/')) return { status: 200, body: JSON.stringify(twoResults) };
            if (url === 'https://bingebang.sx/movie/play/inception-2010-uyknsn') {
                return {
                    status: 403,
                    headers: { 'cf-mitigated': 'challenge' },
                    body: '<title>Just a moment...</title><script src="https://challenges.cloudflare.com/turnstile/v0/api.js"></script>'
                };
            }
            if (url === 'https://bingebang.sx/movie/play/inception-alt-2010-abc123') return { status: 200, body: fixture('play-movie.html') };
            if (url === 'https://bingebang.sx/api/player/env' && method === 'POST') return { status: 200, body: '{"ok":true}' };
            if (url === 'https://bingebang.sx/api/player/sources') return { status: 200, body: fixture('sources.json') };
            if (url.includes('/api/player/resolve?src=server-4k')) return { status: 200, body: fixture('resolve-server-4k.json') };
            if (url.includes('/api/player/resolve?src=server-progressive')) return { status: 200, body: fixture('resolve-server-progressive.json') };
            if (url === 'https://os.bingebangstream.online/fixture-4k.m3u8') return { status: 200, body: M3U8 };
            return { status: 404, body: '' };
        }
    });

    assert.deepEqual(results.map((r) => r.name), ['Yildun', 'Wezen']);
    assert.ok(calls.some((c) => c.url === 'https://bingebang.sx/movie/play/inception-alt-2010-abc123'));
    assert.ok(calls.some((c) => c.url === 'https://bingebang.sx/api/player/sources'));
    assert.ok(warnings.some((w) => w.includes('Cloudflare/Turnstile')));
});

test('search-absent fixture returns empty array', async () => {
    const { results } = await runPlugin({
        tmdbId: '603',
        mediaType: 'movie',
        settings: { baseUrl: 'https://bingebang.sx' },
        routes: ({ url }) => {
            if (url.startsWith('https://api.themoviedb.org/')) return { status: 200, body: JSON.stringify({ title: 'NonExistentTitleXYZ' }) };
            if (url.startsWith('https://bingebang.sx/api/search/')) return { status: 200, body: fixture('search-absent.json') };
            return { status: 200, body: '' };
        }
    });
    assert.deepEqual(results, []);
});

test('invalid inputs return [] without making network calls', async () => {
    for (const args of [
        { tmdbId: 'not-a-number', mediaType: 'movie' },
        { tmdbId: '', mediaType: 'movie' },
        { tmdbId: '603', mediaType: 'banana' }
    ]) {
        const { results, calls } = await runPlugin({ ...args, routes: () => ({ status: 200, body: '{}' }) });
        assert.deepEqual(results, []);
        assert.equal(calls.length, 0);
    }
});

test('network errors (bridge status 0 or thrown fetch) return [] without throwing', async () => {
    const bridgeDead = await runPlugin({
        tmdbId: '603',
        mediaType: 'movie',
        routes: () => undefined // resolves to status 0 like ARVIO bridge on socket errors
    });
    assert.deepEqual(bridgeDead.results, []);

    const thrown = await runPlugin({
        tmdbId: '603',
        mediaType: 'movie',
        fetchBehavior: 'throw', // fetch rejects (defensive try/catch check)
        routes: () => null
    });
    assert.deepEqual(thrown.results, []);
});

test('Plain non-Cloudflare 403 on first /play candidate is NOT treated as Turnstile: second candidate tried', async () => {
    const twoResults = {
        results: [
            { id: 41, media_type: 'movie', title: 'Inception', year: 2010, play_url: '/movie/play/inception-2010-uyknsn' },
            { id: 42, media_type: 'movie', title: 'Inception', year: 2010, play_url: '/movie/play/inception-alt-2010-abc123' }
        ]
    };
    // Both candidates score high; the first returns plain non-CF 403, the second serves a valid play page.
    const { results, calls } = await runPlugin({
        tmdbId: '27205',
        mediaType: 'movie',
        settings: { baseUrl: 'https://bingebang.sx' },
        routes: ({ url }) => {
            if (url.startsWith('https://api.themoviedb.org/')) return { status: 200, body: JSON.stringify({ title: 'Inception', release_date: '2010-07-15' }) };
            if (url.startsWith('https://bingebang.sx/api/search/')) return { status: 200, body: JSON.stringify(twoResults) };
            if (url === 'https://bingebang.sx/movie/play/inception-2010-uyknsn') return { status: 403, body: 'Forbidden by WAF rule 1010 (not a challenge page)' };
            if (url === 'https://bingebang.sx/movie/play/inception-alt-2010-abc123') return { status: 200, body: fixture('play-movie.html') };
            if (url === 'https://bingebang.sx/api/player/sources') return { status: 200, body: fixture('sources.json') };
            if (url.includes('/api/player/resolve?src=server-4k')) return { status: 200, body: fixture('resolve-server-4k.json') };
            if (url.includes('/api/player/resolve?src=server-progressive')) return { status: 200, body: fixture('resolve-server-progressive.json') };
            if (url === 'https://os.bingebangstream.online/fixture-4k.m3u8') return { status: 200, body: M3U8 };
            return { status: 404, body: '' };
        }
    });
    assert.equal(results.length, 2, 'second candidate succeeded after plain 403 on first');
    assert.ok(calls.some((c) => c.url === 'https://bingebang.sx/movie/play/inception-alt-2010-abc123'));
});

test('Resolve returning bingeapi / embed / play URLs instead of direct media is rejected', async () => {
    const { results } = await runPlugin({
        tmdbId: '27205',
        mediaType: 'movie',
        settings: { baseUrl: 'https://bingebang.sx', maxServers: 3 },
        routes: ({ url }) => {
            if (url.startsWith('https://api.themoviedb.org/')) return { status: 200, body: JSON.stringify({ title: 'Inception', release_date: '2010-07-15' }) };
            if (url.startsWith('https://bingebang.sx/api/search/movie')) return { status: 200, body: fixture('search-inception.json') };
            if (url === 'https://bingebang.sx/movie/play/inception-2010-uyknsn') return { status: 200, body: fixture('play-movie.html') };
            if (url === 'https://bingebang.sx/api/player/sources') {
                return { status: 200, body: JSON.stringify({ ok: true, servers: [{ id: 's1', label: 'Sirius' }, { id: 's2', label: 'Markab' }, { id: 's3', label: 'Yildun' }] }) };
            }
            if (url.includes('src=s1')) return { status: 200, body: JSON.stringify({ ok: true, url: 'https://bingeapi.com/embed/123', type: 'iframe' }) };
            if (url.includes('src=s2')) return { status: 200, body: JSON.stringify({ ok: true, url: 'https://bingeapi.st/v/456', type: 'player' }) };
            if (url.includes('src=s3')) return { status: 200, body: JSON.stringify({ ok: true, url: 'https://bingeapi.com/play/page-1' }) };
            return { status: 404, body: '' };
        }
    });
    assert.deepEqual(results, []);
});

test('Dynamic ticket end-to-end (custom XOR k/d, encrypted sources/resolve, .txt playlist verification)', async () => {
    const ticket = 'dynamic-live-ticket-2026';
    const playHtml = xorHtml(`window.__BB_PLAYER__ = { ticket: "${ticket}", mediaType: "movie", season: 0, episode: 0, sourcesUrl: "/api/player/sources", obfHosts: ["cdn.example"] };`);
    const serversBody = encryptEnvelope(JSON.stringify({
        ok: true,
        servers: [
            { id: 'tok-one', label: 'Yildun', quality: 'FULL HD' },
            { id: 'tok-two', label: 'Markab', quality: 'FULL HD' },
            { id: 'tok-three', label: 'Vega', quality: '4K ULTRA HD' }
        ]
    }), ticket);

    const { results, calls } = await runPlugin({
        tmdbId: '603',
        mediaType: 'movie',
        settings: { baseUrl: 'https://bingebang.sx', maxServers: 3 },
        routes: ({ url }) => {
            if (url.startsWith('https://api.themoviedb.org/3/movie/603')) return { status: 200, body: JSON.stringify({ title: 'The Matrix', release_date: '1999-03-31' }) };
            if (url.startsWith('https://bingebang.sx/api/search/movie')) {
                return { status: 200, body: JSON.stringify({ results: [{ id: 99, media_type: 'movie', title: 'The Matrix', year: 1999, url: '/movie/watch/the-matrix-1999-abc123', play_url: '/movie/play/the-matrix-1999-abc123' }] }) };
            }
            if (url === 'https://bingebang.sx/movie/play/the-matrix-1999-abc123') return { status: 200, body: playHtml };
            if (url === 'https://bingebang.sx/api/player/sources') return { status: 200, body: serversBody };
            if (url.includes('/api/player/resolve?src=tok-one')) {
                return { status: 200, body: encryptEnvelope(JSON.stringify({ ok: true, url: 'https://cdn.example/path/master.txt?sig=1', type: 'hls' }), ticket) };
            }
            if (url.includes('/api/player/resolve?src=tok-two')) {
                return { status: 200, body: encryptEnvelope(JSON.stringify({ ok: true, url: 'https://cdn.example/embed-viewer.txt', type: 'hls' }), ticket) };
            }
            if (url.includes('/api/player/resolve?src=tok-three')) {
                // Plain JSON response variant (supported alongside {"enc":...})
                return { status: 200, body: JSON.stringify({ ok: true, url: 'https://cdn.example/direct/master.m3u8', type: 'hls' }) };
            }
            if (url.startsWith('https://cdn.example/path/master.txt')) {
                return { status: 200, body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=4000000\nindex_1.m3u8\n' };
            }
            if (url.startsWith('https://cdn.example/embed-viewer.txt')) {
                return { status: 200, body: '<!DOCTYPE html><html><body><iframe src="/player/iframe1"></iframe></body></html>' };
            }
            if (url === 'https://cdn.example/direct/master.m3u8') {
                return { status: 200, body: M3U8 };
            }
            return { status: 404, body: '' };
        }
    });

    assert.equal(results.length, 2);
    assert.deepEqual(results.map((r) => r.title).sort(), ['Vega', 'Yildun']);
    for (const r of results) assert.equal(r.title, r.name, 'exact label in both name and title');
    // master.txt with real #EXTM3U body -> marked HLS with #.m3u8 fragment, fragment never sent in HTTP requests
    const txtStream = results.find((r) => r.url.includes('master.txt'));
    assert.ok(txtStream, 'verified #EXTM3U .txt playlist included');
    assert.ok(txtStream.url.endsWith('#.m3u8'), 'fragment .m3u8 appended for ARVIO HLS detection');
    assert.ok(!calls.some((c) => c.url.includes('#.m3u8')), 'fragment is never sent on network fetches');

    const badTxt = results.find((r) => r.url.includes('embed-viewer.txt'));
    assert.equal(badTxt, undefined, '.txt containing HTML iframe is rejected');

    const plainJson = results.find((r) => r.url === 'https://cdn.example/direct/master.m3u8');
    assert.ok(plainJson, 'plain JSON resolve response accepted');

    // Verify resolve requests used fresh dynamic ticket
    const resCall = calls.find((c) => c.url.includes('src=tok-one'));
    assert.equal(resCall.headers['X-BB-Ticket'], ticket);
});


// ---------------- Additional tests: exact 10 labels, budget and HLS verification ----------------

const WANTED = ['Sirius', 'Markab', 'Yildun', 'Vega', 'Canopus', 'Regulus', 'Wezen', 'Mira', 'Botein', 'Aldebaran'];
const DEFAULT_PLAY_URL = 'https://bingebang.sx/movie/play/inception-2010-uyknsn';

async function runServersCase({ servers, settings = {}, resolveBody, cdnHandler } = {}) {
    const routes = ({ url, method, headers }) => {
        if (url.startsWith('https://api.themoviedb.org/3/movie/27205')) {
            return { status: 200, body: JSON.stringify({ title: 'Inception', original_title: 'Inception', release_date: '2010-07-15' }) };
        }
        if (url.startsWith('https://bingebang.sx/api/search/movie')) return { status: 200, body: fixture('search-inception.json') };
        if (url === DEFAULT_PLAY_URL) return { status: 200, body: fixture('play-movie.html') };
        if (url === 'https://bingebang.sx/api/player/env' && method === 'POST') return { status: 200, body: '{"ok":true}' };
        if (url === 'https://bingebang.sx/api/player/sources') {
            return { status: 200, body: JSON.stringify({ ok: true, servers }) };
        }
        if (url.startsWith('https://bingebang.sx/api/player/resolve?')) {
            const src = new URL(url).searchParams.get('src');
            const custom = resolveBody ? resolveBody(src) : undefined;
            if (custom) return custom;
            return { status: 200, body: JSON.stringify({ ok: true, url: 'https://cdn.example/hls/' + src + '/master.m3u8', type: 'hls' }) };
        }
        if (url.startsWith('https://cdn.example/') || url.startsWith('https://cdn-alt.example/')) {
            if (cdnHandler) return cdnHandler(url, headers);
            return { status: 200, body: M3U8 };
        }
        return undefined; // status 0 on unexpected endpoints
    };
    return runPlugin({
        tmdbId: '27205',
        mediaType: 'movie',
        settings: Object.assign({ baseUrl: 'https://bingebang.sx' }, settings),
        routes
    });
}

test('Cloudflare on /sources is reported instead of being mistaken for an empty server list', async () => {
    const { results, calls, warnings } = await runPlugin({
        tmdbId: '27205',
        mediaType: 'movie',
        settings: { baseUrl: 'https://bingebang.sx' },
        routes: ({ url }) => {
            if (url.startsWith('https://api.themoviedb.org/')) return { status: 200, body: JSON.stringify({ title: 'Inception', release_date: '2010-07-15' }) };
            if (url.startsWith('https://bingebang.sx/api/search/')) return { status: 200, body: fixture('search-inception.json') };
            if (url === DEFAULT_PLAY_URL) return { status: 200, body: fixture('play-movie.html') };
            if (url === 'https://bingebang.sx/api/player/sources') {
                return { status: 403, headers: { 'cf-mitigated': 'challenge' }, body: '<title>Just a moment...</title>' };
            }
            return { status: 404, body: '' };
        }
    });
    assert.deepEqual(results, []);
    assert.ok(!calls.some((c) => c.url.includes('/api/player/resolve?')));
    assert.ok(warnings.some((w) => w.includes('/api/player/sources gated by Cloudflare/Turnstile')));
});

test('Cloudflare on one resolve skips only that server and tries the others', async () => {
    const { results, warnings } = await runServersCase({
        servers: [
            { label: 'Sirius', src: 'blocked' },
            { label: 'Markab', src: 'available' }
        ],
        resolveBody: (src) => src === 'blocked' ? {
            status: 403,
            headers: { 'cf-mitigated': 'challenge' },
            body: '<title>Just a moment...</title>'
        } : undefined,
        cdnHandler: () => ({ status: 200, body: M3U8 })
    });
    assert.deepEqual(results.map((r) => r.name), ['Markab']);
    assert.ok(warnings.some((w) => w.includes('/api/player/resolve gated by Cloudflare/Turnstile')));
});

test('Exact 10 labels: returns all 10 by default in requested order, title === name, never touches other servers', async () => {
    const shuffledWanted = [...WANTED].reverse();
    const servers = [];
    for (const label of shuffledWanted) {
        servers.push({ id: 'id-' + label, label, quality: '4K ULTRA HD', source_url: 'src-' + label });
        // Interleave non-requested stars, wrong casing, decorated labels and missing labels:
        servers.push({ label: 'Fomalhaut', src: 'src-Fomalhaut' });
        servers.push({ label: 'Rigel', src: 'src-Rigel' });
    }
    servers.push({ label: 'sirius', src: 'src-lowercase' });
    servers.push({ label: 'Sirius Extra', src: 'src-decorated' });
    servers.push({ label: 'vega', src: 'src-lower-vega' });
    servers.push({ label: '', src: 'src-empty-label' });
    servers.push({ id: 'idless-nolabel' }); // no label at all -> must never become "Server N"

    const { results, calls } = await runServersCase({ servers });

    assert.deepEqual(results.map((r) => r.name), WANTED, 'all 10 requested labels returned by default (not 8), in allowlist order');
    for (const r of results) {
        assert.equal(r.title, r.name, 'title === name === exact label');
        assert.ok(WANTED.includes(r.title));
    }
    const resolvedSrcs = calls
        .filter((c) => c.url.startsWith('https://bingebang.sx/api/player/resolve?'))
        .map((c) => new URL(c.url).searchParams.get('src'))
        .sort();
    assert.deepEqual(resolvedSrcs, WANTED.map((l) => 'src-' + l).sort(), 'non-requested labels never hit /resolve (saves budget)');
});

test('Duplicate site labels deduplicated; maxServers clamps to 1..10 among requested labels only', async () => {
    const servers = [
        { label: 'Yildun', src: 'y1' },
        { label: 'Sirius', src: 's1' },
        { label: 'Sirius', src: 's1-duplicate' },
        { label: 'Markab', src: 'm1' }
    ];
    const dupRun = await runServersCase({ servers });
    assert.deepEqual(dupRun.results.map((r) => r.name), ['Sirius', 'Markab', 'Yildun']);
    assert.ok(!dupRun.calls.some((c) => c.url.includes('src=s1-duplicate')), 'second duplicate Sirius entry never resolved');

    const limitRun = await runServersCase({ servers, settings: { maxServers: 2 } });
    assert.deepEqual(limitRun.results.map((r) => r.name), ['Sirius', 'Markab']);

    const capRun = await runServersCase({
        servers: WANTED.map((label, i) => ({ label, src: 'w' + i })),
        settings: { maxServers: 50 } // above maximum -> clamped to 10
    });
    assert.equal(capRun.results.length, 10);
});

test('deep_check=true (default) checks normal .m3u8, tries Referer variants, drops HTML m3u8, leaves MP4 untouched', async () => {
    const servers = [
        { label: 'Sirius', src: 'bad-html' },
        { label: 'Markab', src: 'ref-needs-playpage' },
        { label: 'Yildun', src: 'ok-home' },
        { label: 'Vega', src: 'mp4-progressive' }
    ];
    const { results, calls } = await runServersCase({
        servers,
        resolveBody: (src) => {
            if (src === 'bad-html') return { status: 200, body: JSON.stringify({ ok: true, url: 'https://cdn.example/bad.m3u8', type: 'hls' }) };
            if (src === 'ref-needs-playpage') return { status: 200, body: JSON.stringify({ ok: true, url: 'https://cdn-alt.example/needs-play.m3u8', type: 'hls' }) };
            if (src === 'ok-home') return { status: 200, body: JSON.stringify({ ok: true, url: 'https://cdn.example/ok.m3u8', type: 'hls' }) };
            return { status: 200, body: JSON.stringify({ ok: true, url: 'https://cdn.example/movie.mp4', type: 'progressive' }) };
        },
        cdnHandler: (url, headers) => {
            if (url === 'https://cdn.example/bad.m3u8') {
                // Try the home Referer explicitly (default headers always includes base/ -> test HTML on all variants except alt origin)
                if (headers['Referer'] === 'https://bingebang.sx/') return { status: 200, body: '<html><body>Not a playlist</body></html>' };
                return { status: 403, body: 'Forbidden' };
            }
            if (url === 'https://cdn-alt.example/needs-play.m3u8') {
                if (headers['Referer'] === DEFAULT_PLAY_URL) return { status: 200, body: M3U8 };
                return { status: 403, body: 'Forbidden' };
            }
            if (url === 'https://cdn.example/ok.m3u8') {
                if (headers['Referer'] === 'https://bingebang.sx/') return { status: 200, body: M3U8 };
                return { status: 403, body: 'Forbidden' };
            }
            return { status: 404, body: 'unexpected fetch to non-playlist URL' };
        }
    });

    assert.deepEqual(results.map((r) => r.name), ['Markab', 'Yildun', 'Vega']);
    const markab = results.find((r) => r.name === 'Markab');
    assert.equal(markab.headers['Referer'], DEFAULT_PLAY_URL, 'player receives the exact Referer that passed #EXTM3U probe');
    assert.equal(markab.headers['User-Agent'], results.find((r) => r.name === 'Yildun').headers['User-Agent']);
    const yildun = results.find((r) => r.name === 'Yildun');
    assert.equal(yildun.headers['Referer'], 'https://bingebang.sx/');
    const vega = results.find((r) => r.name === 'Vega');
    assert.equal(vega.url, 'https://cdn.example/movie.mp4', 'MP4 URL never gets #.m3u8 fragment appended');
    assert.ok(!calls.some((c) => c.url === 'https://cdn.example/movie.mp4'), 'MP4 progressive link is not downloaded by deep_check');
});

test('deep_check=false skips probe on plain .m3u8 but .txt wrappers are still verified with #EXTM3U', async () => {
    const servers = [
        { label: 'Sirius', src: 'plain-hls' },
        { label: 'Markab', src: 'bad-txt' },
        { label: 'Yildun', src: 'good-txt' }
    ];
    const { results, calls } = await runServersCase({
        servers,
        settings: { deep_check: false },
        resolveBody: (src) => {
            if (src === 'plain-hls') return { status: 200, body: JSON.stringify({ ok: true, url: 'https://cdn.example/plain.m3u8', type: 'hls' }) };
            if (src === 'bad-txt') return { status: 200, body: JSON.stringify({ ok: true, url: 'https://cdn.example/viewer.txt', type: 'hls' }) };
            return { status: 200, body: JSON.stringify({ ok: true, url: 'https://cdn.example/list.txt?sig=1', type: 'hls' }) };
        },
        cdnHandler: (url) => {
            if (url === 'https://cdn.example/viewer.txt') return { status: 200, body: '<html><iframe src="/embed/1"></iframe></html>' };
            if (url.startsWith('https://cdn.example/list.txt')) return { status: 200, body: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nv.m3u8\n' };
            return { status: 404, body: 'unmocked' };
        }
    });

    assert.deepEqual(results.map((r) => r.name), ['Sirius', 'Yildun']);
    assert.equal(results[0].url, 'https://cdn.example/plain.m3u8');
    assert.ok(!calls.some((c) => c.url === 'https://cdn.example/plain.m3u8'), 'plain .m3u8 not fetched when deep_check=false');
    assert.equal(results[1].url, 'https://cdn.example/list.txt?sig=1#.m3u8');
    assert.ok(!calls.some((c) => c.url.includes('#')), 'URL fragment never sent in HTTP probe requests');
});

test('Quality derived from master RESOLUTION only when site quality unknown; known quality preserved', async () => {
    const master720And1080 = '#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1280x720\n720.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080\n1080.m3u8\n';
    const { results } = await runServersCase({
        servers: [
            { label: 'Sirius', src: 'no-q' },
            { label: 'Markab', src: 'k4-q', quality: '4K ULTRA HD' }
        ],
        cdnHandler: () => ({ status: 200, body: master720And1080 })
    });
    assert.equal(results.find((r) => r.name === 'Sirius').quality, '1080p', 'quality read from max RESOLUTION in verified master');
    assert.equal(results.find((r) => r.name === 'Markab').quality, '2160p');
});
