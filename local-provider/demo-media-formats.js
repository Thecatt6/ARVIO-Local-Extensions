// @arvio-addon {"id":"dev.arvio.mediaformats","name":"Open film playback tests","types":["movie"],"resources":["catalog","meta","stream"],"idPrefixes":["arvio-media-test:"],"catalogs":[{"id":"playback-tests","type":"movie","name":"Playback tests","extra":["search","skip"]}]}
// Big Buck Bunny © 2008 Blender Foundation, www.bigbuckbunny.org, CC BY 2.5.
// Sample URLs: https://storage.googleapis.com/cpe-sample-media/content.json
const base = 'https://storage.googleapis.com/cpe-sample-media/content/big_buck_bunny/';
const film = {
    id: 'arvio-media-test:bbb', type: 'movie', name: 'Big Buck Bunny', year: '2008',
    description: 'Open film — MP4, HLS and DASH playback diagnostics. CC BY 2.5.',
    genres: ['Animation'], poster: base + 'images/screenshot1.png'
};
const streams = [
    { name: 'Open film MP4', title: 'Big Buck Bunny — MP4', url: base + 'prog/big_buck_bunny_prog.mp4' },
    { name: 'Open film HLS', title: 'Big Buck Bunny — HLS', url: base + 'big_buck_bunny_m4s_master.m3u8' },
    { name: 'Open film DASH', title: 'Big Buck Bunny — DASH', url: base + 'big_buck_bunny_m4s_master.mpd' }
];
module.exports.handleResource = async function ({ resource, type, id, extra = {} }) {
    if (resource === 'catalog') {
        const query = String(extra.search || '').trim().toLowerCase();
        return { metas: type === 'movie' && id === 'playback-tests' &&
            Number(extra.skip || 0) === 0 && film.name.toLowerCase().includes(query) ? [film] : [] };
    }
    if (resource === 'meta') return { meta: type === 'movie' && id === film.id ? film : null };
    if (resource === 'stream') return { streams: type === 'movie' && id === film.id ? streams : [] };
    throw Error('Unsupported resource');
};
