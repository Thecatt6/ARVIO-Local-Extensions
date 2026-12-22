import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
    DEFAULT_TAG,
    IMPORTABLE_EXTENSIONS,
    EXCLUDED_JS,
    MAX_PACKAGE_BYTES,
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

function makeTempDir(t) {
    const dir = mkdtempSync(join(tmpdir(), "arvio-release-test-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function runFixtureBuild(t) {
    const outDir = makeTempDir(t);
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

test("l'elenco esplicito include le tre estensioni streaming e ha ID univoci", () => {
    const byPath = new Map(IMPORTABLE_EXTENSIONS.map(e => [e.path, e]));
    for (const p of [
        "extensions/bingebang/BingeBang.js",
        "extensions/streamingcommunity/StreamingCommunity.js",
        "extensions/fprime/Fprime.js",
    ]) {
        assert.ok(byPath.has(p), `manca ${p}`);
        assert.equal(byPath.get(p).group, "extensions");
    }
    assert.equal(new Set(IMPORTABLE_EXTENSIONS.map(e => e.id)).size, IMPORTABLE_EXTENSIONS.length);
    assert.equal(new Set(IMPORTABLE_EXTENSIONS.map(e => e.path)).size, IMPORTABLE_EXTENSIONS.length);
});

test("ogni file .js nelle cartelle estensioni/local-provider è pubblicato oppure escluso con motivazione", () => {
    const found = collectRepoJsPaths(REPO_ROOT);
    assert.deepEqual(findUncoveredJsPaths(found), []);
    const published = new Set(IMPORTABLE_EXTENSIONS.map(e => e.path));
    const excluded = new Set(EXCLUDED_JS.map(e => e.path));
    assert.deepEqual([...found].sort(), [...published, ...excluded].sort());
    assert.deepEqual(EXCLUDED_JS.map(e => e.path), ["local-provider/provider-template.js"]);
    assert.match(readFileSync(join(REPO_ROOT, "local-provider/provider-template.js"), "utf8"), /\/\*__CONFIG__\*\/ null/);
});

test("un nuovo file .js non classificato blocca la build della release", () => {
    assert.deepEqual(
        findUncoveredJsPaths(["extensions/bingebang/BingeBang.js", "extensions/nuovo/Nuovo.js", "local-provider/provider-template.js"]),
        ["extensions/nuovo/Nuovo.js"]
    );
});

test("la build produce i 7 file .js importabili, manifest.json e SHA256SUMS", t => {
    const { outDir, manifest } = runFixtureBuild(t);
    const expectedJs = [
        "BingeBang.js",
        "Fprime.js",
        "StreamingCommunity.js",
        "demo-big-buck-bunny.js",
        "demo-local-addon.js",
        "demo-media-formats.js",
        "provider-configurable.js",
    ];
    assert.deepEqual(manifest.files.map(f => f.fileName), expectedJs);
    assert.deepEqual(readdirSync(outDir).sort(), [...expectedJs, "manifest.json", "RELEASE_NOTES.md", "SHA256SUMS"].sort());
});

test("i file .js nella release sono byte-identici ai sorgenti del repository", t => {
    const { outDir, manifest } = runFixtureBuild(t);
    for (const spec of IMPORTABLE_EXTENSIONS) {
        const entry = manifest.files.find(f => f.path === spec.path);
        assert.ok(entry, `manca manifest per ${spec.path}`);
        const sourceBytes = readFileSync(join(REPO_ROOT, spec.path));
        const stagedBytes = readFileSync(join(outDir, entry.fileName));
        assert.equal(stagedBytes.compare(sourceBytes), 0, `${entry.fileName} modificato rispetto al repo`);
        assert.equal(entry.size, sourceBytes.length);
        assert.ok(entry.size > 0 && entry.size <= MAX_PACKAGE_BYTES);
        assert.equal(entry.sha256, sha256Hex(sourceBytes));
        assert.match(entry.sha256, /^[0-9a-f]{64}$/);
    }
});

test("manifest.json ha metadati completi, URL fissi di release e sourceUrl immutabili", t => {
    const { outDir, manifest } = runFixtureBuild(t);
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.version, TEST_VERSION);
    assert.equal(manifest.tag, "extensions-latest");
    assert.equal(manifest.commit, TEST_COMMIT);
    assert.equal(manifest.repository, "Thecatt6/ARVIO-Local-Extensions");
    assert.equal(manifest.manifestUrl, "https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/manifest.json");
    assert.equal(manifest.contentHash, contentHashFor(manifest.files.map(f => ({ sha256: f.sha256, fileName: f.fileName }))));
    assert.match(manifest.contentHash, /^[0-9a-f]{64}$/);

    const seenIds = new Set();
    for (const f of manifest.files) {
        assert.ok(!seenIds.has(f.id), `id duplicato ${f.id}`);
        seenIds.add(f.id);
        assert.equal(f.version, TEST_VERSION);
        assert.ok(f.group === "extensions" || f.group === "local-provider");
        assert.ok(f.path.endsWith("/" + f.fileName));
        assert.equal(f.url, `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/${f.fileName}`);
        assert.equal(f.sourceUrl, `https://raw.githubusercontent.com/Thecatt6/ARVIO-Local-Extensions/${TEST_COMMIT}/${f.path}`);
        const bytes = readFileSync(join(outDir, f.fileName));
        assert.equal(bytes.length, f.size);
        assert.equal(sha256Hex(bytes), f.sha256);
    }
});

test("contratto, addonId e raggruppamenti distinguono provider getStreams e addon handleResource", t => {
    const { manifest } = runFixtureBuild(t);
    const byFile = Object.fromEntries(manifest.files.map(f => [f.fileName, f]));
    for (const name of ["BingeBang.js", "StreamingCommunity.js", "Fprime.js", "demo-big-buck-bunny.js", "provider-configurable.js"]) {
        assert.equal(byFile[name].contract, "getStreams", name);
        assert.equal(byFile[name].addonId, null, name);
    }
    assert.equal(byFile["demo-local-addon.js"].contract, "handleResource");
    assert.equal(byFile["demo-local-addon.js"].addonId, "dev.arvio.openfilm");
    assert.equal(byFile["demo-media-formats.js"].contract, "handleResource");
    assert.equal(byFile["demo-media-formats.js"].addonId, "dev.arvio.mediaformats");
    for (const f of manifest.files) {
        if (!f.path.startsWith("extensions/")) assert.equal(f.group, "local-provider");
        else assert.equal(f.group, "extensions");
    }
    const names = manifest.files.map(f => f.fileName);
    assert.ok(!names.includes("provider-template.js"));
    assert.ok(!names.some(n => n.endsWith(".mjs") || n.includes(".test.")));
});

test("SHA256SUMS usa il formato standard sha256sum e copre tutti i .js", t => {
    const { outDir, manifest } = runFixtureBuild(t);
    const text = readFileSync(join(outDir, "SHA256SUMS"), "utf8");
    assert.ok(text.endsWith("\n"));
    const lines = text.slice(0, -1).split("\n");
    assert.equal(lines.length, manifest.files.length);
    lines.forEach((line, i) => {
        const m = /^([0-9a-f]{64})  ([A-Za-z0-9._-]+\.js)$/.exec(line);
        assert.ok(m, `riga non valida: ${line}`);
        assert.equal(m[1], manifest.files[i].sha256);
        assert.equal(m[2], manifest.files[i].fileName);
    });
});

test("la build è deterministica (stessi input → stesso manifest byte per byte)", t => {
    const a = runFixtureBuild(t);
    const b = runFixtureBuild(t);
    assert.equal(
        readFileSync(join(a.outDir, "manifest.json"), "utf8"),
        readFileSync(join(b.outDir, "manifest.json"), "utf8")
    );
    assert.equal(
        readFileSync(join(a.outDir, "SHA256SUMS"), "utf8"),
        readFileSync(join(b.outDir, "SHA256SUMS"), "utf8")
    );
});

test("CLI scrive la directory indicata e rifiuta parametri non validi", t => {
    const outDir = makeTempDir(t);
    execFileSync(process.execPath, [
        SCRIPT_PATH, "--out", outDir,
        "--repo", "Thecatt6/ARVIO-Local-Extensions",
        "--tag", "extensions-latest",
        "--commit", TEST_COMMIT,
        "--version", String(TEST_VERSION),
    ], { cwd: REPO_ROOT });
    const saved = JSON.parse(readFileSync(join(outDir, "manifest.json"), "utf8"));
    assert.equal(saved.version, TEST_VERSION);
    assert.equal(saved.files.length, 7);

    for (const bad of ["0", "-5", "1.5", "abc"]) {
        assert.throws(() => buildRelease({
            repoRoot: REPO_ROOT, outDir, repoSlug: "Thecatt6/ARVIO-Local-Extensions",
            tag: DEFAULT_TAG, commit: TEST_COMMIT, version: bad,
        }), /Versione non valida/);
    }
    assert.throws(() => buildRelease({
        repoRoot: REPO_ROOT, outDir, repoSlug: "Thecatt6/ARVIO-Local-Extensions",
        tag: DEFAULT_TAG, commit: "non-un-commit", version: 1,
    }), /Commit SHA non valido/);
    assert.throws(() => buildRelease({
        repoRoot: REPO_ROOT, outDir, repoSlug: "owner/repo", tag: "tag con spazi", commit: TEST_COMMIT, version: 1,
    }), /Tag release non valido/);
});

test("inspectScript rifiuta contratti ambigui, header multipli o script non eseguibili all'avvio", () => {
    assert.throws(() => inspectScript("both.js", "module.exports.getStreams = function(){}; module.exports.handleResource = function(){};"), /esattamente uno/);
    assert.throws(() => inspectScript("none.js", "const a = 1;"), /esattamente uno/);
    assert.throws(() => inspectScript("bad-settings.js", "// @arvio-settings {\"a\":1}\nmodule.exports.getStreams = function(){};"), /@arvio-settings non è un array/);
    assert.throws(() => inspectScript("stamp.js", "// @arvio-update {\"id\":\"x\",\"version\":1}\nmodule.exports.getStreams = function(){};"), /@arvio-update/);
    assert.throws(() => inspectScript("syntax.js", "module.exports.getStreams = function( {"), /SyntaxError/);
    assert.throws(() => inspectScript("throws.js", "throw new Error('boom at load');"), /boom at load/);
});

test("le note di release spiegano import singolo .js su sideload e non suggeriscono lo ZIP sorgente", t => {
    const { outDir } = runFixtureBuild(t);
    const notes = readFileSync(join(outDir, "RELEASE_NOTES.md"), "utf8");
    assert.match(notes, /sideload/);
    assert.match(notes, /Import local file/);
    assert.match(notes, /abilita/i);
    for (const f of IMPORTABLE_EXTENSIONS) {
        const fileName = f.path.split("/").pop();
        assert.ok(notes.includes(fileName), `note senza ${fileName}`);
    }
    assert.match(notes, /Non.*Source code \(zip\)/);
});

test("gli script reali importati hanno impostazioni JSON valide nelle prime 20 righe", () => {
    for (const spec of IMPORTABLE_EXTENSIONS) {
        const code = readFileSync(join(REPO_ROOT, spec.path), "utf8");
        const settingsLines = code.split("\n").slice(0, 20).filter(l => l.startsWith("// @arvio-settings "));
        for (const line of settingsLines) assert.ok(Array.isArray(JSON.parse(line.slice("// @arvio-settings ".length))));
    }
});
