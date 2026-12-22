// Build the GitHub Release payload for ARVIO Local Extensions.
// Only Node.js built-ins are used (no npm install needed).
// Produces byte-identical standalone .js assets plus manifest.json, SHA256SUMS and release notes.

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import vm from "node:vm";

export const DEFAULT_TAG = "extensions-latest";
export const DEFAULT_REPO = "Thecatt6/ARVIO-Local-Extensions";
export const MAX_PACKAGE_BYTES = 5 * 1024 * 1024; // ARVIO single-package limit (5 MiB)
const MANIFEST_SCHEMA_VERSION = 1;

// Every ready-to-import .js script in this repository, listed explicitly so that
// release asset names, ids and contents are deterministic and reviewable.
export const IMPORTABLE_EXTENSIONS = [
    { id: "bingebang", name: "BingeBang", path: "extensions/bingebang/BingeBang.js", group: "extensions" },
    { id: "streamingcommunity", name: "StreamingCommunity", path: "extensions/streamingcommunity/StreamingCommunity.js", group: "extensions" },
    { id: "fprime", name: "Fprime", path: "extensions/fprime/Fprime.js", group: "extensions" },
    { id: "demo-big-buck-bunny", name: "Demo Big Buck Bunny", path: "local-provider/demo-big-buck-bunny.js", group: "local-provider" },
    { id: "demo-local-addon", name: "Open Film (demo local addon)", path: "local-provider/demo-local-addon.js", group: "local-provider" },
    { id: "demo-media-formats", name: "Demo Media Formats", path: "local-provider/demo-media-formats.js", group: "local-provider" },
    { id: "provider-configurable", name: "Provider configurabile", path: "local-provider/provider-configurable.js", group: "local-provider" },
];

// .js files in the scanned folders that are NOT ready for direct import, with the reason why.
export const EXCLUDED_JS = [
    {
        path: "local-provider/provider-template.js",
        reason: "Template per scripts Node (build-provider.mjs): contiene /*__CONFIG__*/ null e non dichiara @arvio-settings. Per l'uso nell'app importare provider-configurable.js.",
    },
];

const SKIP_DIRS = new Set(["fixtures", "node_modules", "generated"]);

export function sha256Hex(bytes) {
    return createHash("sha256").update(bytes).digest("hex");
}

function toPosix(p) {
    return p.split(sep).join("/");
}

export function collectRepoJsPaths(repoRoot) {
    const found = [];
    function walk(absDir) {
        if (!existsSync(absDir)) return;
        for (const dirent of readdirSync(absDir, { withFileTypes: true })) {
            if (dirent.name.startsWith(".")) continue;
            const full = join(absDir, dirent.name);
            if (dirent.isDirectory()) {
                if (!SKIP_DIRS.has(dirent.name)) walk(full);
            } else if (dirent.isFile() && dirent.name.endsWith(".js")) {
                found.push(toPosix(relative(repoRoot, full)));
            }
        }
    }
    walk(join(repoRoot, "extensions"));
    walk(join(repoRoot, "local-provider"));
    return found.sort();
}

export function findUncoveredJsPaths(foundPaths, published = IMPORTABLE_EXTENSIONS, excluded = EXCLUDED_JS) {
    const known = new Set([...published.map(e => e.path), ...excluded.map(e => e.path)]);
    return [...new Set(foundPaths.filter(p => !known.has(p)))].sort();
}

function headerLine(code, prefix, maxLines) {
    const lines = code.split("\n").slice(0, maxLines).filter(l => l.startsWith(prefix));
    if (lines.length > 1) throw new Error(`Dichiarazione ${prefix.trim()} duplicata`);
    if (!lines.length) return null;
    return JSON.parse(lines[0].slice(prefix.length));
}

export function inspectScript(sourcePath, code) {
    if (/^\/\/ @arvio-update /m.test(code)) {
        throw new Error(`${sourcePath}: usa già @arvio-update firmato; questa release pubblica i .js originali non firmati`);
    }
    const settings = headerLine(code, "// @arvio-settings ", 20);
    if (settings !== null && !Array.isArray(settings)) {
        throw new Error(`${sourcePath}: @arvio-settings non è un array JSON`);
    }
    const addon = headerLine(code, "// @arvio-addon ", 24);

    // Syntax check + top-level evaluation in an isolated QuickJS-like sandbox (no network at load time).
    const moduleObj = { exports: {} };
    const sandbox = {
        module: moduleObj,
        exports: moduleObj.exports,
        console: { log() {}, info() {}, warn() {}, error() {} },
    };
    sandbox.globalThis = sandbox;
    new vm.Script(code, { filename: sourcePath }); // syntax check first, for a clear error message
    vm.runInNewContext(code, sandbox, { filename: sourcePath, timeout: 2000 });

    const hasGetStreams = typeof moduleObj.exports.getStreams === "function";
    const hasHandleResource = typeof moduleObj.exports.handleResource === "function";
    if (hasGetStreams === hasHandleResource) {
        throw new Error(`${sourcePath}: deve esportare esattamente uno tra getStreams e handleResource`);
    }
    const contract = hasGetStreams ? "getStreams" : "handleResource";
    if (addon && contract !== "handleResource") {
        throw new Error(`${sourcePath}: dichiara @arvio-addon ma non esporta handleResource`);
    }
    return {
        contract,
        addonId: addon ? String(addon.id) : null,
        settingsCount: Array.isArray(settings) ? settings.length : 0,
    };
}

function validateIds(entries) {
    for (const key of ["id", "fileName"]) {
        const seen = new Set();
        for (const e of entries) {
            if (seen.has(e[key])) throw new Error(`Valore duplicato per ${key}: ${e[key]}`);
            seen.add(e[key]);
        }
    }
    const addonIds = entries.map(e => e.addonId).filter(Boolean);
    if (new Set(addonIds).size !== addonIds.length) throw new Error("addonId duplicato nella release");
}

export function collectEntries(repoRoot) {
    const uncovered = findUncoveredJsPaths(collectRepoJsPaths(repoRoot));
    if (uncovered.length) {
        throw new Error(
            `File .js trovati ma non classificati in scripts/build-release.mjs: ${uncovered.join(", ")}. ` +
            "Aggiungili a IMPORTABLE_EXTENSIONS se importabili o a EXCLUDED_JS con il motivo."
        );
    }
    for (const excluded of EXCLUDED_JS) {
        if (IMPORTABLE_EXTENSIONS.some(e => e.path === excluded.path)) {
            throw new Error(`${excluded.path} non può essere sia pubblicato sia escluso`);
        }
    }

    const entries = IMPORTABLE_EXTENSIONS.map(spec => {
        const abs = join(repoRoot, spec.path);
        const bytes = readFileSync(abs); // throws if a listed file was deleted/renamed
        if (bytes.length === 0 || bytes.length > MAX_PACKAGE_BYTES) {
            throw new Error(`${spec.path}: dimensione non valida (${bytes.length} byte, limite ${MAX_PACKAGE_BYTES})`);
        }
        const fileName = spec.path.split("/").pop();
        const info = inspectScript(spec.path, bytes.toString("utf8"));
        return {
            id: spec.id,
            name: spec.name,
            group: spec.group,
            fileName,
            path: spec.path,
            contract: info.contract,
            addonId: info.addonId,
            size: bytes.length,
            sha256: sha256Hex(bytes),
            bytes,
        };
    });
    entries.sort((a, b) => (a.fileName < b.fileName ? -1 : a.fileName > b.fileName ? 1 : 0));
    validateIds(entries);
    return entries;
}

export function contentHashFor(entries) {
    const input = entries.map(e => `${e.sha256}  ${e.fileName}\n`).join("");
    return sha256Hex(Buffer.from(input, "utf8"));
}

export function renderSha256Sums(entries) {
    return entries.map(e => `${e.sha256}  ${e.fileName}`).join("\n") + "\n";
}

export function buildManifest({ repoSlug, tag, commit, version, entries }) {
    const releaseBase = `https://github.com/${repoSlug}/releases/download/${tag}`;
    const publicEntries = entries.map(e => ({
        id: e.id,
        name: e.name,
        group: e.group,
        fileName: e.fileName,
        path: e.path,
        contract: e.contract,
        addonId: e.addonId,
        version,
        size: e.size,
        sha256: e.sha256,
        url: `${releaseBase}/${e.fileName}`,
        sourceUrl: `https://raw.githubusercontent.com/${repoSlug}/${commit}/${e.path}`,
    }));
    return {
        schemaVersion: MANIFEST_SCHEMA_VERSION,
        name: "ARVIO Local Extensions",
        version,
        tag,
        commit,
        repository: repoSlug,
        releaseUrl: `https://github.com/${repoSlug}/releases/tag/${tag}`,
        manifestUrl: `${releaseBase}/manifest.json`,
        contentHash: contentHashFor(entries),
        files: publicEntries,
    };
}

function formatBytes(n) {
    return n >= 1024 ? `${(n / 1024).toFixed(1)} KiB` : `${n} B`;
}

export function renderReleaseNotes(manifest) {
    const rows = manifest.files.map(f =>
        `| ${f.name} | [\`${f.fileName}\`](${f.url}) | \`${f.group}\` | \`${f.contract}\` | ${formatBytes(f.size)} | \`${f.sha256.slice(0, 12)}…\` |`
    ).join("\n");
    return [
        "## Estensioni ARVIO Local (pacchetti `.js` singoli)",
        "",
        `Build automatica dal commit [\`${manifest.commit.slice(0, 7)}\`](https://github.com/${manifest.repository}/commit/${manifest.commit}) su branch \`main\` (versione feed \`${manifest.version}\`).`,
        "",
        "### Come importarle nell'app",
        "",
        "- Serve la build **sideload** di ARVIO (`ARVIO-Local`), non la build Play Store.",
        "- Scarica **il singolo file `.js`** dalla colonna qui sotto (o dai link fissi in fondo). **Non** scaricare/importare `Source code (zip)` né gli ZIP sorgente di GitHub.",
        "- In ARVIO apri **Settings → Plugins → Add repository → Import local file**, scegli il `.js`, poi **abilitalo** in Settings → Plugins (gli import locali partono disabilitati).",
        "- Per i provider `getStreams` (gruppo `extensions`), verifica che la categoria **Plugins** sia attiva nelle integrazioni stream della scheda titolo.",
        "- `group = local-provider` contiene demo/modelli pronti all'import; se cerchi solo BingeBang, StreamingCommunity e Fprime usa i file in `extensions/` (`BingeBang.js`, `StreamingCommunity.js`, `Fprime.js`).",
        "",
        "| Estensione | File da scaricare | Gruppo | Contratto | Dimensione | SHA-256 (inizio) |",
        "|---|---|---|---|---:|---|",
        rows,
        "",
        "Hash SHA-256 completi: [`SHA256SUMS`](https://github.com/" + manifest.repository + "/releases/download/" + manifest.tag + "/SHA256SUMS) · indice macchina per aggiornamenti: [`manifest.json`](https://github.com/" + manifest.repository + "/releases/download/" + manifest.tag + "/manifest.json) · documentazione: [`docs/releases.md`](https://github.com/" + manifest.repository + "/blob/main/docs/releases.md).",
        "",
        "**Non importare** `local-provider/provider-template.js` dal repository: è un modello per il generatore Node, non un pacchetto pronto.",
        "",
        "### Link diretti fissi (sempre aggiornati a questa release)",
        "",
        ...manifest.files.map(f => `- ${f.name}: ${f.url}`),
        "",
    ].join("\n");
}

function git(repoRoot, args) {
    return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export function buildRelease({ repoRoot, outDir, repoSlug, tag, commit, version }) {
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoSlug)) throw new Error(`Slug repository non valido: ${repoSlug}`);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tag)) throw new Error(`Tag release non valido: ${tag}`);
    commit = String(commit || git(repoRoot, ["rev-parse", "HEAD"])).toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error(`Commit SHA non valido (atteso SHA-1 completo di 40 caratteri): ${commit}`);
    version = Number(version ?? git(repoRoot, ["rev-list", "--count", "HEAD"]));
    if (!Number.isInteger(version) || version < 1 || version > 2147483647) {
        throw new Error(`Versione non valida (intero 1..2147483647): ${version}`);
    }

    const entries = collectEntries(repoRoot);
    const manifest = buildManifest({ repoSlug, tag, commit, version, entries });
    const sums = renderSha256Sums(entries);
    const notes = renderReleaseNotes(manifest);

    mkdirSync(outDir, { recursive: true });
    for (const e of entries) writeFileSync(join(outDir, e.fileName), e.bytes);
    writeFileSync(join(outDir, "SHA256SUMS"), sums, "utf8");
    writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
    writeFileSync(join(outDir, "RELEASE_NOTES.md"), notes, "utf8");
    return manifest;
}

function parseArgs(argv) {
    const opts = {};
    for (let i = 0; i < argv.length; i += 2) {
        const flag = argv[i];
        if (!flag.startsWith("--") || i + 1 >= argv.length) throw new Error(`Argomento non valido: ${argv.join(" ")}`);
        opts[flag.slice(2)] = argv[i + 1];
    }
    return opts;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
    try {
        const opts = parseArgs(process.argv.slice(2));
        const scriptDir = fileURLToPath(new URL(".", import.meta.url));
        const repoRoot = resolve(opts["repo-root"] || join(scriptDir, ".."));
        const outDir = resolve(opts.out || join(repoRoot, "release-dist"));
        const repoSlug = opts.repo || process.env.GITHUB_REPOSITORY || DEFAULT_REPO;
        const tag = opts.tag || process.env.RELEASE_TAG || DEFAULT_TAG;
        const commit = opts.commit || process.env.RELEASE_COMMIT || git(repoRoot, ["rev-parse", "HEAD"]);
        const version = opts.version || process.env.RELEASE_VERSION || git(repoRoot, ["rev-list", "--count", "HEAD"]);
        const manifest = buildRelease({ repoRoot, outDir, repoSlug, tag, commit, version });
        console.log(`Release bundle pronto in ${outDir}: ${manifest.files.length} file .js, versione ${manifest.version}, commit ${manifest.commit.slice(0, 12)}`);
    } catch (err) {
        console.error(err && err.message ? err.message : String(err));
        process.exitCode = 1;
    }
}
