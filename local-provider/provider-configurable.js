// @arvio-settings [{"key":"providerName","label":"Provider name","type":"text","default":"My authorized provider","required":true},{"key":"sourceType","label":"Endpoint source","type":"choice","default":"registry","options":["static","registry"]},{"key":"sourceUrl","label":"Endpoint or registry URL","type":"text","default":"https://registry.example.org/endpoint.json","description":"HTTPS URL","required":true},{"key":"idFormat","label":"Media IDs","type":"choice","default":"imdb","options":["imdb","tmdb"]},{"key":"registryFormat","label":"Registry format","type":"choice","default":"json","options":["json","html"]},{"key":"registrySelector","label":"HTML selector","type":"text","default":"meta[name=\"provider-endpoint\"]","required":false},{"key":"registryAttribute","label":"HTML attribute","type":"choice","default":"content","options":["content","href","data-endpoint"]},{"key":"registryOrigins","label":"Approved registry origins","type":"text","default":"https://registry.example.org","description":"Comma-separated HTTPS origins","required":false},{"key":"endpointOrigins","label":"Approved API origins","type":"text","default":"https://api-a.example.org, https://api-b.example.org","description":"Comma-separated HTTPS origins","required":true},{"key":"mediaOrigins","label":"Approved media origins","type":"text","default":"https://video.example.org","description":"Comma-separated HTTPS origins","required":true},{"key":"imdbMap","label":"IMDb mapping (optional)","type":"json","default":"{}"}]
// ARVIO Stream Lab local provider. Generated configuration replaces the marker below.
// Only explicit, authorized HTTPS origins are supported.
(function () {
    "use strict";
    const defaultConfig = {"providers":[{"name":"My authorized provider","idFormat":"imdb","endpointOrigins":["https://api-a.example.org","https://api-b.example.org"],"mediaOrigins":["https://video.example.org"],"registryOrigins":["https://registry.example.org"],"registryUrl":"https://registry.example.org/endpoint.json","registryFormat":"json"}],"media":[],"imdbMap":{}};
    const config = readConfig(defaultConfig);
    const MAX_DOCUMENT = 256 * 1024;
    const MAX_STREAMS = 100;

    function parseHttps(raw, allowQuery) {
        if (typeof raw !== "string" || raw.length > 4096 || /[\s\\#]/.test(raw)) throw Error("Invalid URL");
        // Do not rely on QuickJS's partial browser URL polyfill. Reject userinfo,
        // ambiguous authorities, encoded hostnames, IPv6 and non-HTTPS URLs.
        const match = /^https:\/\/([a-zA-Z0-9.-]+)(?::([0-9]{1,5}))?(\/[^?]*)?(\?[^#]*)?$/.exec(raw);
        if (!match || !match[1].split(".").every(x => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(x)) ||
            (match[2] && (+match[2] < 1 || +match[2] > 65535)) || (!allowQuery && match[4])) throw Error("Invalid HTTPS URL");
        const origin = "https://" + match[1].toLowerCase() + (match[2] && +match[2] !== 443 ? ":" + Number(match[2]) : "");
        const path = match[3] || "/";
        return { origin, path, href: origin + path + (match[4] || "") };
    }
    function allowed(raw, origins, allowQuery = false) {
        const url = parseHttps(raw, allowQuery);
        if (!origins.includes(url.origin)) throw Error("Origin not authorized");
        return url;
    }
    function readConfig(defaults) {
        try {
            const saved = globalThis.SCRAPER_SETTINGS || {};
            let input = defaults;
            if (typeof saved.configuration === "string") {
                input = JSON.parse(saved.configuration);
            } else if (defaults.providers.length === 1 && !defaults.media.length && typeof saved.sourceType === "string") {
                const base = defaults.providers[0];
                const csv = value => String(value).split(",").map(s => s.trim()).filter(Boolean);
                const provider = {
                    name: saved.providerName ?? base.name,
                    idFormat: saved.idFormat ?? base.idFormat,
                    endpointOrigins: csv(saved.endpointOrigins ?? base.endpointOrigins.join(",")),
                    mediaOrigins: csv(saved.mediaOrigins ?? base.mediaOrigins.join(","))
                };
                if (saved.sourceType === "static") {
                    provider.baseUrl = saved.sourceUrl;
                } else if (saved.sourceType === "registry") {
                    Object.assign(provider, {
                        registryUrl: saved.sourceUrl,
                        registryOrigins: csv(saved.registryOrigins ?? ""),
                        registryFormat: saved.registryFormat ?? "json",
                        registrySelector: saved.registrySelector ?? 'meta[name="provider-endpoint"]',
                        registryAttribute: saved.registryAttribute ?? "content"
                    });
                } else throw Error("Invalid source type");
                input = { providers: [provider], media: [], imdbMap: typeof saved.imdbMap === "string" ? JSON.parse(saved.imdbMap) : defaults.imdbMap };
            }
            if (!input || !Array.isArray(input.providers) || input.providers.length > 8 ||
                !Array.isArray(input.media) || input.media.length > 100) throw Error("Invalid configuration");
            const origins = values => {
                if (!Array.isArray(values) || !values.length || values.length > 32) throw Error("Invalid origins");
                return [...new Set(values.map(value => {
                    const u = parseHttps(value, false);
                    if (u.path !== "/") throw Error("Invalid origin");
                    return u.origin;
                }))];
            };
            const name = value => {
                if (typeof value !== "string" || !value.trim() || value.length > 100) throw Error("Invalid name");
                return value.trim();
            };
            const providers = input.providers.map(p => {
                const out = { name: name(p.name), idFormat: p.idFormat ?? "imdb",
                    endpointOrigins: origins(p.endpointOrigins), mediaOrigins: origins(p.mediaOrigins) };
                if (!["imdb", "tmdb"].includes(out.idFormat) || Boolean(p.baseUrl) === Boolean(p.registryUrl)) throw Error("Invalid provider");
                if (p.baseUrl) out.baseUrl = allowed(p.baseUrl, out.endpointOrigins).href;
                else {
                    out.registryOrigins = origins(p.registryOrigins);
                    out.registryUrl = allowed(p.registryUrl, out.registryOrigins).href;
                    out.registryFormat = p.registryFormat ?? "json";
                    if (!["json", "html"].includes(out.registryFormat)) throw Error("Invalid registry");
                    if (out.registryFormat === "html") {
                        out.registrySelector = p.registrySelector ?? 'meta[name="provider-endpoint"]';
                        out.registryAttribute = p.registryAttribute ?? "content";
                        if (typeof out.registrySelector !== "string" || !out.registrySelector.trim() || out.registrySelector.length > 200 ||
                            !["content", "href", "data-endpoint"].includes(out.registryAttribute)) throw Error("Invalid HTML settings");
                    }
                }
                return out;
            });
            const media = input.media.map(item => {
                if (!/^(movie:[1-9]\d{0,11}|tv:[1-9]\d{0,11}:\d{1,4}:[1-9]\d{0,3})$/.test(item.key)) throw Error("Invalid media key");
                const mediaOrigins = origins(item.mediaOrigins);
                return { key: item.key, name: name(item.name), title: typeof item.title === "string" ? item.title.slice(0, 200) : item.name,
                    mediaOrigins, url: allowed(item.url, mediaOrigins, true).href };
            });
            const imdbMap = {};
            const entries = Object.entries(input.imdbMap ?? {});
            if (entries.length > 1000) throw Error("Too many mappings");
            for (const [k,v] of entries) {
                if (!/^(movie|tv):[1-9]\d{0,11}$/.test(k) || !/^tt\d{7,10}$/.test(v)) throw Error("Invalid mapping");
                imdbMap[k] = v;
            }
            return { providers, media, imdbMap };
        } catch (_) {
            console.warn("Local provider settings invalid");
            return null;
        }
    }

    async function document(url, accept) {
        // Older ARVIO builds silently follow redirects; fail closed on those.
        if (globalThis.ARVIO_FETCH_REDIRECT_ERROR !== true || globalThis.ARVIO_FETCH_PUBLIC_ONLY !== true) throw Error("Update ARVIO to use this provider");
        const response = await fetch(url.href, { redirect: "error", arvioPublicOnly: true, headers: { Accept: accept } });
        if (!response.ok || response.status < 200 || response.status >= 300) throw Error("HTTP request failed");
        if (!response.url || parseHttps(response.url, true).href !== url.href) throw Error("Unexpected response URL");
        const text = await response.text();
        if (typeof text !== "string" || text.length > MAX_DOCUMENT || unescape(encodeURIComponent(text)).length > MAX_DOCUMENT) throw Error("Document too large");
        return text;
    }

    async function resolve(provider) {
        if (provider.baseUrl) return allowed(provider.baseUrl, provider.endpointOrigins);
        const registry = allowed(provider.registryUrl, provider.registryOrigins);
        const isHtml = provider.registryFormat === "html";
        const body = await document(registry, isHtml ? "text/html" : "application/json");
        let value;
        if (isHtml) {
            const $ = cheerio.load(body);
            const el = $(provider.registrySelector || 'meta[name="provider-endpoint"]');
            if (el.length !== 1) throw Error("Expected one registry element");
            value = el.attr(provider.registryAttribute || "content");
        } else {
            value = JSON.parse(body).baseUrl;
        }
        if (typeof value !== "string" || !value.trim()) throw Error("Registry missing endpoint");
        value = value.trim();
        // Absolute HTTPS or root-relative paths only; never protocol-relative URLs.
        if (value.startsWith("/") && !value.startsWith("//")) value = registry.origin + value;
        return allowed(value, provider.endpointOrigins);
    }

    function cleanStreams(streams, provider) {
        if (!Array.isArray(streams)) throw Error("Invalid stream response");
        const out = [];
        for (const stream of streams.slice(0, MAX_STREAMS)) {
            try {
                const url = allowed(stream.url, provider.mediaOrigins, true);
                if (out.some(entry => entry.url === url.href)) continue;
                out.push({
                    name: provider.name,
                    provider: provider.name,
                    title: typeof stream.title === "string" ? stream.title.slice(0, 200) : provider.name,
                    url: url.href,
                    ...(typeof stream.quality === "string" ? { quality: stream.quality.slice(0, 40) } : {})
                });
            } catch (_) { /* Invalid entries do not invalidate other streams. */ }
        }
        return out;
    }

    async function request(provider, endpoint, type, id) {
        const url = allowed(endpoint.origin + endpoint.path.replace(/\/$/, "") +
            "/stream/" + type + "/" + encodeURIComponent(id) + ".json", provider.endpointOrigins);
        return cleanStreams(JSON.parse(await document(url, "application/json")).streams, provider);
    }

    async function loadProvider(provider, type, id) {
        try {
            const endpoint = await resolve(provider);
            try {
                return await request(provider, endpoint, type, id);
            } catch (first) {
                if (!provider.registryUrl) throw first;
                const updated = await resolve(provider);
                if (updated.href === endpoint.href) throw first;
                return await request(provider, updated, type, id);
            }
        } catch (_) {
            console.warn("Local provider unavailable: " + provider.name);
            return [];
        }
    }

    async function imdbId(tmdbId, kind) {
        const key = kind + ":" + tmdbId;
        if (config.imdbMap && /^tt\d{7,10}$/.test(config.imdbMap[key] || "")) return config.imdbMap[key];
        if (typeof globalThis.TMDB_API_KEY !== "string" || !globalThis.TMDB_API_KEY) return null;
        const url = parseHttps("https://api.themoviedb.org/3/" + kind + "/" + tmdbId +
            "/external_ids?api_key=" + encodeURIComponent(globalThis.TMDB_API_KEY), true);
        try {
            const data = JSON.parse(await document(url, "application/json"));
            return /^tt\d{7,10}$/.test(data.imdb_id || "") ? data.imdb_id : null;
        } catch (_) { return null; }
    }

    module.exports.getStreams = async function (tmdbId, mediaType, season, episode) {
        const id = String(tmdbId);
        if (!config || !/^[1-9]\d{0,11}$/.test(id)) return [];
        const kind = mediaType === "movie" ? "movie" : (mediaType === "tv" || mediaType === "series" ? "tv" : null);
        if (!kind || (kind === "tv" && (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 1))) return [];
        const type = kind === "movie" ? "movie" : "series";
        let lookup;
        const suffix = kind === "tv" ? ":" + season + ":" + episode : "";
        const batches = await Promise.all(config.providers.map(async provider => {
            if (provider.idFormat === "tmdb") return loadProvider(provider, type, "tmdb:" + id + suffix);
            if (!lookup) lookup = imdbId(id, kind);
            const imdb = await lookup;
            return imdb ? loadProvider(provider, type, imdb + suffix) : [];
        }));
        const key = kind + ":" + id + suffix;
        const staticStreams = config.media.filter(item => item.key === key).map(item =>
            cleanStreams([item], { name: item.name, mediaOrigins: item.mediaOrigins })).flat();
        const results = [...staticStreams, ...batches.flat()];
        return results.filter((item, index) => results.findIndex(other => other.url === item.url) === index).slice(0, MAX_STREAMS);
    };
})();
