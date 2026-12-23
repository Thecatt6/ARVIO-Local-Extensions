import test from 'node:test';
import assert from 'node:assert/strict';
import { runProvider, inertiaHtml } from '../test-utils.mjs';

const BASE = 'https://animeunity.test';
const EMBED = 'https://vixcloud.cc/embed/123?token=embed-token&expires=999&canPlayFHD=1';
const PLAYLIST = 'https://vixcloud.cc/playlist/123.m3u8?token=playlist-token&expires=999&h=1';
const MASTER = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1920x1080\nhttps://vixcloud.cc/playlist/123/1080.m3u8\n';

function searchBody() {
    return { data: [
        { id: 1469, slug: 'naruto', title: 'Naruto', year: 2002, type: 'tv', variants: [{ language: 'ita' }, { language: 'jpn' }] },
        { id: 9999, slug: 'unrelated', title: 'Unrelated', year: 2020, type: 'tv', variants: [{ language: 'ita' }] },
    ] };
}

function episodesBody() {
    return { episodes: [
        { id: 24782, number: '1', videos: [
            { id: 28317, language: 'ita' },
            { id: 28546, language: 'jpn' },
        ] },
    ], total: 1, tab_size: 120 };
}

function downloadsBody() {
    return [
        { id: 28317, language: 'ita', renditions: [{ quality: 480 }, { quality: 720 }, { quality: 1080 }] },
        { id: 28546, language: 'jpn', renditions: [{ quality: 480 }, { quality: 720 }] },
    ];
}

function commonRoutes() {
    return {
        [`${BASE}/api/search?q=Naruto`]: { status: 200, body: searchBody() },
        [`${BASE}/api/anime/1469/episodes?start=1&end=120`]: { status: 200, body: episodesBody() },
        [`${BASE}/api/episodes/24782/downloads`]: { status: 200, body: downloadsBody() },
        [EMBED]: { status: 200, body: '<script>window.masterPlaylist = {url: "https://vixcloud.cc/playlist/123", params: {token: "playlist-token", expires: "999"}, canPlayFHD: true};</script>' },
    };
}

test('AnimeUnity resolves ITA through episode downloads, video page and VixCloud HLS', async () => {
    const routes = commonRoutes();
    routes[`${BASE}/anime/1469-naruto/28317`] = { status: 200, body: inertiaHtml({ embedUrl: EMBED }) };
    routes[PLAYLIST] = { status: 200, body: MASTER };
    const { result, calls } = await runProvider('animeunity/AnimeUnity.js', {
        tmdbId: '1',
        mediaType: 'tv',
        season: 1,
        episode: 1,
        settings: { baseUrl: BASE, language: 'it', title: 'Naruto', verify: true },
        routes,
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].url, PLAYLIST);
    assert.equal(result[0].quality, '1080p');
    assert.match(result[0].title, /ITA/);
    assert.equal(result[0].language, 'ITA');
    assert.equal(result[0].provider, 'AnimeUnity');
    assert.equal(result[0].type, 'hls');
    assert.ok(calls.some((call) => call.url === `${BASE}/api/episodes/24782/downloads`));
    assert.ok(calls.some((call) => call.url === `${BASE}/anime/1469-naruto/28317`));
    assert.equal(result[0].headers.Referer, EMBED);
});

test('AnimeUnity keeps every audio tag from a verified multi-audio VixCloud master', async () => {
    const routes = commonRoutes();
    routes[`${BASE}/anime/1469-naruto/28317`] = { status: 200, body: inertiaHtml({ embedUrl: EMBED }) };
    routes[PLAYLIST] = { status: 200, body: '#EXTM3U\n' +
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="it",NAME="Italian",DEFAULT=YES\n' +
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="en",NAME="English",DEFAULT=NO\n' +
        '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1920x1080,AUDIO="audio"\n' +
        'https://vixcloud.cc/playlist/123/1080.m3u8\n' };
    const { result } = await runProvider('animeunity/AnimeUnity.js', {
        tmdbId: '1', mediaType: 'tv', season: 1, episode: 1,
        settings: { baseUrl: BASE, language: 'it', title: 'Naruto', verify: true }, routes,
    });
    assert.equal(result.length, 1);
    assert.deepEqual(result[0].language.split(', '), ['ITA', 'ENG']);
    assert.equal(result[0].provider, 'AnimeUnity');
    assert.equal(result[0].type, 'hls');
});

test('AnimeUnity reads window.streams and nested masterPlaylist params', async () => {
    const streamEmbed = 'https://vixcloud.cc/embed/456?token=embed-token&expires=1000&canPlayFHD=1';
    const streamPlaylist = 'https://vixcloud.cc/playlist/456.m3u8?ub=1&token=new-token&expires=1000&asn=abc&h=1';
    const routes = commonRoutes();
    routes[`${BASE}/anime/1469-naruto/28317`] = { status: 200, body: inertiaHtml({ embedUrl: streamEmbed }) };
    routes[streamEmbed] = { status: 200, body: '<script>window.streams = [{"url":"https://vixcloud.cc/playlist/456?ub=1","active":true}]; window.masterPlaylist = {params: {token: "new-token", expires: "1000", asn: "abc"}, canPlayFHD: true};</script>' };
    routes[streamPlaylist] = { status: 200, body: MASTER };
    const { result } = await runProvider('animeunity/AnimeUnity.js', {
        tmdbId: '1',
        mediaType: 'tv',
        season: 1,
        episode: 1,
        settings: { baseUrl: BASE, language: 'it', title: 'Naruto', verify: true },
        routes,
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].url, streamPlaylist);
});

test('AnimeUnity selects the SUB-ITA video and does not require a playlist probe when disabled', async () => {
    const routes = commonRoutes();
    routes[`${BASE}/anime/1469-naruto/28546`] = { status: 200, body: inertiaHtml({ embedUrl: EMBED }) };
    const { result, calls } = await runProvider('animeunity/AnimeUnity.js', {
        tmdbId: '1',
        mediaType: 'tv',
        season: 1,
        episode: 1,
        settings: { baseUrl: BASE, language: 'sub', title: 'Naruto', verify: false },
        routes,
    });
    assert.equal(result.length, 1);
    assert.match(result[0].title, /Sub ITA/);
    assert.equal(result[0].language, 'JPN', 'subtitled Italian does not mislabel the Japanese audio track');
    assert.equal(result[0].quality, '720p');
    assert.ok(calls.some((call) => call.url === `${BASE}/anime/1469-naruto/28546`));
    assert.ok(!calls.some((call) => call.url === PLAYLIST));
});

test('AnimeUnity does not choose an unrelated search result', async () => {
    const { result, calls } = await runProvider('animeunity/AnimeUnity.js', {
        tmdbId: '1',
        mediaType: 'tv',
        season: 1,
        episode: 1,
        settings: { baseUrl: BASE, language: 'it', title: 'Naruto' },
        routes: {
            [`${BASE}/api/search?q=Naruto`]: { status: 200, body: { data: [
                { id: 9999, slug: 'unrelated', title: 'Unrelated', year: 2020, type: 'tv', variants: [{ language: 'ita' }] },
            ] } },
        },
    });
    assert.deepEqual(result, []);
    assert.equal(calls.length, 1);
});

test('AnimeUnity rejects same-title candidates with the wrong type or year', async () => {
    const { result, calls } = await runProvider('animeunity/AnimeUnity.js', {
        tmdbId: '1',
        mediaType: 'tv',
        season: 1,
        episode: 1,
        settings: { baseUrl: BASE, language: 'it', title: 'Naruto (2002)' },
        routes: {
            [`${BASE}/api/search?q=Naruto`]: { status: 200, body: { data: [
                { id: 1, slug: 'naruto-film', title: 'Naruto', year: 2002, type: 'movie', variants: [{ language: 'ita' }] },
                { id: 2, slug: 'naruto-2020', title: 'Naruto', year: 2020, type: 'tv', variants: [{ language: 'ita' }] },
            ] } },
        },
    });
    assert.deepEqual(result, []);
    assert.equal(calls.length, 1);
});

test('AnimeUnity keeps TMDB season metadata when title override is set', async () => {
    const { calls } = await runProvider('animeunity/AnimeUnity.js', {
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
            [`${BASE}/api/search?q=Naruto`]: { status: 200, body: { data: [
                { id: 1469, slug: 'naruto', title: 'Naruto', year: 2002, type: 'tv', variants: [{ language: 'ita' }] },
            ] } },
            [`${BASE}/api/anime/1469/episodes?start=1&end=120`]: { status: 200, body: {
                episodes: [{ id: 999, number: '12', seq_number_start: 12, videos: [{ id: 777, language: 'ita' }] }],
                total: 12, start: 1, tab_size: 120,
            } },
            [`${BASE}/api/episodes/999/downloads`]: { status: 200, body: [] },
        },
    });
    assert.ok(calls.some((call) => call.url === `${BASE}/api/episodes/999/downloads`));
});

test('AnimeUnity rejects invalid input without network access', async () => {
    const { result, calls } = await runProvider('animeunity/AnimeUnity.js', {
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

test('AnimeUnity follows TMDB redirects and removes the TV Series suffix', async () => {
    const pageUrl = 'https://www.themoviedb.org/tv/1?language=en';
    const canonicalUrl = 'https://www.themoviedb.org/tv/1-naruto?language=en';
    const { result, calls } = await runProvider('animeunity/AnimeUnity.js', {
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
                return { status: 200, body: { data: [] } };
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
