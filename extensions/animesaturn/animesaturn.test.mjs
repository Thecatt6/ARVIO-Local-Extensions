import test from 'node:test';
import assert from 'node:assert/strict';
import { runProvider, xorBase64 } from '../test-utils.mjs';

const BASE = 'https://animesaturn.test';
const EMBED = 'https://play.saturncdn.net/embed/5489?token=key123&expires=999';
const PLAYLIST = 'https://play.saturncdn.net/embed/5489/playlist?token=key123&expires=999';
const DIRECT = 'https://srv30.sake.streampeaker.org/video/1080.mp4?token=media';

function searchBody() {
    return { results: [
        { title: 'Naruto', url: '/anime/naruto-jrXDE', ita: false, year: '2002', type: 'TV' },
        { title: 'Naruto (ITA)', url: '/anime/naruto-ita-QJJfX', ita: true, year: '2002', type: 'TV' },
        { title: 'Boruto: Naruto Next Generations', url: '/anime/boruto-4xmat', ita: true, year: '2017', type: 'TV' },
    ] };
}

function watchBody(link = EMBED) {
    return { ok: true, servers: [{ name: 'Server principale', slug: 'serverstock', link }] };
}

test('AnimeSaturn resolves the public Saturn embed and returns the decrypted direct MP4', async () => {
    const { result, calls } = await runProvider('animesaturn/AnimeSaturn.js', {
        tmdbId: '1',
        mediaType: 'tv',
        season: 1,
        episode: 1,
        settings: { baseUrl: BASE, language: 'it', title: 'Naruto', verify: true },
        routes: {
            [`${BASE}/api/search?q=Naruto`]: { status: 200, body: searchBody() },
            [`${BASE}/api/watch/naruto-ita-QJJfX/ep-1`]: { status: 200, body: watchBody() },
            [EMBED]: { status: 200, body: '<script>window.__E = {i: 5489, k: "key123", e: 999};</script>' },
            [PLAYLIST]: { status: 200, body: { d: xorBase64(DIRECT, 'key123') } },
        },
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].url, DIRECT);
    assert.equal(result[0].quality, '1080p');
    assert.match(result[0].title, /ITA/);
    assert.equal(result[0].language, 'ITA');
    assert.equal(result[0].provider, 'AnimeSaturn');
    assert.equal(result[0].headers.Referer, EMBED);
    const playlistCall = calls.find((call) => call.url === PLAYLIST);
    assert.ok(playlistCall);
    assert.equal(playlistCall.headers['X-Requested-With'], 'XMLHttpRequest');
});

test('AnimeSaturn selects the subtitled catalog entry and accepts HLS when verification is disabled', async () => {
    const subEmbed = 'https://play.saturncdn.net/embed/6084?token=subkey&expires=1000';
    const subPlaylist = 'https://play.saturncdn.net/embed/6084/playlist?token=subkey&expires=1000';
    const subDirect = 'https://srv30.sake.streampeaker.org/video/720.m3u8';
    const { result, calls } = await runProvider('animesaturn/AnimeSaturn.js', {
        tmdbId: '1',
        mediaType: 'tv',
        season: 1,
        episode: 1,
        settings: { baseUrl: BASE, language: 'sub', title: 'Naruto', verify: false },
        routes: {
            [`${BASE}/api/search?q=Naruto`]: { status: 200, body: searchBody() },
            [`${BASE}/api/watch/naruto-jrXDE/ep-1`]: { status: 200, body: watchBody(subEmbed) },
            [subEmbed]: { status: 200, body: '<script>window.__E = {i: 6084, k: "subkey", e: 1000};</script>' },
            [subPlaylist]: { status: 200, body: { d: xorBase64(subDirect, 'subkey') } },
        },
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].url, subDirect);
    assert.match(result[0].title, /Sub ITA/);
    assert.ok(!('language' in result[0]), 'Sub ITA is not an audio-language claim without HLS evidence');
    assert.ok(calls.some((call) => call.url === `${BASE}/api/watch/naruto-jrXDE/ep-1`));
    assert.ok(!calls.some((call) => call.url === `${BASE}/api/watch/naruto-ita-QJJfX/ep-1`));
});

test('AnimeSaturn reads audio languages from a verified HLS master', async () => {
    const subEmbed = 'https://play.saturncdn.net/embed/6084?token=subkey&expires=1000';
    const subPlaylist = 'https://play.saturncdn.net/embed/6084/playlist?token=subkey&expires=1000';
    const subDirect = 'https://srv30.sake.streampeaker.org/video/720.m3u8';
    const { result, calls } = await runProvider('animesaturn/AnimeSaturn.js', {
        tmdbId: '1', mediaType: 'tv', season: 1, episode: 1,
        settings: { baseUrl: BASE, language: 'sub', title: 'Naruto', verify: true },
        routes: {
            [`${BASE}/api/search?q=Naruto`]: { status: 200, body: searchBody() },
            [`${BASE}/api/watch/naruto-jrXDE/ep-1`]: { status: 200, body: watchBody(subEmbed) },
            [subEmbed]: { status: 200, body: '<script>window.__E = {i: 6084, k: "subkey", e: 1000};</script>' },
            [subPlaylist]: { status: 200, body: { d: xorBase64(subDirect, 'subkey') } },
            [subDirect]: { status: 200, body: '#EXTM3U\n' +
                '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="ja",NAME="Japanese",DEFAULT=YES\n' +
                '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="en",NAME="English",DEFAULT=NO\n' +
                '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720,AUDIO="audio"\n' +
                'video.m3u8\n' },
        },
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].language, 'JPN, ENG');
    assert.equal(result[0].type, 'hls');
    assert.ok(calls.some((call) => call.url === subDirect));
});

test('AnimeSaturn ignores non-Saturn servers and malformed player parameters', async () => {
    const { result, calls } = await runProvider('animesaturn/AnimeSaturn.js', {
        tmdbId: '1',
        mediaType: 'tv',
        season: 1,
        episode: 1,
        settings: { baseUrl: BASE, language: 'it', title: 'Naruto' },
        routes: {
            [`${BASE}/api/search?q=Naruto`]: { status: 200, body: searchBody() },
            [`${BASE}/api/watch/naruto-ita-QJJfX/ep-1`]: {
                status: 200,
                body: watchBody('https://example.com/embed/5489?token=key123&expires=999'),
            },
        },
    });
    assert.deepEqual(result, []);
    assert.equal(calls.length, 2);
    assert.ok(!calls.some((call) => call.url.includes('example.com/embed')));
});

test('AnimeSaturn rejects same-title candidates with the wrong type or year', async () => {
    const { result, calls } = await runProvider('animesaturn/AnimeSaturn.js', {
        tmdbId: '1',
        mediaType: 'tv',
        season: 1,
        episode: 1,
        settings: { baseUrl: BASE, language: 'it', title: 'Naruto (2002)' },
        routes: {
            [`${BASE}/api/search?q=Naruto`]: { status: 200, body: { results: [
                { title: 'Naruto', url: '/anime/naruto-film', year: '2002', type: 'Movie', ita: true },
                { title: 'Naruto', url: '/anime/naruto-2020', year: '2020', type: 'TV', ita: true },
            ] } },
            [`${BASE}/filter?key=Naruto`]: { status: 200, body: '' },
        },
    });
    assert.deepEqual(result, []);
    assert.ok(!calls.some((call) => call.url.includes('/api/watch/')));
    assert.ok(!calls.some((call) => call.url.includes('/filter?')));
});

test('AnimeSaturn maps TMDB season/episode to the absolute watch number with title override', async () => {
    const { calls } = await runProvider('animesaturn/AnimeSaturn.js', {
        tmdbId: '1',
        tmdbKey: 'fake-key',
        mediaType: 'tv',
        season: 2,
        episode: 2,
        settings: { baseUrl: BASE, language: 'it', title: 'Naruto' },
        routes: {
            'https://api.themoviedb.org/3/tv/1?api_key=fake-key&language=it-IT': { status: 200, body: {
                name: 'Naruto', original_name: 'Naruto', first_air_date: '2002-10-03',
                seasons: [{ season_number: 1, episode_count: 10 }, { season_number: 2, episode_count: 10 }],
            } },
            [`${BASE}/api/search?q=Naruto`]: { status: 200, body: { results: [
                { title: 'Naruto (ITA)', url: '/anime/naruto-ita-QJJfX', year: '2002', type: 'TV', ita: true },
            ] } },
        },
    });
    assert.ok(calls.some((call) => call.url === `${BASE}/api/watch/naruto-ita-QJJfX/ep-12`));
    assert.ok(!calls.some((call) => call.url === `${BASE}/api/watch/naruto-ita-QJJfX/ep-2`));
});

test('AnimeSaturn rejects invalid input without network access', async () => {
    const { result, calls } = await runProvider('animesaturn/AnimeSaturn.js', {
        tmdbId: '1',
        mediaType: 'tv',
        season: 0,
        episode: 1,
        settings: { baseUrl: BASE, title: 'Naruto' },
        routes: {},
    });
    assert.deepEqual(result, []);
    assert.equal(calls.length, 0);
});

test('AnimeSaturn follows TMDB redirects and removes the TV Series suffix', async () => {
    const pageUrl = 'https://www.themoviedb.org/tv/1?language=en';
    const canonicalUrl = 'https://www.themoviedb.org/tv/1-naruto?language=en';
    const { result, calls } = await runProvider('animesaturn/AnimeSaturn.js', {
        tmdbId: '1',
        mediaType: 'tv',
        season: 1,
        episode: 1,
        settings: { baseUrl: BASE, language: 'it' },
        routes: async (request) => {
            if (request.url === pageUrl) {
                return { status: 302, body: '', headers: { Location: canonicalUrl } };
            }
            if (request.url === canonicalUrl) {
                return { status: 200, body: '<title>Naruto (TV Series 2002) — The Movie Database (TMDB)</title>' };
            }
            if (request.url === `${BASE}/api/search?q=Naruto`) {
                return { status: 200, body: { results: [
                    { title: 'Unrelated', url: '/anime/unrelated', year: '2020', type: 'TV', ita: true },
                ] } };
            }
            return { status: 404, body: '' };
        },
    });

    assert.deepEqual(result, []);
    assert.equal(calls.length, 3);
    assert.equal(calls[0].url, pageUrl);
    assert.equal(calls[0].options.redirect, 'follow');
    assert.equal(calls[0].options.arvioPublicOnly, true);
    assert.equal(calls[1].url, canonicalUrl);
    assert.equal(calls[1].options.redirect, 'follow');
    assert.equal(calls[1].options.arvioPublicOnly, true);
    assert.equal(calls[2].url, `${BASE}/api/search?q=Naruto`);
    assert.equal(calls[2].options.redirect, 'error');
    assert.equal(calls[2].options.arvioPublicOnly, true);
});
