import test from 'node:test';
import assert from 'node:assert/strict';
import { runProvider } from '../test-utils.mjs';

const BASE = 'https://icv.test';
const IMDb = 'tt0133093';
const TV_IMDB = 'tt0903747';
const HASH1 = '0123456789abcdef0123456789abcdef01234567';
const HASH2 = 'f'.repeat(40);
const HASH3 = '1'.repeat(40);
const MAP = JSON.stringify({ 'movie:603': IMDb, 'tv:1396': TV_IMDB });
const settings = (extra = {}) => ({ baseUrl: BASE, imdbMap: MAP, ...extra });
const movieEndpoint = `${BASE}/stream/movie/${IMDb}.json`;
const MAGNET = 'magnet:?xt=urn:btih:' + HASH1.toUpperCase() +
    '&dn=Matrix&tr=' + encodeURIComponent('udp://tracker.example:1337/announce');

function torrentRoute(streams) {
    return { [movieEndpoint]: { status: 200, body: { streams } } };
}

test('IlCorsaroViola returns normalized torrent streams with a compatibility magnet and explicit metadata', async () => {
    const { result, calls } = await runProvider('ilcorsaroviola/IlCorsaroViola.js', {
        tmdbId: '603',
        settings: settings(),
        routes: torrentRoute([
            {
                title: 'Matrix 2160p ITA ENG',
                name: '2160p',
                infoHash: HASH1.toUpperCase(),
                fileIdx: 2,
                sources: [
                    'tracker:udp://tracker.example:1337/announce',
                    'http://tracker2.example/announce',
                    `dht:${HASH1}`,
                ],
                _meta: { quality: '2160p', seeders: '42', peers: 7 },
                size: 1073741824,
                filename: 'Matrix.2160p.mkv',
                language: 'ITA, ENG',
                description: 'Multi audio',
            },
            { title: 'duplicate', infoHash: HASH1, fileIdx: 2 },
            {
                title: 'Nested Stremio URL with magnet',
                url: { url: MAGNET },
                fileIndex: '1',
                behaviorHints: { language: 'ITA' },
            },
            { title: 'Direct MP4', url: 'https://media.example.test/movie.mp4' },
            { title: 'External only', externalUrl: 'https://media.example.test/external.mp4' },
            { title: 'Bad hash', infoHash: 'not-a-hash' },
            { title: 'Paypal upgrade', infoHash: HASH2 },
        ]),
    });

    assert.equal(result.length, 2);
    const stream = result[0];
    assert.equal(stream.provider, 'IlCorsaroViola');
    assert.equal(stream.infoHash, HASH1);
    assert.ok(stream.url.startsWith(`magnet:?xt=urn:btih:${HASH1}`));
    assert.ok(stream.url.includes(encodeURIComponent('udp://tracker.example:1337/announce')));
    assert.ok(stream.url.includes(encodeURIComponent('http://tracker2.example/announce')));
    assert.equal(stream.fileIdx, 2);
    assert.equal(result[1].url, MAGNET);
    assert.equal(result[1].infoHash, HASH1);
    assert.equal(result[1].fileIdx, 1);
    assert.equal(result[1].language, 'ITA');
    assert.equal(stream.quality, '2160p');
    assert.equal(stream.language, 'ITA, ENG');
    assert.equal(stream.seeders, 42);
    assert.equal(stream.peers, 7);
    assert.equal(stream.size, '1.00 GB');
    assert.equal(stream.filename, 'Matrix.2160p.mkv');
    assert.deepEqual(stream.sources, [
        'tracker:udp://tracker.example:1337/announce',
        'tracker:http://tracker2.example/announce',
    ]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, movieEndpoint);
    assert.equal(calls[0].options.redirect, 'error');
    assert.equal(calls[0].options.arvioPublicOnly, true);
});

test('IlCorsaroViola keeps distinct hash-only torrents usable by older ARVIO parsers', async () => {
    const { result } = await runProvider('ilcorsaroviola/IlCorsaroViola.js', {
        tmdbId: '603',
        settings: settings(),
        routes: torrentRoute([
            { title: 'First torrent', infoHash: HASH1, fileIdx: 0 },
            { title: 'Second file of same torrent', infoHash: HASH1, fileIdx: 1 },
            { title: 'Second torrent', infoHash: HASH2, fileIdx: 0 },
            { title: 'Duplicate first torrent', infoHash: HASH1, fileIdx: 0 },
        ]),
    });

    assert.equal(result.length, 3);
    assert.deepEqual(result.map((stream) => stream.infoHash), [HASH1, HASH1, HASH2]);
    assert.deepEqual(result.map((stream) => stream.fileIdx), [0, 1, 0]);
    assert.equal(new Set(result.map((stream) => stream.url)).size, 3);
    for (const stream of result) {
        assert.match(stream.url, /^magnet:\?xt=urn:btih:[0-9a-f]{40}&dn=/);
    }
});

test('IlCorsaroViola accepts magnet, bare BTIH and safe .torrent URLs but rejects other links', async () => {
    const torrentUrl = 'https://media.example.test/files/movie.torrent?token=abc';
    const { result } = await runProvider('ilcorsaroviola/IlCorsaroViola.js', {
        tmdbId: '603',
        settings: settings(),
        routes: torrentRoute([
            {
                title: 'Magnet source',
                url: MAGNET,
                fileIndex: '0',
                trackers: ['udp://tracker2.example:80/announce'],
                behaviorHints: { filename: 'Magnet.mkv', language: 'ITA' },
            },
            { title: 'Bare hash', url: HASH2.toUpperCase(), fileIdx: 0 },
            { title: 'Conflicting bare hash', url: HASH2, infoHash: HASH1 },
            { title: 'Torrent file', url: torrentUrl, infoHash: HASH3 },
            { title: 'Insecure torrent', url: 'http://media.example.test/movie.torrent' },
            { title: 'External magnet', externalUrl: MAGNET },
            { title: 'Direct media', url: 'https://media.example.test/movie.mp4' },
        ]),
    });

    assert.equal(result.length, 3);
    assert.equal(result[0].url, MAGNET);
    assert.equal(result[0].infoHash, HASH1);
    assert.equal(result[0].fileIdx, 0);
    assert.equal(result[0].filename, 'Magnet.mkv');
    assert.equal(result[0].language, 'ITA');
    assert.ok(result[0].sources.includes('tracker:udp://tracker.example:1337/announce'));
    assert.ok(result[0].sources.includes('tracker:udp://tracker2.example:80/announce'));
    assert.equal(result[1].infoHash, HASH2);
    assert.ok(result[1].url.startsWith(`magnet:?xt=urn:btih:${HASH2}&dn=`));
    assert.equal(result[2].url, torrentUrl);
    assert.equal(result[2].infoHash, HASH3);
});

test('IlCorsaroViola maps TV season and episode to the Stremio series endpoint', async () => {
    const endpoint = `${BASE}/stream/series/${TV_IMDB}:1:2.json`;
    const { result, calls } = await runProvider('ilcorsaroviola/IlCorsaroViola.js', {
        tmdbId: '1396',
        mediaType: 'series',
        season: 1,
        episode: 2,
        settings: settings(),
        routes: {
            [endpoint]: { status: 200, body: { streams: [{ title: 'Episode', infoHash: HASH2, fileIdx: 0 }] } },
        },
    });

    assert.equal(result.length, 1);
    assert.equal(result[0].infoHash, HASH2);
    assert.equal(result[0].fileIdx, 0);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, endpoint);
});

test('IlCorsaroViola resolves IMDb through TMDB when no manual map is supplied', async () => {
    const { result, calls } = await runProvider('ilcorsaroviola/IlCorsaroViola.js', {
        tmdbId: '603',
        tmdbKey: 'fake-key',
        settings: { baseUrl: BASE },
        routes: {
            'https://api.themoviedb.org/3/movie/603/external_ids?api_key=fake-key': {
                status: 200,
                body: { imdb_id: IMDb },
            },
            [movieEndpoint]: { status: 200, body: { streams: [{ title: 'Matrix', infoHash: HASH1 }] } },
        },
    });

    assert.equal(result.length, 1);
    assert.equal(calls[0].url, 'https://api.themoviedb.org/3/movie/603/external_ids?api_key=fake-key');
    assert.equal(calls[1].url, movieEndpoint);
});

test('IlCorsaroViola uses the public TMDB page fallback without embedding an API key', async () => {
    const pageUrl = 'https://www.themoviedb.org/movie/603?language=en';
    const canonicalUrl = 'https://www.themoviedb.org/movie/603-the-matrix?language=en';
    const { result, calls } = await runProvider('ilcorsaroviola/IlCorsaroViola.js', {
        tmdbId: '603',
        settings: { baseUrl: BASE },
        routes: async (request) => {
            if (request.url === pageUrl) {
                return { status: 302, body: '', headers: { Location: '/movie/603-the-matrix?language=en' } };
            }
            if (request.url === canonicalUrl) {
                return { status: 200, body: '<a href="https://www.imdb.com/title/tt0133093/">IMDb</a>' };
            }
            if (request.url === movieEndpoint) {
                return { status: 200, body: { streams: [{ title: 'Matrix', infoHash: HASH1 }] } };
            }
            return { status: 404, body: '' };
        },
    });

    assert.equal(result.length, 1);
    assert.equal(calls.length, 4);
    assert.equal(calls[0].url, `${BASE}/stream/movie/603.json`);
    assert.equal(calls[0].options.redirect, 'error');
    assert.equal(calls[0].options.arvioPublicOnly, true);
    assert.equal(calls[1].url, pageUrl);
    assert.equal(calls[2].url, canonicalUrl);
    assert.equal(calls[1].options.redirect, 'follow');
    assert.equal(calls[1].options.arvioPublicOnly, true);
    assert.equal(calls[2].options.redirect, 'follow');
    assert.equal(calls[2].options.arvioPublicOnly, true);
    assert.equal(calls[3].url, movieEndpoint);
    assert.ok(!calls.some((call) => /api_key=/.test(call.url)));
});

test('IlCorsaroViola rejects TMDB metadata redirects to another host', async () => {
    const pageUrl = 'https://www.themoviedb.org/movie/603?language=en';
    const { result, calls } = await runProvider('ilcorsaroviola/IlCorsaroViola.js', {
        tmdbId: '603',
        settings: { baseUrl: BASE },
        routes: async (request) => {
            if (request.url === pageUrl) {
                return { status: 302, body: '', headers: { Location: 'https://example.com/movie/603' } };
            }
            return { status: 404, body: '' };
        },
    });

    assert.deepEqual(result, []);
    assert.equal(calls.length, 3);
    assert.equal(calls[0].url, `${BASE}/stream/movie/603.json`);
    assert.equal(calls[1].url, pageUrl);
    assert.equal(calls[2].url, `${BASE}/stream/movie/tmdb_603.json`);
    assert.ok(!calls.some((call) => call.url === movieEndpoint));
    assert.ok(!calls.some((call) => call.url === 'https://example.com/movie/603'));
    assert.equal(calls[1].options.arvioPublicOnly, true);
});

test('IlCorsaroViola uses bare TMDB IDs without requiring metadata mapping', async () => {
    const cases = [
        {
            tmdbId: '603', mediaType: 'movie', season: null, episode: null,
            endpoint: `${BASE}/stream/movie/603.json`,
        },
        {
            tmdbId: '1396', mediaType: 'series', season: 1, episode: 2,
            endpoint: `${BASE}/stream/series/1396:1:2.json`,
        },
    ];
    for (const item of cases) {
        const { result, calls } = await runProvider('ilcorsaroviola/IlCorsaroViola.js', {
            tmdbId: item.tmdbId,
            mediaType: item.mediaType,
            season: item.season,
            episode: item.episode,
            settings: { baseUrl: BASE },
            routes: {
                [item.endpoint]: { status: 200, body: { streams: [{ title: 'TMDB result', infoHash: HASH1 }] } },
            },
        });
        assert.equal(result.length, 1);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, item.endpoint);
        assert.equal(calls[0].options.redirect, 'error');
        assert.equal(calls[0].options.arvioPublicOnly, true);
    }
});

test('IlCorsaroViola does not invent audio language from release titles', async () => {
    const { result } = await runProvider('ilcorsaroviola/IlCorsaroViola.js', {
        tmdbId: '603',
        settings: settings(),
        routes: torrentRoute([
            { title: 'Movie ITA ENG 1080p', infoHash: HASH1 },
            { title: 'Explicit language', infoHash: HASH2, behaviorHints: { language: 'ENG' } },
        ]),
    });

    assert.equal(result.length, 2);
    assert.ok(!Object.hasOwn(result[0], 'language'));
    assert.equal(result[1].language, 'ENG');
});

test('IlCorsaroViola rejects invalid input and unsafe endpoints without network access', async () => {
    const cases = [
        { tmdbId: 'not-a-number', settings: settings() },
        { tmdbId: '603', settings: settings({ baseUrl: 'http://icv.test' }) },
        { tmdbId: '603', settings: settings({ baseUrl: 'https://127.0.0.1' }) },
        { tmdbId: '603', settings: settings({ baseUrl: 'https://icv.test/path' }) },
        { tmdbId: '603', mediaType: 'invalid', settings: settings() },
        { tmdbId: '1396', mediaType: 'tv', season: 0, episode: 1, settings: settings() },
    ];
    for (const options of cases) {
        const { result, calls } = await runProvider('ilcorsaroviola/IlCorsaroViola.js', {
            ...options,
            routes: {},
        });
        assert.deepEqual(result, []);
        assert.equal(calls.length, 0);
    }
});

test('IlCorsaroViola returns an empty array on HTTP errors and malformed responses', async () => {
    for (const route of [
        { status: 500, body: { streams: [] } },
        { status: 200, body: '{not json' },
        { status: 200, body: { streams: 'not-an-array' } },
    ]) {
        const { result } = await runProvider('ilcorsaroviola/IlCorsaroViola.js', {
            tmdbId: '603',
            settings: settings(),
            routes: { [movieEndpoint]: route },
        });
        assert.deepEqual(result, []);
    }
});
