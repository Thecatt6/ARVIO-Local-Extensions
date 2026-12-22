import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { buildProvider, normalizeConfig } from "./build-provider.mjs";

const config = {
    providers: [{
        name: "Example", registryUrl: "https://registry.example/endpoint",
        registryOrigins: ["https://registry.example"], endpointOrigins: ["https://a.example", "https://b.example"],
        mediaOrigins: ["https://media.example"]
    }],
    imdbMap: { "movie:42": "tt1234567", "tv:42": "tt1234567" }
};
const stream = { title: "Test", url: "https://media.example/test.mp4?x=1" };
function response(url, body, status = 200) {
    return { ok: status >= 200 && status < 300, status, url,
        text: async () => typeof body === "string" ? body : JSON.stringify(body) };
}
async function provider(input, fetcher, options = {}) {
    const requests = [];
    // Mock only host-provided facilities. No browser globals or Node APIs inside the script.
    const context = {
        module: { exports: {} }, console: { warn() {} },
        ARVIO_FETCH_REDIRECT_ERROR: options.redirectSupport ?? true,
        ARVIO_FETCH_PUBLIC_ONLY: options.redirectSupport ?? true,
        TMDB_API_KEY: options.key,
        SCRAPER_SETTINGS: options.settings,
        fetch: async (url, opts) => {
            requests.push(url);
            assert.equal(opts.redirect, "error");
            assert.equal(opts.arvioPublicOnly, true);
            return fetcher(url, opts);
        },
        cheerio: { load(html) {
            assert.equal(html, "mock HTML");
            return selector => {
                assert.equal(selector, 'meta[name="provider-endpoint"]');
                return { length: options.elementCount ?? 1, attr(name) {
                    assert.equal(name, "content");
                    return "https://a.example/";
                }};
            };
        }}
    };
    vm.runInNewContext(await buildProvider(input), context);
    return { requests, get: async (...args) => JSON.parse(JSON.stringify(await context.module.exports.getStreams(...args))) };
}
test("movie IMDb mapping and direct URL conversion", async () => {
    const p = await provider(config, url => response(url, url.includes("registry") ?
        { baseUrl: "https://a.example/api" } : { streams: [stream, stream, { url: "https://foreign.example/no" }] }));
    assert.equal((await p.get("42", "movie")).length, 1);
    assert.deepEqual(p.requests, ["https://registry.example/endpoint", "https://a.example/api/stream/movie/tt1234567.json"]);
});
test("episode mapping with season and episode", async () => {
    const p = await provider(config, url => response(url, url.includes("registry") ?
        { baseUrl: "https://a.example" } : { streams: [stream] }));
    assert.equal((await p.get("42", "tv", 2, 3)).length, 1);
    assert.equal(p.requests[1], "https://a.example/stream/series/tt1234567%3A2%3A3.json");
    assert.deepEqual(await p.get("42", "tv", 2), []);
});
test("TMDB key used for IMDb metadata lookup, only once", async () => {
    const p = await provider({ ...config, imdbMap: {} }, url => {
        if (url.startsWith("https://api.themoviedb.org/")) return response(url, { imdb_id: "tt1234567" });
        return response(url, url.includes("registry") ? { baseUrl: "https://a.example" } : { streams: [stream] });
    }, { key: "fixture" });
    assert.equal((await p.get("42", "movie")).length, 1);
    assert.match(p.requests[0], /\/movie\/42\/external_ids\?api_key=fixture$/);
});
test("TMDB-native endpoint without extra key", async () => {
    const p = await provider({ providers: [{...config.providers[0], idFormat: "tmdb"}] },
        url => response(url, url.includes("registry") ? {baseUrl: "https://a.example"} : { streams: [stream] }));
    assert.equal((await p.get("42", "tv", 0, 3)).length, 1);
    assert.match(p.requests[1], /tmdb%3A42%3A0%3A3\.json$/);
});
test("re-read registry once on endpoint failure", async () => {
    let count = 0;
    const p = await provider(config, url => url.includes("registry") ?
        response(url, { baseUrl: ++count === 1 ? "https://a.example" : "https://b.example" }) :
        url.includes("a.example") ? response(url, "", 503) : response(url, {streams:[stream]}));
    assert.equal((await p.get("42", "movie")).length, 1);
    assert.equal(p.requests.length, 4);
    assert.match(p.requests[3], /b\.example/);
});
test("reject unauthorized registry endpoint without contacting it", async () => {
    const p = await provider(config, url => response(url, { baseUrl: "https://evil.example" }));
    assert.deepEqual(await p.get("42", "movie"), []);
    assert.equal(p.requests.length, 1);
});
test("HTML registry must contain exactly one matching tag", async () => {
    const html = { ...config, providers: [{...config.providers[0], registryFormat: "html"}] };
    const f = url => response(url, url.includes("registry") ? "mock HTML" : {streams:[stream]});
    const p = await provider(html, f);
    assert.equal((await p.get("42", "movie")).length, 1);
    const bad = await provider(html, f, {elementCount: 2});
    assert.deepEqual(await bad.get("42", "movie"), []);
    assert.equal(bad.requests.length, 1);
});
test("fail closed on runtime without strict redirect support", async () => {
    const p = await provider(config, () => { throw Error("unexpected request"); }, { redirectSupport: false });
    assert.deepEqual(await p.get("42", "movie"), []);
    assert.equal(p.requests.length, 0);
});
test("unexpected final URL rejected, even when response success", async () => {
    const p = await provider(config, () => response("https://evil.example/endpoint", {baseUrl:"https://a.example"}));
    assert.deepEqual(await p.get("42", "movie"), []);
    assert.equal(p.requests.length, 1);
});
test("oversized registry and malformed streams", async () => {
    const p = await provider(config, url => response(url, "x".repeat(262145)));
    assert.deepEqual(await p.get("42", "movie"), []);
    assert.equal(p.requests.length, 1);
});
test("direct media requires no HTTP lookup and matches exact title", async () => {
    const p = await provider({ providers: [], media: [{
        key:"movie:42", name:"Demo", url:stream.url, mediaOrigins:["https://media.example"]
    }] }, () => {throw Error("unexpected");});
    assert.equal((await p.get("42","movie")).length, 1);
    assert.deepEqual(await p.get("43","movie"), []);
    assert.equal(p.requests.length, 0);
});
test("config rejects unsafe or incomplete URL policies", () => {
    for (const url of ["https://registry.example@evil.example/path", "http://registry.example/endpoint", "https://evil.example/endpoint"]) {
        assert.throws(() => normalizeConfig({providers:[{...config.providers[0], registryUrl:url}]}));
    }
});
test("provider failure isolated from direct media", async () => {
    const p = await provider({...config, media:[{key:"movie:42", name:"Demo", url:stream.url, mediaOrigins:["https://media.example"]}]},
        () => {throw Error("fixture unavailable");});
    assert.equal((await p.get("42","movie")).length, 1);
});
test("open film demo only returns the corresponding TMDB movie", async () => {
    const context = { module: { exports: {} } };
    vm.runInNewContext(await readFile(new URL("./demo-big-buck-bunny.js", import.meta.url), "utf8"), context);
    const get = context.module.exports.getStreams;
    assert.equal((await get("10378", "movie")).length, 1);
    assert.equal((await get("603", "movie")).length, 0);
    assert.equal((await get("10378", "tv")).length, 0);
});
test("generated schema defaults work through the actual app settings contract", async () => {
    const source = await buildProvider(config);
    const fields = JSON.parse(source.split("\n")[0].replace("// @arvio-settings ", ""));
    const settings = Object.fromEntries(fields.map(f => [f.key, f.default]));
    const p = await provider(config, url => response(url, url.includes("registry") ?
        {baseUrl:"https://a.example"} : {streams:[stream]}), {settings});
    assert.equal((await p.get("42","movie")).length, 1);
});
test("in-app changes are applied without rebuilding script", async () => {
    const source = await buildProvider(config);
    const fields = JSON.parse(source.split("\n")[0].replace("// @arvio-settings ", ""));
    const settings = Object.fromEntries(fields.map(f => [f.key, f.default]));
    Object.assign(settings, {sourceType:"static", sourceUrl:"https://b.example/api", idFormat:"tmdb"});
    const p = await provider(config, url => response(url, {streams:[stream]}), {settings});
    assert.equal((await p.get("42","movie")).length, 1);
    assert.deepEqual(p.requests, ["https://b.example/api/stream/movie/tmdb%3A42.json"]);
    settings.sourceUrl = "https://not-approved.example/api";
    const bad = await provider(config, () => { throw Error("unexpected network"); }, {settings});
    assert.deepEqual(await bad.get("42","movie"), []);
    assert.deepEqual(bad.requests, []);
});
test("advanced JSON settings can change direct media safely", async () => {
    const input = {providers:[], media:[{key:"movie:42",name:"Demo", url:stream.url,mediaOrigins:["https://media.example"]}]};
    const updated = {...input, media:[{...input.media[0],url:"https://media.example/new.mp4"}]};
    const p = await provider(input, () => {throw Error("unexpected");}, {settings:{configuration: JSON.stringify(updated)}});
    assert.equal((await p.get("42","movie"))[0].url, "https://media.example/new.mp4");
});
