import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
    DEFAULT_TAG,
    IMPORTABLE_EXTENSIONS,
    MAX_PACKAGE_BYTES,
    collectEntries,
    collectRepoJsPaths,
    findUncoveredJsPaths,
    inspectScript,
    sha256Hex,
    contentHashFor,
    buildRelease,
} from "./build-release.mjs";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCRIPT_PATH = join(REPO_ROOT, "scripts", "build-release.mjs");
const TEST_COMMIT = "0123456789abcdef0123456789abcdef01234567";
const TEST_VERSION = 123;

const PUBLISHED_NAMES = ["AnimeSaturn.js", "AnimeUnity.js", "Fprime.js", "IlCorsaroViola.js", "NotTorrent.js", "StreamingCommunity.js"];
const REMOVED_DEMO_NAMES = [
    "demo-big-buck-bunny.js",
    "demo-local-addon.js",
    "demo-media-formats.js",
    "provider-configurable.js",
    "provider-template.js",
];

const CREATED_DIRS = [];
process.on("exit", () => {
    for (const d of CREATED_DIRS) {
        try { rmSync(d, { recursive: true, force: true }); } catch { /* ignore cleanup errors */ }
    }
});

function makeTempDir() {
    const dir = mkdtempSync(join(tmpdir(), "arvio-release-test-"));
    CREATED_DIRS.push(dir);
    return dir;
}

function runFixtureBuild() {
    const outDir = makeTempDir();
    const manifest = buildRelease({
        repoRoot: REPO_ROOT,
        outDir,
        repoSlug: "Thecatt6/ARVIO-Local-Extensions",
        tag: DEFAULT_TAG,
        commit: TEST_COMMIT,
        version: TEST_VERSION,
    });
    return { outDir, manifest };
}

test("la release include SOLO i provider classificati in extensions/", () => {
    assert.deepEqual(IMPORTABLE_EXTENSIONS.map(e => e.path), [
        "extensions/streamingcommunity/StreamingCommunity.js",
        "extensions/fprime/Fprime.js",
        "extensions/animesaturn/AnimeSaturn.js",
        "extensions/animeunity/AnimeUnity.js",
        "extensions/ilcorsaroviola/IlCorsaroViola.js",
        "extensions/notorrent/NotTorrent.js",
    ]);
    for (const e of IMPORTABLE_EXTENSIONS) {
        assert.ok(e.path.startsWith("extensions/"));
        assert.equal(e.group, "extensions");
        assert.equal(typeof e.description, "string");
        assert.ok(e.description.length > 10);
    }
    assert.equal(new Set(IMPORTABLE_EXTENSIONS.map(e => e.id)).size, IMPORTABLE_EXTENSIONS.length);
});

test("local-provider (demo, Big Buck Bunny, provider-configurable, template) non è scansionato per la release", () => {
    // Those files still exist in the repository for docs/development, just not in releases:
    for (const rel of [
        "local-provider/demo-big-buck-bunny.js",
        "local-provider/provider-configurable.js",
        "local-provider/provider-template.js",
    ]) {
        assert.ok(readFileSync(join(REPO_ROOT, rel), "utf8").length > 0);
    }
    assert.deepEqual(collectRepoJsPaths(REPO_ROOT), [
        "extensions/animesaturn/AnimeSaturn.js",
        "extensions/animeunity/AnimeUnity.js",
        "extensions/fprime/Fprime.js",
        "extensions/ilcorsaroviola/IlCorsaroViola.js",
        "extensions/notorrent/NotTorrent.js",
        "extensions/streamingcommunity/StreamingCommunity.js",
    ]);
});

test("ogni .js dentro extensions/ è elencato nella release; uno non elencato blocca la build", () => {
    const found = collectRepoJsPaths(REPO_ROOT);
    assert.deepEqual(findUncoveredJsPaths(found), []);
    assert.deepEqual(findUncoveredJsPaths([...found, "extensions/nuovo/Nuovo.js"]), ["extensions/nuovo/Nuovo.js"]);

    const tmp = makeTempDir();
    for (const [rel, code] of [
        ["extensions/a/A.js", "module.exports.getStreams = async () => [];"],
        ["extensions/unlisted/U.js", "module.exports.getStreams = async () => [];"],
    ]) {
        const abs = join(tmp, rel);
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, code, "utf8");
    }
    assert.throws(
        () => collectEntries(tmp, [{ id: "a", name: "A", path: "extensions/a/A.js", group: "extensions", description: "x" }]),
        /non classificati/
    );
});

test("collectEntries rifiuta demo di local-provider o local addon handleResource anche se inseriti a forza", () => {
    const injectedDemo = [...IMPORTABLE_EXTENSIONS, {
        id: "demo-bbb", name: "Demo", path: "local-provider/demo-big-buck-bunny.js", group: "extensions", description: "demo",
    }];
    assert.throws(() => collectEntries(REPO_ROOT, injectedDemo), /local-provider|solo i provider di extensions/);

    const tmp = makeTempDir();
    for (const spec of IMPORTABLE_EXTENSIONS) {
        const dst = join(tmp, spec.path);
        mkdirSync(dirname(dst), { recursive: true });
        writeFileSync(dst, readFileSync(join(REPO_ROOT, spec.path)), "utf8");
    }
    const badDir = join(tmp, "extensions/addon-like");
    mkdirSync(badDir, { recursive: true });
    writeFileSync(join(badDir, "AddonLike.js"), "// @arvio-addon {\"id\":\"x.y\",\"name\":\"X\"}\nmodule.exports.handleResource = async () => ({ metas: [] });\n", "utf8");
    const specs = [...IMPORTABLE_EXTENSIONS.map(s => ({ ...s })), {
        id: "bad-addon", name: "Bad", path: "extensions/addon-like/AddonLike.js", group: "extensions", description: "handleResource non consentito",
    }];
    assert.throws(() => collectEntries(tmp, specs), /solo provider stream getStreams|@arvio-addon/);
});

test("outDir contiene solo i .js classificati, manifest.json, SHA256SUMS e RELEASE_NOTES.md (zero demo)", () => {
    const { outDir, manifest } = runFixtureBuild();
    assert.deepEqual(manifest.files.map(f => f.fileName), PUBLISHED_NAMES);
    assert.deepEqual(readdirSync(outDir).sort(), [...PUBLISHED_NAMES, "manifest.json", "RELEASE_NOTES.md", "SHA256SUMS"].sort());
    const produced = readdirSync(outDir);
    assert.ok(!produced.includes("BingeBang.js"), "BingeBang.js non deve essere più nel bundle");
    assert.ok(!manifest.files.some(f => f.fileName === "BingeBang.js"), "BingeBang.js non deve essere più nel manifest");
    for (const bad of REMOVED_DEMO_NAMES) {
        assert.ok(!produced.includes(bad), `${bad} non deve esistere nella cartella di release`);
        assert.ok(!manifest.files.some(f => f.fileName === bad), `${bad} non deve essere in manifest.json`);
    }
});

test("i file .js pubblicati sono byte-identici ai sorgenti in extensions/ (nessun header aggiunto)", () => {
    const { outDir, manifest } = runFixtureBuild();
    for (const spec of IMPORTABLE_EXTENSIONS) {
        const entry = manifest.files.find(f => f.path === spec.path);
        const sourceBytes = readFileSync(join(REPO_ROOT, spec.path));
        const stagedBytes = readFileSync(join(outDir, entry.fileName));
        assert.equal(stagedBytes.compare(sourceBytes), 0);
        assert.equal(entry.size, sourceBytes.length);
        assert.ok(entry.size > 0 && entry.size <= MAX_PACKAGE_BYTES);
        assert.equal(entry.sha256, sha256Hex(sourceBytes));
        assert.match(entry.sha256, /^[0-9a-f]{64}$/);
    }
});

test("manifest.json mantiene schemaVersion 1 e tutti i campi attesi dall'autoupdate (group, contract, addonId, ...)", () => {
    const { outDir, manifest } = runFixtureBuild();
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.version, TEST_VERSION);
    assert.equal(manifest.tag, "extensions-latest");
    assert.equal(manifest.commit, TEST_COMMIT);
    assert.equal(manifest.manifestUrl, "https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/manifest.json");
    assert.equal(manifest.contentHash, contentHashFor(manifest.files));

    for (const f of manifest.files) {
        assert.equal(f.group, "extensions");
        assert.equal(f.contract, "getStreams");
        assert.equal(f.addonId, null);
        assert.equal(f.version, TEST_VERSION);
        assert.ok(f.path.startsWith("extensions/") && f.path.endsWith("/" + f.fileName));
        assert.equal(f.url, `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/${f.fileName}`);
        assert.equal(f.sourceUrl, `https://raw.githubusercontent.com/Thecatt6/ARVIO-Local-Extensions/${TEST_COMMIT}/${f.path}`);
        const bytes = readFileSync(join(outDir, f.fileName));
        assert.equal(bytes.length, f.size);
        assert.equal(sha256Hex(bytes), f.sha256);
        assert.equal(typeof f.description, "string");
    }
    // Fprime labels documented in its manifest description too:
    assert.match(manifest.files.find(f => f.id === "fprime").description, /Aurora.*Astra/);
    assert.ok(!manifest.files.some(f => f.id === "bingebang"), "BingeBang non deve essere più nel manifest");
});

test("SHA256SUMS elenca solo i .js della release", () => {
    const { outDir, manifest } = runFixtureBuild();
    const lines = readFileSync(join(outDir, "SHA256SUMS"), "utf8").split("\n").filter(Boolean);
    assert.equal(lines.length, PUBLISHED_NAMES.length);
    lines.forEach((line, i) => {
        const m = /^([0-9a-f]{64})  ([A-Za-z0-9._-]+\.js)$/.exec(line);
        assert.ok(m, `riga non valida: ${line}`);
        assert.equal(m[1], manifest.files[i].sha256);
        assert.equal(m[2], manifest.files[i].fileName);
    });
});

test("build deterministica (stessi input → stessi byte per manifest.json e SHA256SUMS)", () => {
    const a = runFixtureBuild();
    const b = runFixtureBuild();
    assert.equal(readFileSync(join(a.outDir, "manifest.json"), "utf8"), readFileSync(join(b.outDir, "manifest.json"), "utf8"));
    assert.equal(readFileSync(join(a.outDir, "SHA256SUMS"), "utf8"), readFileSync(join(b.outDir, "SHA256SUMS"), "utf8"));
});

test("CLI funziona con --out dedicato e rifiuta version, commit o tag non validi", () => {
    const outDir = makeTempDir();
    execFileSync(process.execPath, [
        SCRIPT_PATH, "--out", outDir,
        "--repo", "Thecatt6/ARVIO-Local-Extensions",
        "--tag", "extensions-latest",
        "--commit", TEST_COMMIT,
        "--version", String(TEST_VERSION),
    ], { cwd: REPO_ROOT });
    const saved = JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8"));
    assert.deepEqual(saved.files.map(f => f.fileName), PUBLISHED_NAMES);

    for (const bad of ["0", "-5", "1.5", "abc"]) {
        assert.throws(() => buildRelease({
            repoRoot: REPO_ROOT, outDir, repoSlug: "Thecatt6/ARVIO-Local-Extensions",
            tag: DEFAULT_TAG, commit: TEST_COMMIT, version: bad,
        }), /Versione non valida/);
    }
    assert.throws(() => buildRelease({
        repoRoot: REPO_ROOT, outDir, repoSlug: "Thecatt6/ARVIO-Local-Extensions",
        tag: DEFAULT_TAG, commit: "corto", version: 1,
    }), /Commit SHA non valido/);
});

test("inspectScript rifiuta script non QuickJS o contratti non validi", () => {
    assert.throws(() => inspectScript("both.js", "module.exports.getStreams = function(){}; module.exports.handleResource = function(){};"), /esattamente uno/);
    assert.throws(() => inspectScript("none.js", "const a = 1;"), /esattamente uno/);
    assert.throws(() => inspectScript("bad-settings.js", "// @arvio-settings {\"a\":1}\nmodule.exports.getStreams = function(){};"), /@arvio-settings non è un array/);
    assert.throws(() => inspectScript("stamp.js", "// @arvio-update {\"id\":\"x\"}\nmodule.exports.getStreams = function(){};"), /@arvio-update/);
    assert.throws(() => inspectScript("throws.js", "throw new Error('load crash');"), /load crash/);
});

test("note di release mostrano i provider classificati e rimandano alla guida di prova senza suggerire Source code (zip)", () => {
    const { outDir } = runFixtureBuild();
    const notes = readFileSync(join(outDir, "RELEASE_NOTES.md"), "utf8");
    for (const name of PUBLISHED_NAMES) assert.ok(notes.includes(name));
    for (const bad of REMOVED_DEMO_NAMES) assert.ok(!notes.includes(bad), `le note non devono linkare ${bad}`);
    assert.match(notes, /sideload/);
    assert.match(notes, /Import local file/);
    assert.match(notes, /testing-guide\.md/);
    assert.ok(!notes.includes("BingeBang"), "le note non devono più menzionare BingeBang");
    assert.match(notes, /Non.*Source code \(zip\)/);
});
