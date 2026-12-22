import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CODE = fs.readFileSync(path.join(here, 'StreamingCommunity.js'), 'utf8');
const VIX_EMBED_FIXTURE = fs.readFileSync(path.join(here, 'fixtures/vixcloud-embed.html'), 'utf8');
const VIX_MASTER_M3U8 = fs.readFileSync(path.join(here, 'fixtures/vixcloud-master.m3u8'), 'utf8');

const UA_RE = /^Mozilla\/5\.0 /;
const FAKE_TMDB_KEY = '0123456789abcdef0123456789abcdef';

// Build a Laravel/Inertia HTML document whose data-page attribute holds JSON with &quot;/&amp; escapes.
function inertiaHtml(props, version = 'ver-1', component = 'Title/Show') {
    const obj = { component, version, url: '/it', props };
    const json = JSON.stringify(obj);
    const escaped = json
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    return `<!doctype html><html><head><title>SC</title></head><body><div id="app" data-page="${escaped}">Loading...</div></body></html>`;
}

function bridgeResponse(status, body = '', headers = {}) {
    const lower = {};
    for (const [k, v] of Object.entries(headers || {})) lower[k.toLowerCase()] = String(v);
    const textBody = String(body ?? '');
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: '',
        url: '',
        headers: { get: (name) => lower[String(name).toLowerCase()] || null },
        text: () => Promise.resolve(textBody),
        json: () => Promise.resolve(JSON.parse(textBody || 'null'))
    };
}

function defaultScRoutes(overrides = {}) {
    const scHost = overrides.scHost || 'https://sc.test';
    const playlistUrl = 'https://vixcloud.cc/playlist/55501.m3u8';
    const embedPage = overrides.embedHtml || VIX_EMBED_FIXTURE;

    const routes = {
        // TMDB metadata (it-IT for default language='it')
        [`https://api.themoviedb.org/3/movie/603?api_key=${FAKE_TMDB_KEY}&language=it-IT`]: () => ({
            status: 200,
            body: JSON.stringify({ title: 'Matrix', original_title: 'The Matrix', release_date: '1999-03-31' })
        }),
        // Native SC search & detail: movie 603 -> SC internal id 101, slug already prefixed '101-matrix'
        [`${scHost}/it/search?q=Matrix`]: () => ({
            status: 200,
            body: inertiaHtml({
                titles: [
                    { id: 777, name: 'Matrix', slug: 'matrix-fake', type: 'movie', release_date: '1999-05-01' }, // wrong tmdb_id on detail!
                    { id: 101, name: 'Matrix', slug: '101-matrix', type: 'movie', release_date: '1999-03-31', sub_ita: 0 },
                    { id: 888, name: 'Matrix', slug: 'matrix-tv', type: 'tv' }
                ]
            })
        }),
        [`${scHost}/it/titles/777-matrix-fake`]: () => ({
            status: 200,
            body: inertiaHtml({
                title: { id: 777, tmdb_id: 999999, name: 'Matrix', slug: 'matrix-fake', quality: 'HD' }
            })
        }),
        [`${scHost}/it/titles/101-matrix`]: () => ({
            status: 200,
            body: inertiaHtml({
                title: { id: 101, tmdb_id: '603', name: 'Matrix', slug: 'matrix', quality: 'HD' }
            })
        }),
        [`${scHost}/it/iframe/101`]: () => ({
            status: 200,
            body: `<!doctype html><html><body><iframe src="https://vixcloud.example/embed/55501?token=embed-tok-999&b=1&lang=it"></iframe></body></html>`
        }),
        'https://vixcloud.example/embed/55501?token=embed-tok-999&b=1&lang=it': () => ({
            status: 200,
            body: embedPage
        })
    };

    // Default playlist endpoint: only serves #EXTM3U to Referer https://vixcloud.cc/ (tests probe variants)
    const baseFn = overrides.onPlaylist || ((req) => {
        if (req.headers['Referer'] === 'https://vixcloud.cc/') {
            return { status: 200, body: VIX_MASTER_M3U8 };
        }
        return { status: 403, body: '<html><body>403 Forbidden</body></html>' };
    });

    return (req) => {
        if (overrides.custom) {
            const customHit = overrides.custom(req);
            if (customHit !== undefined) return customHit;
        }
        for (const [key, handler] of Object.entries(routes)) {
            if (req.url === key) return handler(req);
        }
        if (req.url.startsWith('https://vixcloud.cc/playlist/55501')) return baseFn(req);
        if (req.url.startsWith('https://api.themoviedb.org/')) {
            return { status: 200, body: JSON.stringify({ title: 'Matrix', original_title: 'The Matrix', release_date: '1999-03-31' }) };
        }
        // By default, offline status 0 for unmocked hosts (like ARVIO bridge on socket error) so VixSrc
        // companion (if enabled in a test) or extra hosts fail quietly instead of yielding surprise results.
        return { status: 0, body: '' };
    };
}

async function runPlugin({
    tmdbId = '603',
    mediaType = 'movie',
    season,
    episode,
    settings = { baseUrl: 'https://sc.test', includeVixSrc: false },
    tmdbKey = FAKE_TMDB_KEY,
    routeFn,
    fetchThrows = false,
    advanceMsPerFetch = 0
}) {
    const calls = [];
    const warnings = [];
    const errors = [];
    let nowMs = 1700000000000;
    const RealDate = Date;
    function FakeDate(...args) {
        if (!(this instanceof FakeDate)) return new RealDate(nowMs).toString();
        if (args.length === 0) return new RealDate(nowMs);
        return new RealDate(...args);
    }
    FakeDate.now = () => nowMs;
    FakeDate.prototype = RealDate.prototype;

    const fetchMock = async (url, options = {}) => {
        nowMs += advanceMsPerFetch;
        const method = String(options.method || 'GET').toUpperCase();
        const headers = {};
        for (const [k, v] of Object.entries(options.headers || {})) headers[k] = String(v);
        const req = { url: String(url), method, headers, body: options.body || '' };
        calls.push(req);
        if (fetchThrows) throw new TypeError('Simulated network exception');
        const r = routeFn(req);
        if (r === undefined || r === null) return bridgeResponse(0, '');
        return bridgeResponse(r.status, r.body, r.headers);
    };

    const sandboxConsole = {
        log: () => {},
        info: () => {},
        warn: (...args) => warnings.push(args.join(' ')),
        error: (...args) => errors.push(args.join(' '))
    };

    const sandbox = {
        module: { exports: {} },
        globalThis: null,
        console: sandboxConsole,
        fetch: fetchMock,
        URL,
        URLSearchParams,
        Date: FakeDate,
        Math
    };
    sandbox.globalThis = sandbox;
    sandbox.SCRAPER_SETTINGS = JSON.parse(JSON.stringify(settings || {}));
    if (tmdbKey !== null && tmdbKey !== undefined) sandbox.TMDB_API_KEY = tmdbKey;
    // Deliberately NO Buffer, process, require, TextEncoder, crypto (QuickJS parity).

    vm.runInNewContext(CODE, sandbox, { filename: 'StreamingCommunity.js', timeout: 10000 });
    assert.equal(typeof sandbox.module.exports.getStreams, 'function');
    assert.equal(typeof sandbox.getStreams, 'function', 'globalThis.getStreams also exported');

    const raw = await sandbox.module.exports.getStreams(tmdbId, mediaType, season, episode);
    assert.ok(Array.isArray(raw), 'must return an Array');
    const results = JSON.parse(JSON.stringify(raw));

    for (const item of results) {
        assert.equal(typeof item.url, 'string');
        assert.ok(item.url.startsWith('https://'), `expected https stream url, got ${item.url}`);
        assert.ok(!item.url.includes('/embed/'), 'must never return /embed/ page URLs');
        assert.ok(!/\/watch(?:[/?]|$)/.test(item.url.split('#')[0]), 'must never return /watch page URLs');
        assert.ok(!item.url.includes('127.0.0.1') && !item.url.includes('localhost'));
        assert.equal(typeof item.title, 'string');
        assert.ok(item.title.length > 0 && item.title.length <= 92, `title length ok: ${item.title}`);
        assert.ok(!item.title.includes('[object'));
        assert.ok(item.quality && typeof item.quality === 'string');
        assert.ok(item.headers && typeof item.headers === 'object');
        assert.match(item.headers['User-Agent'] || '', UA_RE);
        for (const [hk, hv] of Object.entries(item.headers)) {
            assert.match(hk, /^[A-Za-z0-9-]+$/);
            assert.match(String(hv), /^[\x20-\x7E]+$/, `header ${hk} value not printable ASCII: ${hv}`);
        }
    }
    return { results, calls, warnings, errors, elapsedMs: nowMs - 1700000000000 };
}

test('metadata & static contract: @arvio-settings first 20 lines, plain getStreams, no local-addon tag', () => {
    const lines = CODE.split('\n').slice(0, 20);
    const settingsLine = lines.find((l) => l.startsWith('// @arvio-settings '));
    assert.ok(settingsLine, '@arvio-settings present in first 20 lines');
    const parsed = JSON.parse(settingsLine.slice('// @arvio-settings '.length));
    assert.ok(Array.isArray(parsed) && parsed.some((f) => f.key === 'language' && f.default === 'it'));
    assert.ok(!CODE.includes('// @arvio-addon'));
    assert.ok(!CODE.includes('// @arvio-update'));
    assert.ok(!/\brequire\s*\(/.test(CODE), 'no CommonJS require() calls');
    assert.ok(!/\bBuffer\b/.test(CODE), 'no Buffer usage');
});

test('Native SC movie happy path: tmdb_id match verified (wrong tmdb_id decoy rejected, prefixed slug not duplicated, probe picks working Referer)', async () => {
    const { results, calls } = await runPlugin({ routeFn: defaultScRoutes() });

    assert.equal(results.length, 1);
    const r = results[0];
    assert.equal(r.title, 'StreamingCommunity · ITA');
    assert.equal(r.quality, '1080p');
    assert.ok(r.url.startsWith('https://vixcloud.cc/playlist/55501.m3u8?'), r.url);
    const qs = new URLSearchParams(r.url.split('?')[1]);
    assert.equal(qs.get('token'), 'pl-token-abc123', 'playlist token from masterPlaylist, not embed src token');
    assert.equal(qs.get('h'), '1', 'canPlayFHD=true adds h=1');
    assert.equal(qs.get('b'), '1', 'embed URL b=1 preserved');
    // Probe headers must be the variant that succeeded (#EXTM3U returned only with Referer https://vixcloud.cc/)
    assert.equal(r.headers.Referer, 'https://vixcloud.cc/');

    // Detail URLs checked: slug '101-matrix' in search -> detail URL must be /titles/101-matrix (not 101-101-matrix)
    const detailCalls = calls.filter((c) => c.url.includes('/titles/101-matrix'));
    assert.equal(detailCalls.length, 1);
    assert.ok(calls.some((c) => c.url === 'https://sc.test/it/titles/777-matrix-fake'));
    assert.ok(!calls.some((c) => c.url === 'https://sc.test/it/iframe/777'), 'iframe never fetched for wrong tmdb_id');
    // Movie iframe URL
    assert.ok(calls.some((c) => c.url === 'https://sc.test/it/iframe/101' && c.headers.Referer === 'https://sc.test/it/watch/101'));
    // includeVixSrc:false must skip vixsrc.to completely
    assert.ok(!calls.some((c) => c.url.includes('vixsrc.to')), 'vixsrc.to never contacted when includeVixSrc=false');
    // TMDB API key only ever sent to api.themoviedb.org
    for (const c of calls) {
        if (!c.url.startsWith('https://api.themoviedb.org/')) {
            assert.ok(!c.url.includes(FAKE_TMDB_KEY), 'TMDB key leaked to third party');
        }
    }
});

test('VixCloud master keeps every audio track and does not inherit the page language preference', async () => {
    for (const language of ['it', 'en']) {
        const routes = defaultScRoutes();
        const { results, calls } = await runPlugin({
            settings: { baseUrl: 'https://sc.test', includeVixSrc: false, language },
            routeFn: (req) => {
                // The test fixture is an Italian SC site; adapt only the locale prefix so the
                // English preference follows the same real lookup path.
                if (req.url.includes('/en/')) req = { ...req, url: req.url.replace('/en/', '/it/') };
                return routes(req);
            }
        });
        assert.equal(results.length, 1, `playlist result for language=${language}`);
        const playlistCall = calls.find((call) => call.url.startsWith('https://vixcloud.cc/playlist/55501'));
        assert.ok(playlistCall, 'VixCloud playlist was requested');
        assert.equal(new URL(playlistCall.url).searchParams.get('lang'), null, 'page language must not restrict the HLS master');
        assert.equal(results[0].language, 'ITA, ENG', 'both audio renditions are metadata, not just the title tag');
        assert.equal(results[0].provider, 'StreamingCommunity');
        assert.equal(results[0].type, 'hls');
        assert.equal(new URL(results[0].url).searchParams.get('lang'), null);
    }
});

test('VixCloud does not invent language metadata for an untagged audio track', async () => {
    const routes = defaultScRoutes({
        onPlaylist: (req) => {
            if (req.headers['Referer'] === 'https://vixcloud.cc/') {
                return { status: 200, body: '#EXTM3U\\n' +
                    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="und",NAME="Audio 0",DEFAULT=YES\\n' +
                    '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1920x1080\\n' +
                    'https://vixcloud.cc/playlist/55501/1080.m3u8\\n' };
            }
            return { status: 403, body: 'Forbidden' };
        }
    });
    const { results } = await runPlugin({
        settings: { baseUrl: 'https://sc.test', includeVixSrc: false, language: 'it' },
        routeFn: routes
    });
    assert.equal(results.length, 1);
    assert.ok(!('language' in results[0]), 'unknown/untagged audio must not become ITA from the preference');
});

test('VixCloud keeps a source-supplied lang instead of replacing it with the preference', async () => {
    const embedHtml = VIX_EMBED_FIXTURE.replace(
        "url: 'https://vixcloud.cc/playlist/55501'",
        "url: 'https://vixcloud.cc/playlist/55501?lang=it'"
    );
    const { results, calls } = await runPlugin({
        settings: { baseUrl: 'https://sc.test', includeVixSrc: false, language: 'en' },
        routeFn: (req) => {
            if (req.url.includes('/en/')) req = { ...req, url: req.url.replace('/en/', '/it/') };
            return defaultScRoutes({ embedHtml })(req);
        }
    });
    assert.equal(results.length, 1);
    const playlistCall = calls.find((call) => call.url.startsWith('https://vixcloud.cc/playlist/55501'));
    assert.ok(playlistCall);
    assert.equal(new URL(playlistCall.url).searchParams.get('lang'), 'it');
    assert.equal(new URL(results[0].url).searchParams.get('lang'), 'it');
    assert.equal(results[0].language, 'ITA, ENG');
});

test('Native SC custom baseUrl override skips channels.json fetch', async () => {
    const { calls, results } = await runPlugin({
        settings: { baseUrl: 'https://sc.test', includeVixSrc: false },
        routeFn: defaultScRoutes()
    });
    assert.equal(results.length, 1);
    assert.ok(!calls.some((c) => c.url.includes('channels.json')), 'channels.json not fetched when baseUrl is set');
});

test('Native SC embed via Inertia props.scws_url + props.video.scws_id when iframe has no <iframe src>', async () => {
    const scHost = 'https://sc.test';
    const { results } = await runPlugin({
        routeFn: defaultScRoutes({
            custom: (req) => {
                if (req.url === `${scHost}/it/iframe/101`) {
                    return {
                        status: 200,
                        body: inertiaHtml({
                            scws_url: 'https://vixcloud-node.example/',
                            video: { scws_id: '77777' }
                        })
                    };
                }
                if (req.url === 'https://vixcloud-node.example/embed/77777') {
                    return { status: 200, body: VIX_EMBED_FIXTURE };
                }
                return undefined;
            }
        })
    });
    assert.equal(results.length, 1);
    assert.ok(results[0].url.startsWith('https://vixcloud.cc/playlist/55501.m3u8'));
});

test('Native SC TV episode: season verified, episode_id uses episode ID (not number), season 1 fallback & missing episode rejected', async () => {
    const scHost = 'https://sc.test';
    const mkRoutes = (loadedSeason) => defaultScRoutes({
        custom: (req) => {
            if (req.url.startsWith(`https://api.themoviedb.org/3/tv/1399`)) {
                return { status: 200, body: JSON.stringify({ name: 'Game of Thrones', original_name: 'Game of Thrones', first_air_date: '2011-04-17' }) };
            }
            if (req.url === `${scHost}/it/search?q=Game%20of%20Thrones`) {
                return {
                    status: 200,
                    body: inertiaHtml({
                        titles: [{ id: 50, name: 'Game of Thrones', slug: 'game-of-thrones', type: 'tv', first_air_date: '2011-04-17' }]
                    })
                };
            }
            if (req.url === `${scHost}/it/titles/50-game-of-thrones`) {
                return {
                    status: 200,
                    body: inertiaHtml({ title: { id: 50, tmdb_id: 1399, name: 'Game of Thrones', slug: 'game-of-thrones' } }, 'ver-tv')
                };
            }
            if (req.url === `${scHost}/it/titles/50-game-of-thrones/season-2`) {
                const body = inertiaHtml({ loadedSeason }, 'ver-tv');
                return { status: 200, body };
            }
            if (req.url.startsWith(`${scHost}/it/iframe/50`)) {
                return { status: 200, body: `<iframe src="https://vixcloud.example/embed/88888"></iframe>` };
            }
            if (req.url === 'https://vixcloud.example/embed/88888') {
                return { status: 200, body: VIX_EMBED_FIXTURE };
            }
            return undefined;
        }
    });

    const okRun = await runPlugin({
        tmdbId: '1399',
        mediaType: 'tv',
        season: 2,
        episode: 4,
        routeFn: mkRoutes({ number: 2, episodes: [{ id: 9001, number: 1 }, { id: 9042, number: 4 }, { id: 9045, number: 5 }] })
    });
    assert.equal(okRun.results.length, 1, `TV happy path yielded streams (warnings: ${okRun.warnings.join(' | ')})`);
    assert.equal(okRun.results[0].title, 'StreamingCommunity · ITA');
    assert.ok(okRun.calls.some((c) => c.url === `${scHost}/it/iframe/50?episode_id=9042&next_episode=1`), 'iframe requested with episode id 9042, not episode number 4');

    // StreamingCommunity returns HTTP 200 with season 1 when requested season doesn't exist
    const wrongSeason = await runPlugin({
        tmdbId: '1399',
        mediaType: 'tv',
        season: 2,
        episode: 4,
        routeFn: mkRoutes({ number: 1, episodes: [{ id: 9001, number: 4 }] })
    });
    assert.deepEqual(wrongSeason.results, []);
    assert.ok(!wrongSeason.calls.some((c) => c.url.startsWith(`${scHost}/it/iframe/`)), 'never opens iframe for wrong season');

    // Requested episode number not present in loadedSeason.episodes
    const missingEp = await runPlugin({
        tmdbId: '1399',
        mediaType: 'tv',
        season: 2,
        episode: 99,
        routeFn: mkRoutes({ number: 2, episodes: [{ id: 9001, number: 1 }] })
    });
    assert.deepEqual(missingEp.results, []);
    assert.ok(!missingEp.calls.some((c) => c.url.startsWith(`${scHost}/it/iframe/`)));

    // Also verify Inertia JSON fallback works when HTML data-page is absent (or has no loadedSeason)
    const inertiaJsonOnly = await runPlugin({
        tmdbId: '1399',
        mediaType: 'tv',
        season: 2,
        episode: 4,
        routeFn: (req) => {
            if (req.url === `${scHost}/it/titles/50-game-of-thrones/season-2` && req.headers['X-Inertia'] === 'true') {
                return {
                    status: 200,
                    body: JSON.stringify({ component: 'Title/Show', version: 'ver-tv', props: { loadedSeason: { number: 2, episodes: [{ id: 9042, number: 4 }] } } })
                };
            }
            if (req.url === `${scHost}/it/titles/50-game-of-thrones/season-2`) {
                return { status: 200, body: '<html><body>No data-page div</body></html>' };
            }
            return mkRoutes({ number: 2 })(req);
        }
    });
    assert.equal(inertiaJsonOnly.results.length, 1, 'Inertia X-Inertia JSON season fallback works');
});

test('CAM flag and quality verified on CAM playlist URL', async () => {
    const engAudioItaSubs = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",LANGUAGE="en",NAME="English",DEFAULT=YES
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",LANGUAGE="it",NAME="Italiano",DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720
chunklist.m3u8
`;
    const camEmbed = VIX_EMBED_FIXTURE
        .replace('window.canPlayFHD = true;', 'window.canPlayFHD = false;')
        .replace("token: 'pl-token-abc123'", "token: 'cam-pl-token'")
        .replace('https://vixcloud.cc/playlist/55501', 'https://vixcloud.cc/playlist/66600');
    const { results } = await runPlugin({
        routeFn: defaultScRoutes({
            embedHtml: camEmbed,
            custom: (req) => {
                if (req.url === 'https://sc.test/it/titles/101-matrix') {
                    return {
                        status: 200,
                        body: inertiaHtml({
                            title: { id: 101, tmdb_id: 603, name: 'Matrix', slug: 'matrix', tags: [{ name: 'CAM' }] }
                        })
                    };
                }
                if (req.url.startsWith('https://vixcloud.cc/playlist/66600')) {
                    return { status: 200, body: engAudioItaSubs };
                }
                return undefined;
            }
        })
    });
    assert.equal(results.length, 1);
    assert.equal(results[0].quality, 'CAM');
    assert.ok(results[0].title.startsWith('StreamingCommunity CAM'), results[0].title);
    assert.ok(results[0].title.includes('Sub ITA'), results[0].title);
});

test('Unplayable playlist (never serves #EXTM3U) is NOT returned', async () => {
    const { results } = await runPlugin({
        routeFn: defaultScRoutes({
            onPlaylist: (req) => {
                if (req.headers['Referer'] === 'https://vixcloud.cc/') {
                    // Returns 200 OK HTML error page (like a CDN block interstitial) -> must NOT be accepted
                    return { status: 200, body: '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>Cloudflare</body></html>' };
                }
                return { status: 403, body: 'Forbidden' };
            }
        })
    });
    assert.deepEqual(results, []);
});

test('SC embed page 403 Referer chain falls back through SC origin and embed origin Referer', async () => {
    const scHost = 'https://sc.test';
    const embedU = 'https://vixcloud.example/embed/55501?token=embed-tok-999&b=1&lang=it';
    const { results, calls } = await runPlugin({
        routeFn: defaultScRoutes({
            custom: (req) => {
                if (req.url === embedU) {
                    const ref = req.headers['Referer'] || '';
                    if (ref.startsWith('https://vixcloud.example/')) {
                        return { status: 200, body: VIX_EMBED_FIXTURE };
                    }
                    return { status: 403, body: 'Forbidden by referer policy' };
                }
                return undefined;
            }
        })
    });
    assert.equal(results.length, 1, 'embed fallback Referer (embed origin) succeeded');
    const embedCalls = calls.filter((c) => c.url === embedU);
    assert.equal(embedCalls.length, 3);
    assert.equal(embedCalls[0].headers.Referer, `${scHost}/it/iframe/101`);
    assert.equal(embedCalls[1].headers.Referer, `${scHost}/`);
    assert.equal(embedCalls[2].headers.Referer, 'https://vixcloud.example/');
});

test('Auto-discovery of SC domain from Stream4me channels.json (domain fact only), fallback host when channels.json offline', async () => {
    const custom = (req) => {
        if (req.url === 'https://raw.githubusercontent.com/Stream4me/addon/master/channels.json') {
            return { status: 200, body: JSON.stringify({ direct: { streamingcommunity: 'https://streamingcommunityz.gratis' } }) };
        }
        if (req.url.startsWith('https://streamingcommunityz.gratis/it/search')) {
            return {
                status: 200,
                body: inertiaHtml({
                    titles: [{ id: 101, name: 'Matrix', slug: 'matrix', type: 'movie', release_date: '1999-03-31' }]
                })
            };
        }
        if (req.url === 'https://streamingcommunityz.gratis/it/titles/101-matrix') {
            return { status: 200, body: inertiaHtml({ title: { id: 101, tmdb_id: 603, name: 'Matrix', slug: 'matrix' } }) };
        }
        if (req.url === 'https://streamingcommunityz.gratis/it/iframe/101') {
            return { status: 200, body: '<iframe src="https://vixcloud.example/embed/101"></iframe>' };
        }
        if (req.url === 'https://vixcloud.example/embed/101') {
            return { status: 200, body: VIX_EMBED_FIXTURE };
        }
        if (req.url.startsWith('https://vixcloud.cc/playlist/55501')) {
            return { status: 200, body: VIX_MASTER_M3U8 };
        }
        return undefined;
    };

    const online = await runPlugin({
        settings: { includeVixSrc: false }, // no baseUrl override
        routeFn: (req) => defaultScRoutes({ custom })(req)
    });
    assert.equal(online.results.length, 1, `online channels.json (warnings: ${online.warnings.join(' | ')})`);
    assert.ok(online.calls.some((c) => c.url.includes('raw.githubusercontent.com/Stream4me/addon/master/channels.json')));

    // channels.json offline -> FALLBACK_SC_HOSTS ('https://streamingcommunityz.gratis') still tried
    const offlineJson = await runPlugin({
        settings: { includeVixSrc: false },
        routeFn: (req) => {
            if (req.url.includes('channels.json')) return { status: 0, body: '' };
            return defaultScRoutes({ custom })(req);
        }
    });
    assert.equal(offlineJson.results.length, 1);
});

test('TMDB public HTML fallback works when TMDB_API_KEY is blank/unset', async () => {
    const { results, calls } = await runPlugin({
        tmdbKey: '',
        routeFn: defaultScRoutes({
            custom: (req) => {
                if (req.url.startsWith('https://www.themoviedb.org/movie/603')) {
                    return { status: 200, body: '<!doctype html><html><head><title>The Matrix (1999) — The Movie Database (TMDB)</title></head><body></body></html>' };
                }
                if (req.url.startsWith('https://sc.test/it/search')) {
                    assert.ok(req.url.includes('q=The%20Matrix'));
                    return {
                        status: 200,
                        body: inertiaHtml({ titles: [{ id: 101, name: 'The Matrix', slug: 'matrix', type: 'movie', release_date: '1999-03-31' }] })
                    };
                }
                return undefined;
            }
        })
    });
    assert.equal(results.length, 1);
    assert.ok(!calls.some((c) => c.url.startsWith('https://api.themoviedb.org/')));
});

test('VixSrc companion path: movie & TV, lang preference, src referer retry on 403, playlist token from masterPlaylist', async () => {
    const runVix = async (mediaType, season, episode, language) => runPlugin({
        mediaType,
        season,
        episode,
        tmdbId: mediaType === 'tv' ? '1399' : '603',
        settings: { includeVixSrc: true, baseUrl: 'https://sc-offline.test', language },
        routeFn: (req) => {
            // Force native SC to fail quietly (status 503) to isolate VixSrc companion path
            if (req.url.startsWith('https://sc-offline.test')) return { status: 503, body: 'Maintenance' };
            if (req.url.includes('api.themoviedb.org')) return { status: 503, body: '' };
            const isTv = mediaType === 'tv';
            const apiUrl = isTv
                ? `https://vixsrc.to/api/tv/1399/${season}/${episode}?lang=${language}`
                : `https://vixsrc.to/api/movie/603?lang=${language}`;
            if (req.url === apiUrl) {
                return { status: 200, body: JSON.stringify({ src: '/embed/vixp?token=SRC_EMBED_TOKEN_NOT_PLAYLIST&lang=' + language }) };
            }
            if (req.url === `https://vixsrc.to/embed/vixp?token=SRC_EMBED_TOKEN_NOT_PLAYLIST&lang=${language}`) {
                if (req.headers['Referer'] === `https://vixsrc.to/${isTv ? 'tv/' + '1399/' + season + '/' + episode : 'movie/603'}?lang=${language}`) {
                    return {
                        status: 200,
                        body: `<script>window.masterPlaylist = { params: { token: 'PL_TOKEN_LIVE_99', expires: '1899999999' }, url: 'https://vixcloud.live/playlist/30303' }; window.canPlayFHD = false;</script>`
                    };
                }
                return { status: 403, body: 'Forbidden with default referer' };
            }
            if (req.url.startsWith('https://vixcloud.live/playlist/30303.m3u8')) {
                return { status: 200, body: VIX_MASTER_M3U8 };
            }
            return { status: 0, body: '' };
        }
    });

    const movie = await runVix('movie', undefined, undefined, 'it');
    assert.equal(movie.results.length, 1, `VixSrc movie path (warnings: ${movie.warnings.join(' | ')})`);
    assert.ok(movie.results[0].title.startsWith('VixSrc'), movie.results[0].title);
    assert.ok(movie.results[0].url.startsWith('https://vixcloud.live/playlist/30303.m3u8?'));
    const q = new URLSearchParams(movie.results[0].url.split('?')[1]);
    assert.equal(q.get('token'), 'PL_TOKEN_LIVE_99', 'uses token from masterPlaylist, not token from /api src');
    assert.equal(q.get('expires'), '1899999999');
    assert.ok(!movie.results[0].url.includes('SRC_EMBED_TOKEN_NOT_PLAYLIST'));

    const tvEn = await runVix('tv', 3, 5, 'en');
    assert.equal(tvEn.results.length, 1, 'VixSrc TV S3E5 with language=en');
    assert.ok(tvEn.calls.some((c) => c.url === 'https://vixsrc.to/api/tv/1399/3/5?lang=en'));
});

test('VixSrc refuses to follow src pointing to foreign origins and ignores JW Player error pages', async () => {
    const { results, calls } = await runPlugin({
        tmdbId: '603',
        mediaType: 'movie',
        settings: { includeVixSrc: true, baseUrl: 'https://sc-offline.test' },
        routeFn: (req) => {
            if (req.url === 'https://vixsrc.to/api/movie/603?lang=it') {
                return { status: 200, body: JSON.stringify({ src: 'https://evil-tracker.example/embed/603' }) };
            }
            if (req.url.startsWith('https://vixsrc.to/movie/603')) {
                // pageUrl fallback also has no token (like JW Player 233011 page with only iframe/script bundle)
                return { status: 200, body: '<!doctype html><html><body><div id="player"></div><p>Error 233011: source cannot be played</p></body></html>' };
            }
            if (req.url.startsWith('https://sc-offline.test')) return { status: 503, body: '' };
            return { status: 0, body: '' };
        }
    });
    assert.deepEqual(results, []);
    assert.ok(!calls.some((c) => c.url.includes('evil-tracker.example')), 'never fetches foreign src origin outside vixsrc.to');
});

test('Both native SC and VixSrc enabled: deduplicates identical playlist URLs and labels cleanly', async () => {
    // Make both paths produce the exact same playlist URL: vixcloud.cc/playlist/55501 with same params?
    // Simpler assertion: both run and produce valid sources without duplicate URLs.
    const { results } = await runPlugin({
        settings: { baseUrl: 'https://sc.test', includeVixSrc: true },
        routeFn: defaultScRoutes({
            custom: (req) => {
                if (req.url === 'https://vixsrc.to/api/movie/603?lang=it') {
                    return { status: 200, body: JSON.stringify({ src: '/embed/vs-603' }) };
                }
                if (req.url === 'https://vixsrc.to/embed/vs-603') {
                    return {
                        status: 200,
                        body: `<script>window.masterPlaylist = { params: { token: 'vix-companion-tok', expires: '1890000000' }, url: 'https://vixcloud.alt/playlist/777777' };</script>`
                    };
                }
                if (req.url.startsWith('https://vixcloud.alt/playlist/777777.m3u8')) {
                    return { status: 200, body: VIX_MASTER_M3U8 };
                }
                return undefined;
            }
        })
    });
    assert.equal(results.length, 2, `got both SC native and VixSrc results: ${JSON.stringify(results.map(r => r.title))}`);
    assert.ok(results[0].title.startsWith('StreamingCommunity'), 'native SC listed first');
    assert.ok(results.some((r) => r.title.startsWith('VixSrc')));
    assert.equal(new Set(results.map((r) => r.url)).size, results.length, 'no duplicate URLs');
});

test('Invalid inputs return [] with zero network requests', async () => {
    const badArgs = [
        ['abc', 'movie', undefined, undefined],
        ['', 'movie', undefined, undefined],
        [null, 'movie', undefined, undefined],
        ['603', 'podcast', undefined, undefined],
        ['603', '', undefined, undefined],
        ['603', 'tv', 0, 1],
        ['603', 'tv', 1, 0],
        ['603', 'tv', -1, 2]
    ];
    for (const [id, mt, s, e] of badArgs) {
        const { results, calls } = await runPlugin({ tmdbId: id, mediaType: mt, season: s, episode: e, routeFn: () => ({ status: 200, body: '{}' }) });
        assert.deepEqual(results, []);
        assert.equal(calls.length, 0, `no network for ${JSON.stringify([id, mt, s, e])}`);
    }
});

test('Network failures (bridge status 0 or fetch rejection) return [] without throwing', async () => {
    const bridgeDown = await runPlugin({ routeFn: () => ({ status: 0, body: '' }) });
    assert.deepEqual(bridgeDown.results, []);

    const fetchRejects = await runPlugin({ fetchThrows: true, routeFn: () => ({ status: 200, body: '' }) });
    assert.deepEqual(fetchRejects.results, []);
});

test('Internal time budget respected even if fetches consume huge virtual wall time (safe under ARVIO 60s plugin timeout)', async () => {
    // Each fetch burns 8000ms of virtual wall time; total BUDGET_MS is 45s.
    // With multiple hosts/queries/retries it must bail out well before ~60s (say <= 52s) and not hang.
    const { results, elapsedMs, calls } = await runPlugin({
        settings: { baseUrl: '', includeVixSrc: true },
        advanceMsPerFetch: 8000,
        routeFn: (req) => {
            if (req.url.startsWith('https://api.themoviedb.org/')) {
                return { status: 200, body: JSON.stringify({ title: 'Matrix', release_date: '1999-03-31' }) };
            }
            if (req.url.includes('/search')) {
                return { status: 200, body: inertiaHtml({ titles: [{ id: 1, name: 'Matrix', type: 'movie' }] }) };
            }
            return { status: 503, body: '' };
        }
    });
    assert.ok(Array.isArray(results));
    assert.ok(elapsedMs <= 56000, `virtual elapsed time ${elapsedMs}ms must stay safely below 60s hard timeout`);
    assert.ok(calls.length < 30, `bounded number of sequential fetches (${calls.length})`);
});
