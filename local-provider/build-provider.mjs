import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

function validateName(value) {
    if (typeof value !== "string" || !value.trim() || value.length > 100) throw Error("Invalid provider name");
    return value.trim();
}
function httpsUrl(value, query = false) {
    if (typeof value !== "string" || value.length > 4096 || /[\s\\#]/.test(value) ||
        !/^https:\/\/[a-zA-Z0-9.-]+(?::[0-9]{1,5})?(?:\/|\?|$)/.test(value)) throw Error("Expected an absolute HTTPS URL");
    const u = new URL(value);
    if (u.username || u.password || u.hash || (!query && u.search)) throw Error("Invalid URL");
    return u;
}
function origins(values) {
    if (!Array.isArray(values) || !values.length || values.length > 32) throw Error("Expected explicit origin allowlist");
    return [...new Set(values.map(value => {
        const u = httpsUrl(value);
        if (u.pathname !== "/" || u.search) throw Error("Origin must not contain a path");
        return u.origin;
    }))];
}
function check(raw, list, query = false) {
    const u = httpsUrl(raw, query);
    if (!list.includes(u.origin)) throw Error("URL origin not authorized");
    return u.href;
}
export function normalizeConfig(input) {
    if (!input || !Array.isArray(input.providers) || input.providers.length > 8 ||
        (input.media !== undefined && (!Array.isArray(input.media) || input.media.length > 100))) throw Error("Invalid provider configuration");
    const providers = input.providers.map(p => {
        const out = {
            name: validateName(p.name),
            idFormat: p.idFormat ?? "imdb",
            endpointOrigins: origins(p.endpointOrigins),
            mediaOrigins: origins(p.mediaOrigins)
        };
        if (!["imdb", "tmdb"].includes(out.idFormat)) throw Error("Invalid idFormat");
        if (Boolean(p.baseUrl) === Boolean(p.registryUrl)) throw Error("Choose exactly one baseUrl or registryUrl");
        if (p.baseUrl) {
            out.baseUrl = check(p.baseUrl, out.endpointOrigins);
        } else {
            out.registryOrigins = origins(p.registryOrigins);
            out.registryUrl = check(p.registryUrl, out.registryOrigins);
            out.registryFormat = p.registryFormat ?? "json";
            if (!["json", "html"].includes(out.registryFormat)) throw Error("Unsupported registry format");
            if (out.registryFormat === "html") {
                out.registrySelector = p.registrySelector ?? 'meta[name="provider-endpoint"]';
                out.registryAttribute = p.registryAttribute ?? "content";
                if (typeof out.registrySelector !== "string" || !out.registrySelector.trim() || out.registrySelector.length > 200 ||
                    !["content", "href", "data-endpoint"].includes(out.registryAttribute)) throw Error("Invalid HTML registry options");
            }
        }
        return out;
    });
    const media = (input.media ?? []).map(item => {
        if (!/^(movie:[1-9]\d{0,11}|tv:[1-9]\d{0,11}:\d{1,4}:[1-9]\d{0,3})$/.test(item.key)) throw Error("Invalid media key");
        const mediaOrigins = origins(item.mediaOrigins);
        return {
            key: item.key, name: validateName(item.name),
            title: typeof item.title === "string" ? item.title.slice(0, 200) : item.name,
            mediaOrigins, url: check(item.url, mediaOrigins, true)
        };
    });
    const imdbMap = {};
    for (const [k,v] of Object.entries(input.imdbMap ?? {})) {
        if (!/^(movie|tv):[1-9]\d{0,11}$/.test(k) || !/^tt\d{7,10}$/.test(v)) throw Error("Invalid IMDb mapping");
        imdbMap[k] = v;
    }
    if (Object.keys(imdbMap).length > 1000) throw Error("Too many IMDb mappings");
    if (!providers.length && !media.length) throw Error("No providers or direct media configured");
    return { providers, media, imdbMap };
}
export async function buildProvider(input) {
    const template = await readFile(new URL("./provider-template.js", import.meta.url), "utf8");
    const config = normalizeConfig(input);
    let fields;
    if (config.providers.length === 1 && !config.media.length) {
        const p = config.providers[0];
        const text = (key, label, value, description) => ({ key, label, type: "text", default: value, description,
            required: ["providerName", "sourceUrl", "endpointOrigins", "mediaOrigins"].includes(key) });
        const choice = (key, label, value, options) => ({ key, label, type: "choice", default: value, options });
        fields = [
            text("providerName", "Provider name", p.name),
            choice("sourceType", "Endpoint source", p.baseUrl ? "static" : "registry", ["static", "registry"]),
            text("sourceUrl", "Endpoint or registry URL", p.baseUrl || p.registryUrl, "HTTPS URL"),
            choice("idFormat", "Media IDs", p.idFormat, ["imdb", "tmdb"]),
            choice("registryFormat", "Registry format", p.registryFormat ?? "json", ["json", "html"]),
            text("registrySelector", "HTML selector", p.registrySelector ?? 'meta[name="provider-endpoint"]'),
            choice("registryAttribute", "HTML attribute", p.registryAttribute ?? "content", ["content", "href", "data-endpoint"]),
            text("registryOrigins", "Approved registry origins", (p.registryOrigins ?? []).join(", "), "Comma-separated HTTPS origins"),
            text("endpointOrigins", "Approved API origins", p.endpointOrigins.join(", "), "Comma-separated HTTPS origins"),
            text("mediaOrigins", "Approved media origins", p.mediaOrigins.join(", "), "Comma-separated HTTPS origins"),
            { key: "imdbMap", label: "IMDb mapping (optional)", type: "json", default: JSON.stringify(config.imdbMap, null, 2) }
        ];
    } else {
        fields = [
            { key: "configuration", label: "Provider configuration", type: "json",
              default: JSON.stringify(config, null, 2), description: "Providers, approved origins and direct media" }
        ];
    }
    const header = "// @arvio-settings " + JSON.stringify(fields);
    if (header.length > 65_000 || fields.some(f => f.default.length > (f.type === "json" ? 24_000 : 2_000))) {
        throw Error("Configuration too large for in-app settings");
    }
    // Function replacer prevents dollar sequences in configuration from being interpolated.
    return header + "\n" + template.replace("/*__CONFIG__*/ null", () => JSON.stringify(config));
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
    const [input, output] = process.argv.slice(2);
    if (!input || !output || !output.endsWith(".js")) {
        console.error("Usage: node build-provider.mjs config.json output.js");
        process.exitCode = 1;
    } else {
        try {
            const source = await buildProvider(JSON.parse(await readFile(input, "utf8")));
            await writeFile(output, source, { flag: "wx" });
            console.log("Created " + output + " — import it in ARVIO (sideload).");
        } catch (e) {
            console.error(e.message);
            process.exitCode = 1;
        }
    }
}
