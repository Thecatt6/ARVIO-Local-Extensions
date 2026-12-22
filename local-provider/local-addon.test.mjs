import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const code = await readFile(new URL('./demo-local-addon.js', import.meta.url), 'utf8');
const manifest = JSON.parse(code.split('\n')[0].replace('// @arvio-addon ', ''));
const context = { module: { exports: {} } };
vm.runInNewContext(code, context);
const handle = async request => JSON.parse(JSON.stringify(await context.module.exports.handleResource(request)));
test('catalog, native metadata and stream agree on the same identifier', async () => {
    const { metas } = await handle({ resource: 'catalog', type: 'movie', id: manifest.catalogs[0].id });
    assert.equal(metas.length, 1);
    assert.ok(metas[0].id.startsWith(manifest.idPrefixes[0]));
    const { meta } = await handle({ resource: 'meta', type: 'movie', id: metas[0].id });
    assert.equal(meta.name, metas[0].name);
    const { streams } = await handle({ resource: 'stream', type: 'movie', id: meta.id });
    assert.equal(streams.length, 1);
    assert.match(streams[0].url, /^https:\/\/download\.blender\.org\//);
});
test('pagination, search and unknown content return empty responses', async () => {
    for (const extra of [{ skip: '1' }, { search: 'unrelated' }]) {
        assert.deepEqual(await handle({ resource: 'catalog', type: 'movie', id: 'open-films', extra }), { metas: [] });
    }
    assert.deepEqual(await handle({ resource: 'catalog', type: 'movie', id: 'open-films', extra: { search: 'BuCk' } }).then(x => x.metas.length), 1);
    assert.deepEqual(await handle({ resource: 'stream', type: 'movie', id: 'unknown' }), { streams: [] });
});
