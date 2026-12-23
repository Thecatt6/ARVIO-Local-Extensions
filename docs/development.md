# Sviluppare un'estensione

## 1. Scegli il contratto

| Modalità | Quando usarla | Export |
|---|---|---|
| Stream provider | Aggiungere fonti ai titoli TMDB già presenti in ARVIO | `getStreams` |
| Local addon | Fornire cataloghi, ricerca, schede e fonti di un proprio catalogo | `handleResource` |

QuickJS non è Node.js. Distribuisci un file JS autonomo, CommonJS, senza import ESM, process.env, Buffer, filesystem, server HTTP o dipendenze npm a runtime. Le API web/Node sono supportate solo nella misura in cui sono implementate dal bridge ARVIO. Il contesto viene ricreato ad ogni richiesta.

### Stream provider

```js
module.exports.getStreams = async function (tmdbId, mediaType, season, episode) {
    if (String(tmdbId) !== '10378' || mediaType !== 'movie') return [];
    return [{
        name: 'Open film',
        title: 'Big Buck Bunny — MP4',
        url: 'https://storage.googleapis.com/cpe-sample-media/content/big_buck_bunny/prog/big_buck_bunny_prog.mp4'
    }];
};
```

L'ID è TMDB; `mediaType` è `movie` o `tv` nel contratto provider (non `series`). Per le serie, stagione ed episodio arrivano separati. Restituisci sempre un array, anche vuoto, di oggetti stream. Per URL diretti usa `url`, più `name` e `title`; `quality`, `provider`, `type` (`hls` o `dash`) e gli header quando supportati dal runtime. Non restituire pagine HTML come URL video.

Per i provider torrent serve una build ARVIO-Local con il contratto della PR #5, **P2P torrents** attivo e un TorrServer esterno. Puoi restituire `infoHash` senza `url`, un magnet con BTIH valido, un BTIH bare o un URL HTTPS `.torrent` sicuro; usa `fileIdx`/`fileIndex` per i pack multi-file e `sources`/`trackers` per i tracker HTTP(S)/UDP. Campi opzionali utili sono `filename`, `description`, `seeders` e `peers`. Il provider JS non deve implementare BitTorrent o debrid e non deve restituire `externalUrl`, player o link media HTTP come sorgenti torrent.

Per le playlist HLS multi-audio restituisci l'URL della **master playlist**, non una rendition audio o video isolata: ExoPlayer deve potere enumerare i track. Il campo opzionale `language` è una stringa con le lingue audio esplicitamente dichiarate, separate da virgola (per esempio `ITA, ENG` o `JPN`); non va usato per i sottotitoli e non va inventato quando la playlist non contiene tag leggibili. `language` è metadato, non una lista di track e non sostituisce i track ExoPlayer. La preferenza di lingua del provider va usata per ricerca/pagine, non aggiunta automaticamente come parametro `lang` all'URL della playlist VixCloud; un eventuale `lang` già fornito dalla fonte va preservato, senza confonderlo con la preferenza utente.

### Local addon

Dichiara il manifest JSON su una sola riga tra le prime 24 righe. Esempio: [demo-media-formats.js](../local-provider/demo-media-formats.js).

```js
// @arvio-addon {"id":"dev.example.open","name":"Open media","types":["movie","series"],"resources":["catalog","meta","stream"],"idPrefixes":["dev-open:"],"catalogs":[{"id":"movies","type":"movie","name":"Open movies","extra":["search","skip"]}]}
module.exports.handleResource = async function ({ resource, type, id, extra = {} }) {
    if (resource === 'catalog') return { metas: [] };
    if (resource === 'meta') return { meta: null };
    if (resource === 'stream') return { streams: [] };
    throw new Error('Unsupported resource');
};
```

- Tipi manifest: `movie`, `series`. Risorse: `catalog`, `meta`, `stream`.
- Catalog: `id` è ID catalogo, `extra.search` contiene la query, `extra.skip` l'offset; gli extra sono stringhe. Restituisci `{ metas: [...] }`.
- Meta: `id` è l'ID stabile di un contenuto, che deve iniziare con uno degli `idPrefixes` dichiarati. Restituisci `{ meta: {...} }` oppure `{ meta: null }`. Campi: id, type, name, poster, background, description, genres, year; immagini solo se autorizzate.
- Serie: la meta completa può includere `videos: [{id, season, episode, title}]` con stagione/episodio numerici. Mantieni gli ID degli episodi coerenti con le richieste stream.
- Stream: restituisci `{ streams: [...] }`, usando lo stesso ID ricevuto dalla relativa scheda o episodio. Nessun risultato: `{ streams: [] }`.
- Non mescolare le due modalità nello stesso JS. Usa ID distinti e stabili per estensioni diverse.

## 2. Impostazioni

Inserire una dichiarazione su una sola riga tra le prime 20 righe:

```js
// @arvio-settings [{"key":"language","label":"Lingua","type":"choice","options":["it","en"],"default":"it"},{"key":"enabled","label":"Abilitato","type":"boolean","default":true}]
```

Leggere `SCRAPER_SETTINGS.language` e `SCRAPER_SETTINGS.enabled` durante ogni richiesta. Tipi: text, password, boolean, integer, choice, json (stringa JSON da validare e parsare). Campi opzionali: description, required, default. Le password sono mascherate ma non costituiscono un vault cifrato: mai inserirle come default, nei log o in Git.

## 3. Rete

Per API HTTP(S) pubbliche e autorizzate, usare il bridge fetch:

```js
const response = await fetch('https://api.example.org/catalog.json', {
    redirect: 'error',
    arvioPublicOnly: true
});
if (!response.ok) return [];
const data = await response.json();
```

L'esempio usa un dominio segnaposto. Verificare sempre origine, schema, forma della risposta e URL ottenuti; allowlist esplicite, timeout, gestione errori. Non eseguire script ricevuti dalla rete. Il bridge supporta `ok`, `status`, `text()`, `json()`, `headers.get()`; la compatibilità Cheerio è parziale. Le build aggiornate espongono i flag `ARVIO_FETCH_REDIRECT_ERROR` e `ARVIO_FETCH_PUBLIC_ONLY`. `TMDB_API_KEY` è disponibile se compilata nell'app; mai stamparla o inviarla a terzi. Non confondere il fetch dei documenti con il player: è ARVIO a riprodurre gli URL media, non QuickJS. Non aggirare DRM, autenticazione, restrizioni di accesso o diritti delle fonti.

## 4. Pacchetti e test

- JS singolo: importazione diretta tramite il document picker Android.
- ZIP: manifest.json alla radice e JS, come da [riferimento](runtime-reference.md). Max 5 MiB compressi e decompressi, 64 entry, 32 provider.
- I provider sono disabilitati all'import; ogni dispositivo importa i file separatamente.
- Gli aggiornamenti firmati sono opzionali; [strumenti e istruzioni](../local-provider/README.md#publish-signed-updates).

Checklist per una PR:

- [ ] JS autonomo, ID univoco, manifest e impostazioni validi.
- [ ] Test offline Node con `vm` e mock del bridge; caso positivo, assenza risultati, input invalido, errori di rete.
- [ ] Test Android sideload: import, attivazione, configurazione, ricerca/stream di un titolo autorizzato, riproduzione, disattivazione.
- [ ] Nessun segreto, URL non autorizzato o log contenente dati personali.
- [ ] README: requisiti, fonti e relativo permesso, limiti conosciuti, istruzioni di test.

I test Node non sostituiscono QuickJS o Media3 sul dispositivo. Durante il debug Android usare `adb logcat` con i tag runtime e player; non condividere token, cookie o URL privati.
