// @arvio-addon {"id":"dev.arvio.openfilm","name":"Open Film — local addon","types":["movie"],"resources":["catalog","meta","stream"],"idPrefixes":["arvio-openfilm:"],"catalogs":[{"id":"open-films","type":"movie","name":"Open films","extra":["search","skip"]}]}
// Big Buck Bunny © 2008 Blender Foundation, www.bigbuckbunny.org, CC BY 2.5.
const film = {
    id: 'arvio-openfilm:bbb', type: 'movie', name: 'Big Buck Bunny', year: '2008',
    description: 'An openly licensed animated short by the Blender Foundation (CC BY 2.5).',
    genres: ['Animation']
};
module.exports.handleResource = async function ({ resource, type, id, extra = {} }) {
    if (type !== 'movie') return resource === 'catalog' ? { metas: [] } : resource === 'meta' ? { meta: null } : { streams: [] };
    if (resource === 'catalog') {
        const search = String(extra.search || '').toLowerCase();
        return { metas: id === 'open-films' && Number(extra.skip || 0) === 0 && film.name.toLowerCase().includes(search) ? [film] : [] };
    }
    if (resource === 'meta') return { meta: id === film.id ? film : null };
    if (resource === 'stream') return { streams: id === film.id ? [{ name: 'Open Film', title: 'Big Buck Bunny • CC BY 2.5', url: 'https://download.blender.org/peach/bigbuckbunny_movies/BigBuckBunny_320x180.mp4' }] : [] };
    throw Error('Unsupported resource');
};
