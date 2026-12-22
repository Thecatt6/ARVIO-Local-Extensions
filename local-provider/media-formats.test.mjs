import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const source = await readFile(new URL('./demo-media-formats.js', import.meta.url), 'utf8');
const manifest = JSON.parse(source.split('\n')[0].replace('// @arvio-addon ', ''));
const context = { module: { exports: {} } };
vm.runInNewContext(source, context);
const handle = async request => JSON.parse(JSON.stringify(await context.module.exports.handleResource(request)));
test('three direct formats share the catalog and metadata identifier', async () => {
    const { metas } = await handle({ resource: 'catalog', type: 'movie', id: manifest.catalogs[0].id, extra: { search: 'bunny' } });
    assert.equal(metas.length, 1);
    assert.ok(metas[0].id.startsWith(manifest.idPrefixes[0]));
    const { meta } = await handle({ resource: 'meta', type: 'movie', id: metas[0].id });
    assert.equal(meta.id, metas[0].id);
    const { streams } = await handle({ resource: 'stream', type: 'movie', id: meta.id });
    assert.equal(new Set(streams.map(s => s.url)).size, 3);
    assert.deepEqual(streams.map(s => new URL(s.url).pathname.split('.').pop()), ['mp4', 'm3u8', 'mpd']);
    for (const stream of streams) assert.equal(new URL(stream.url).origin, 'https://storage.googleapis.com');
});
test('unknown content, types, search and pagination are empty', async () => {
    assert.deepEqual(await handle({ resource: 'catalog', type: 'movie', id: 'playback-tests', extra: { skip: '1' } }), { metas: [] });
    assert.deepEqual(await handle({ resource: 'catalog', type: 'movie', id: 'playback-tests', extra: { search: 'no match' } }), { metas: [] });
    assert.deepEqual(await handle({ resource: 'meta', type: 'series', id: 'arvio-media-test:bbb' }), { meta: null });
    assert.deepEqual(await handle({ resource: 'stream', type: 'movie', id: 'unknown' }), { streams: [] });
});
