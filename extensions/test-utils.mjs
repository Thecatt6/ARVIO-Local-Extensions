import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

export function bridgeResponse(status, body = '', headers = {}, url = '') {
    const lower = {};
    for (const [key, value] of Object.entries(headers || {})) {
        lower[key.toLowerCase()] = String(value);
    }
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: '',
        url,
        headers: { get: (name) => lower[String(name).toLowerCase()] || null },
        text: () => Promise.resolve(text),
        json: () => Promise.resolve(JSON.parse(text || 'null')),
    };
}

export async function runProvider(relativeFile, {
    tmdbId = '603',
    mediaType = 'movie',
    season = null,
    episode = null,
    settings = {},
    routes = {},
    tmdbKey = null,
} = {}) {
    const filename = path.join(ROOT, relativeFile);
    const code = fs.readFileSync(filename, 'utf8');
    const calls = [];
    const warnings = [];
    const errors = [];

    const fetchMock = async (url, options = {}) => {
        const request = {
            url: String(url),
            method: String(options.method || 'GET').toUpperCase(),
            headers: { ...(options.headers || {}) },
            body: options.body || '',
            options,
        };
        calls.push(request);
        let routeResult;
        if (typeof routes === 'function') routeResult = await routes(request);
        else if (Object.prototype.hasOwnProperty.call(routes, request.url)) {
            const route = routes[request.url];
            routeResult = typeof route === 'function' ? await route(request) : route;
        }
        if (routeResult === undefined || routeResult === null) {
            return bridgeResponse(0, '', {}, request.url);
        }
        if (routeResult.ok !== undefined && routeResult.text !== undefined) return routeResult;
        return bridgeResponse(
            routeResult.status ?? 200,
            routeResult.body ?? '',
            routeResult.headers || {},
            request.url,
        );
    };

    const sandbox = {
        module: { exports: {} },
        console: {
            log() {},
            info() {},
            warn: (...args) => warnings.push(args.join(' ')),
            error: (...args) => errors.push(args.join(' ')),
        },
        fetch: fetchMock,
        SCRAPER_SETTINGS: settings,
        Date,
        Math,
    };
    sandbox.globalThis = sandbox;
    if (tmdbKey !== null && tmdbKey !== undefined) sandbox.TMDB_API_KEY = tmdbKey;

    vm.runInNewContext(code, sandbox, { filename: relativeFile, timeout: 10000 });
    if (typeof sandbox.module.exports.getStreams !== 'function') {
        throw new Error(`${relativeFile} does not export getStreams`);
    }
    const raw = await sandbox.module.exports.getStreams(tmdbId, mediaType, season, episode);
    return {
        result: JSON.parse(JSON.stringify(raw)),
        calls,
        warnings,
        errors,
        sandbox,
    };
}

export function inertiaHtml(props, version = 'test-version') {
    const json = JSON.stringify({ component: 'Anime', props, url: '/test', version });
    const escaped = json
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    return `<!doctype html><html><body><div id="app" data-page="${escaped}"></div></body></html>`;
}

export function xorBase64(plain, key) {
    const keyBytes = Buffer.from(key, 'utf8');
    const plainBytes = Buffer.from(plain, 'utf8');
    const encrypted = Buffer.alloc(plainBytes.length);
    for (let i = 0; i < plainBytes.length; i++) encrypted[i] = plainBytes[i] ^ keyBytes[i % keyBytes.length];
    return encrypted.toString('base64');
}
