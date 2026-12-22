import { generateKeyPairSync, createPrivateKey, createPublicKey, createHash, sign } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";

function canonicalUrl(raw) {
    const url = new URL(raw);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
        url.href !== raw || !url.hostname.includes(".") || !/[a-z]/.test(url.hostname) ||
        url.hostname.includes(":") || url.hostname.endsWith(".local"))
        throw Error("Use canonical public HTTPS URL (no query, credentials, or fragment)");
    return url;
}
function identity(id, version) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$/.test(id) || !Number.isInteger(version) ||
        version < 1 || version > 2147483647) throw Error("Invalid ID or version");
}
function checkKey(key) {
    if (key.asymmetricKeyType !== "ec" || key.asymmetricKeyDetails.namedCurve !== "prime256v1")
        throw Error("Use P-256 publisher key");
    return key;
}
export function generatePublisher() {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    return { privatePem: privateKey.export({ type: "pkcs8", format: "pem" }),
        publicHex: publicKey.export({ type: "spki", format: "der" }).toString("hex") };
}
export function stampScript(code, id, version, feedUrl, publicHex) {
    identity(id, version);
    canonicalUrl(feedUrl);
    checkKey(createPublicKey({ key: Buffer.from(publicHex, "hex"), type: "spki", format: "der" }));
    if (/^\/\/ @arvio-update /m.test(code)) throw Error("Script already has update declaration; stamp an unstamped source");
    return "// @arvio-update " + JSON.stringify({id, version, feedUrl, publicKey: publicHex}) + "\n" + code;
}
export function signRelease(bytes, id, version, format, packageUrl, privatePem) {
    identity(id, version);
    const url = canonicalUrl(packageUrl);
    if (!["js", "zip"].includes(format) || !url.pathname.endsWith("." + format) ||
        bytes.length === 0 || bytes.length > 5 * 1024 * 1024) throw Error("Invalid package");
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const key = checkKey(createPrivateKey(privatePem));
    if (format === "js") {
        const header = bytes.toString("utf8").split("\n").slice(0, 24).filter(l => l.startsWith("// @arvio-update "));
        if (header.length !== 1) throw Error("Signed script must have one update declaration");
        const meta = JSON.parse(header[0].slice("// @arvio-update ".length));
        const publicHex = createPublicKey(key).export({ type:"spki", format:"der" }).toString("hex");
        if (meta.id !== id || meta.version !== version || meta.publicKey !== publicHex ||
            canonicalUrl(meta.feedUrl).origin !== url.origin) throw Error("Package metadata differs from release");
    }
    const message = ["ARVIO-LOCAL-UPDATE-V1", id, String(version), format, packageUrl, sha256].join("\n");
    return { id, version, format, packageUrl, sha256, signature: sign("sha256", Buffer.from(message), key).toString("hex") };
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
    try {
        const [cmd, ...args] = process.argv.slice(2);
        if (cmd === "keygen" && args.length === 2) {
            const keys = generatePublisher();
            await writeFile(args[0], keys.privatePem, {flag:"wx", mode:0o600});
            await writeFile(args[1], keys.publicHex + "\n", {flag:"wx"});
        } else if (cmd === "stamp-js" && args.length === 6) {
            const [input, output, id, version, feed, publicFile] = args;
            await writeFile(output, stampScript(await readFile(input,"utf8"), id, Number(version), feed,
                (await readFile(publicFile,"utf8")).trim()), {flag:"wx"});
        } else if (cmd === "sign" && args.length === 6) {
            const [input, output, id, version, url, keyFile] = args;
            const format = extname(input).slice(1).toLowerCase();
            const release = signRelease(await readFile(input), id, Number(version), format, url, await readFile(keyFile,"utf8"));
            await writeFile(output, JSON.stringify(release, null, 2)+"\n", {flag:"wx"});
        } else {
            throw Error("Commands: keygen PRIVATE.pem PUBLIC.hex | stamp-js IN.js OUT.js ID VERSION FEED_URL PUBLIC.hex | sign PACKAGE FEED.json ID VERSION PACKAGE_URL PRIVATE.pem");
        }
    } catch (e) { console.error(e.message); process.exitCode = 1; }
}
