import test from 'node:test';
import assert from 'node:assert/strict';
import { runProvider } from '../test-utils.mjs';

const BASE = 'https://notorrent.test';
const DIRECT = 'https://media.example.test/movie/1080.mp4?token=abc';

test('NoTorrent returns only direct media and ignores redirects/external/paywall entries', async () => {
    const { result, calls } = await runProvider('notorrent/NotTorrent.js', {
        tmdbId: '603',
        settings: { baseUrl: BASE, imdbMap: JSON.stringify({ 'movie:603': 'tt0133093' }) },
        routes: {
            [`${BASE}/stream/movie/tt0133093.json`]: {
                status: 200,
                body: { streams: [
                    { name: '1080p', title: 'Direct 1080p', url: DIRECT },
                    { name: 'duplicate', title: 'Duplicate', url: DIRECT },
                    { name: 'redirect', title: 'Redirect', url: `${BASE}/redirect?p=secret` },
                    { name: 'player', title: 'Player', url: 'https://media.example.test/watch/123' },
                    { name: 'Upgrade', title: 'Upgrade premium', externalUrl: 'https://www.paypal.com/upgrade' },
                    { name: 'External direct-looking link', externalUrl: 'https://media.example.test/external-only.mp4' },
                ] },
            },
        },
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].url, DIRECT);
    assert.equal(result[0].quality, '1080p');
    assert.equal(result[0].provider, 'NoTorrent');
    assert.equal(calls.length, 1);
    assert.ok(!result.some((item) => /paypal|redirect|watch/.test(item.url)));
});

test('NoTorrent preserves explicit audio language and HLS type without relaxing direct-media filtering', async () => {
    const hls = 'https://media.example.test/movie/master.m3u8?token=abc';
    const { result } = await runProvider('notorrent/NotTorrent.js', {
        tmdbId: '603',
        settings: { baseUrl: BASE, imdbMap: JSON.stringify({ 'movie:603': 'tt0133093' }) },
        routes: {
            [`${BASE}/stream/movie/tt0133093.json`]: { status: 200, body: { streams: [
                { title: 'Multi audio', url: hls, behaviorHints: { language: 'ita, eng' } },
                { title: 'External only', externalUrl: 'https://media.example.test/external-only.m3u8' },
            ] } },
        },
    });
    assert.equal(result.length, 1);
    assert.equal(result[0].url, hls);
    assert.equal(result[0].language, 'ita, eng');
    assert.equal(result[0].type, 'hls');
    assert.equal(result[0].provider, 'NoTorrent');
});

test('NoTorrent resolves IMDb through TMDB when no manual map is supplied', async () => {
    const { result, calls } = await runProvider('notorrent/NotTorrent.js', {
        tmdbId: '603',
        tmdbKey: 'fake-key',
        settings: { baseUrl: BASE },
        routes: {
            'https://api.themoviedb.org/3/movie/603/external_ids?api_key=fake-key': {
                status: 200,
                body: { imdb_id: 'tt0133093' },
            },
            [`${BASE}/stream/movie/tt0133093.json`]: {
                status: 200,
                body: { streams: [{ name: 'MP4', title: 'Direct MP4', url: DIRECT }] },
            },
        },
    });
    assert.equal(result.length, 1);
    assert.equal(calls[0].url, 'https://api.themoviedb.org/3/movie/603/external_ids?api_key=fake-key');
    assert.equal(calls[1].url, `${BASE}/stream/movie/tt0133093.json`);
});

test('NoTorrent uses Stremio series IDs and returns an empty array when no direct stream exists', async () => {
    const { result, calls } = await runProvider('notorrent/NotTorrent.js', {
        tmdbId: '1396',
        mediaType: 'series',
        season: 1,
        episode: 1,
        settings: { baseUrl: BASE, imdbMap: JSON.stringify({ 'tv:1396': 'tt0903747' }) },
        routes: {
            [`${BASE}/stream/series/tt0903747:1:1.json`]: {
                status: 200,
                body: { streams: [
                    { name: 'redirect', url: `${BASE}/redirect?p=secret` },
                    { name: 'Upgrade', externalUrl: 'https://www.paypal.com/upgrade' },
                ] },
            },
        },
    });
    assert.deepEqual(result, []);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, `${BASE}/stream/series/tt0903747:1:1.json`);
    assert.equal(calls[1].url, `${BASE}/stream/series/tmdb_1396:1:1.json`);
});

test('NoTorrent rejects invalid input without making a request', async () => {
    const { result, calls } = await runProvider('notorrent/NotTorrent.js', {
        tmdbId: 'not-a-number',
        settings: { baseUrl: BASE },
        routes: {},
    });
    assert.deepEqual(result, []);
    assert.equal(calls.length, 0);
});
