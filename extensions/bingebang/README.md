# BingeBang per ARVIO-Local (`getStreams`)

Provider JavaScript **autonomo in un singolo file** ([`BingeBang.js`](BingeBang.js)) per aggiungere sorgenti video **direttamente nella schermata di dettaglio** di ARVIO-Local (titoli TMDB già presenti nell'app).

Usa il contratto `module.exports.getStreams = async (tmdbId, mediaType, season, episode) => [...]`:
- **non** è un `local addon` (`// @arvio-addon`) e **non** fornisce cataloghi, poster o schede proprie;
- `mediaType` accetta `movie` e `tv` (`series`/`show` normalizzati su `tv`); per le serie riceve `season` ed `episode` separati;
- restituisce sempre un array (anche vuoto `[]`) di oggetti `{ url, title, name, quality, headers }` con **`name` e `title` identici all'etichetta esatta** del server, mai pagine HTML `watch`/`play`/`embed`/`bingeapi`.

## Installazione nell'app (build sideload)

Serve **ARVIO build sideload** (ramo/build `ARVIO-Local` sideload): **la build Google Play non ha l'importazione locale di file `.js`**.

1. Scarica **solo il file [`BingeBang.js`](BingeBang.js)** (pulsante *Raw* / *Download raw file* su GitHub) sul dispositivo o dove puoi inviarlo alla TV. Consigliato non rinominarlo: nell'app il provider appare con il nome del file senza estensione (`BingeBang`), quindi `provider` e i raggruppamenti nelle sorgenti useranno quel nome.
2. In ARVIO apri **Settings → Plugins → Add repository → Import local file** e seleziona `BingeBang.js`.
   - Per un file `.js` singolo ARVIO crea internamente un provider con `supportedTypes = ["movie","tv"]`.
   - Non importare lo ZIP intero della repository GitHub né le cartelle `fixtures/` o i file `.test.mjs` (servono solo ai test sul PC). Per i pacchetti ZIP restano comunque i limiti di ARVIO: max **5 MiB** (compressi e decompressi), **64** entry e **32** provider per manifest.
3. **Abilita il provider dopo l'import**: gli `.js` importati localmente vengono installati con `enabled = false`. Attiva lo scraper `BingeBang` (o *attiva tutti gli scraper del repository*) in **Settings → Plugins**, verificando anche che il toggle globale dei Plugin sia acceso.
4. Per vederlo nella lista sorgenti della **schermata dettagli** verifica che **Plugins** sia abilitato nelle integrazioni delle sorgenti (Stream integrations → PLUGINS, dove è elencato anche `plugin_repo:<id>`). Quando apri un film o un episodio serie, ARVIO chiama automaticamente `getStreams(tmdbId, "movie"|"tv", season, episode)` e unisce i risultati alle altre fonti man mano che arrivano.
5. Pulsante **Test** in **Settings → Plugins**: esegue `getStreams("603", "movie", null, null)` (The Matrix, film TMDB 603). Funziona con questo provider senza configurazioni aggiuntive, perché chiama `getStreams("603", "movie", null, null)`. Per le fonti nella **schermata dettagli** invece servono scraper abilitato, toggle Plugin generale acceso e integrazione Plugins attiva.

### Aggiornamenti manuali del file `.js`

Questo provider non dichiara `// @arvio-update` (nessun aggiornamento automatico remoto). Il file pubblicato in release contiene solo i 10 server richiesti (non altri server del sito).

L'ID di installazione locale di ARVIO è `local-<sha256 del file>`: reimportare un file con gli stessi byte viene rifiutato (*Plugin already imported*), mentre un file modificato viene visto come pacchetto diverso. Per aggiornare manualmente conviene quindi **rimuovere prima il vecchio provider locale** dall'app e poi importare il nuovo `BingeBang.js` (ricordando di riabilitarlo, poiché riparte disabilitato). Ogni dispositivo va importato separatamente.

## Come funziona

Dominio predefinito rilevato tramite il gateway `https://bingebang.club` con fallback `https://bingebang.sx` (il dominio `.sx` risulta ufficiale corrente al momento della verifica di dicembre 2026; i domini possono ruotare). Se imposti `baseUrl` nelle impostazioni del provider, quell'origine ha priorità assoluta.

Flusso per ogni chiamata (il contesto QuickJS è sempre nuovo: nessuna cache condivisa fra titoli diversi):

1. **Metadati TMDB**: `https://api.themoviedb.org/3/movie|tv/{tmdbId}?language=en-US` usando `TMDB_API_KEY` solo se disponibile nel runtime e non vuota/placeholder (la chiave viene inviata **solo** a `api.themoviedb.org`, mai a BingeBang). Se manca la chiave o la chiamata fallisce, legge il `<title>` dalla pagina pubblica `https://www.themoviedb.org/movie|tv/{tmdbId}`.
2. **Ricerca su BingeBang**: `/api/search/movie|tv?query=...&page=1` (poi `/api/search/multi?query=...`), e se l'API non risponde o è bloccata prova la pagina HTML server-rendered `/explore?type=movie|tv&q=...`.
   - `item.id` della ricerca BingeBang è un **ID interno BingeBang, non un ID TMDB**, e non viene mai usato come tale.
   - Un candidato viene considerato solo con lo stesso `media_type` della richiesta (controllato anche sul path `/movie/` o `/tv/`) e con **titolo normalizzato corrispondente** a titolo localizzato/originale TMDB (tolleranza esatta o articolo iniziale rimosso), con controllo sull'anno quando disponibile (tolleranza ±1 per i film, ±2 per le serie). Sotto soglia il candidato viene scartato invece di rischiare il film sbagliato.
3. **Pagina di riproduzione**: per i film `/movie/play/<slug>`, per le serie `/tv/play/<slug>/<S>/<E>` (estratto da `play_url` aggiungendo stagione ed episodio richiesti).
   - Se risponde una **sfida Cloudflare / Turnstile** (`cf-mitigated: challenge`, challenge page Cloudflare/Turnstile), **non viene aggirata**: il provider restituisce subito `[]`.
   - Un normale `403` privo di marcatori Cloudflare non viene trattato come Turnstile e non blocca gli altri candidati/entry-point.
   - Legge la configurazione del player (`window.__BB_PLAYER__` offuscata via XOR `k`/`d` o meta tag): **decodifica solo stringhe con XOR e le ispeziona con regex, non esegue mai JavaScript ricevuto dalla rete**.
   - Verifica che il tipo (`mediaType` `movie` o `episode`/`tv`) e, per le serie, stagione ed episodio dichiarati nella pagina coincidano con quelli richiesti (scarta `play-wrong-episode` se BB risponde con S01E01 anziché l'episodio chiesto).
4. **API player con sessione effimera**: il bridge `fetch` di ARVIO non mantiene una cookie jar OkHttp fra richieste diverse, quindi il provider gestisce internamente un piccolo contenitore `Set-Cookie`→`Cookie` in memoria per la singola esecuzione (invia i cookie **solo** alle origini BingeBang scelte, mai a TMDB o ai server video).
   - Bootstrap best-effort `POST {base}/api/player/env` con corpo JSON `{"k":"b"}`.
   - Richieste `GET /api/player/sources` (o `sourcesUrl` relativo letto dalla configurazione) e poi `GET /api/player/resolve?src=...` (con query di contesto se presenti nella pagina) con gli header `X-BB-Player: 1`, `X-BB-Ticket: <ticket>` e `Referer` della pagina `/play/`.
5. **Decrittazione envelope in JS puro**: supporta sia JSON normale sia envelope `{"enc":"..."}` (derivazione chiave da seed pubblico del protocollo + ticket della pagina, SHA-256 in flusso contatore con blocco di 52 byte `chiave(32) + iv(16) + contatoreBE(32bit)`, base64/base64url). Tutto il codice è JavaScript puro (SHA-256, UTF-8, base64 scritti a mano): niente `Buffer`, `TextEncoder` o `node:crypto`, che in QuickJS/ARVIO non esistono.
6. **Filtro sui risultati restituiti al player**:
   - Rifiuta URL HTML o non video: domini `bingeapi.*` (che sono player iframe con postMessage), path contenenti `/watch`, `/embed`, `/play`, `/iframe`, estensioni `.js`, `.css`, `.html`, `.png`, `.json`, `.vtt`, ecc., host privati/localhost e URL non `http(s)` (solo schemi `http`/`https`).
   - **Solo i 10 server richiesti, con label esatta**: fra tutti i server che il sito restituisce in `/api/player/sources` vengono considerati **esclusivamente** questi 10 nomi esatti (confronto esatto e case-sensitive): `Sirius`, `Markab`, `Yildun`, `Vega`, `Canopus`, `Regulus`, `Wezen`, `Mira`, `Botein`, `Aldebaran`. Server di BingeBang con altri nomi (es. `Fomalhaut`), maiuscole diverse (`sirius`), nomi allungati o label vuote **non vengono nemmeno risolti** (`/resolve` non viene chiamato per loro, risparmiando tempo e budget) e non vengono mai inventati fallback come `Server N`. Ogni label viene restituita al massimo una volta (niente doppioni della stessa label).
   - `name` e `title` sono **entrambi** la label esatta (es. `Sirius`, non `BingeBang · Sirius`), così ARVIO mostra e raggruppa la fonte col nome esatto richiesto.
   - **Playlist HLS verificate via HTTP (`deep_check`)**: gli URL `.txt` (che possono essere playlist testuali ma anche wrapper HTML/iframe) vengono **sempre** verificati con una GET e accettati solo se il corpo (senza BOM/spazi iniziali) inizia con `#EXTM3U`. Quando `deep_check` è attivo (default `true`) viene verificata con lo stesso criterio `#EXTM3U` anche ogni URL HLS risolto (`.m3u8`/`/hls`), provando in ordine `Referer` della base BingeBang, della pagina `/play/` e dell'origine del CDN, e **restituendo allo stream per ExoPlayer esattamente gli `headers` che hanno passato il controllo**. Gli URL `.mp4` progressivi **non** vengono scaricati né sottoposti al controllo `#EXTM3U` e non ricevono `#.m3u8` appeso.
   - Se è HLS ma l'URL non contiene già `.m3u8` o `/hls`, viene aggiunto il suffisso `#.m3u8` **dopo** eventuale query string (es. `...master.txt?sig=1#.m3u8`): ARVIO (`isLikelyHlsPlaybackUrl`) controlla la stringa URL e seleziona `MimeTypes.APPLICATION_M3U8` per ExoPlayer, mentre OkHttp/ExoPlayer non invia il fragment nell'HTTP request.
   - `quality` normalizzata (`2160p`, `1080p`, `720p`, `480p`) dalla qualità dichiarata da BingeBang (`4K ULTRA HD` → `2160p`, `FULL HD` → `1080p`); quando non è nota (`Auto`) ma il master HLS è stato verificato, si legge la massima `RESOLUTION=` della playlist (altrimenti resta `Auto`, non viene inventato `1080p`).
   - `headers` di riproduzione: per gli HLS verificati con `deep_check` sono **gli stessi header della richiesta che ha ricevuto `#EXTM3U`**; per gli MP4 progressivi (o quando `deep_check` è disattivo) sono `{ "Referer": "<base BingeBang>/", "User-Agent": "<UA desktop Chrome>" }` — valori solo ASCII stampabili, compatibili con il filtro header di riproduzione di ARVIO.

## Impostazioni del provider (`@arvio-settings`)

Modificabili da **Settings → Plugins → (impostazioni della voce BingeBang)**:

| Chiave | Tipo | Default | Descrizione |
|---|---|---|---|
| `baseUrl` | `text` | `""` (vuoto) | Dominio BingeBang manuale, es. `https://bingebang.sx`. Vuoto = rilevamento tramite `bingebang.club` con fallback `.sx`. |
| `maxServers` | `integer` | `10` | Numero massimo di server restituiti **fra i 10 richiesti** (valore ammesso da 1 a 10; valori superiori vengono riportati a 10 e il default senza setting è 10, così le 10 label non vengono tagliate a 8). |
| `deep_check` | `boolean` | `true` | Verifica con `#EXTM3U` le playlist HLS risolte oltre ai `.txt` (che vengono controllati comunque sempre) e usa per il player gli header che hanno passato la verifica. Se `false` salta il controllo sulle `.m3u8` normali ma mantiene il controllo sui `.txt`. |

Budget temporale interno: circa **42 s**, controllato fra le richieste sequenziali, sotto il timeout massimo di `PluginRuntime` per una singola chiamata plugin (`PLUGIN_TIMEOUT_MS = 60_000` ms, con wrapper esterno da 120 s).

## Provenienza e licenze

- **Codice dell'estensione** (`BingeBang.js`) e script dei test (`bingebang.test.mjs`): scritti ex novo per questa repository per il contratto `getStreams` di ARVIO-Local, rilasciati sotto licenza **Apache-2.0** (il file `LICENSE` alla radice del repository).
  - Il formato dell'envelope crittografato (seed di derivazione chiave/ticket, layout SHA-256 contatore e formato JSON `enc`) è stato studiato dall'extractor open source [`src/extractors/sources/bingebang-family.ts`](https://github.com/RisPNG/fmhywebstremio/blob/main/src/extractors/sources/bingebang-family.ts) del progetto **fmhywebstremio** (`https://github.com/RisPNG/fmhywebstremio`, licenza **MIT**, Copyright (c) 2025 WebStreamr). Non si è copiato il codice TypeScript (che usa `node:crypto` e dipendenze Node): la crypto e la logica ARVIO sono state implementate ex novo in JavaScript puro per QuickJS. L'avviso di licenza MIT completo è conservato in [`LICENSE-MIT`](LICENSE-MIT).
  - In fase di ricerca sono stati esaminati anche repository pubblici non licenziati (es. implementazioni Python/JS non licenziati di BingeBang): **non è stata copiata alcuna riga di codice** da progetti senza licenza.
- **Fixture di test** (`fixtures/`): 10 file **invariati** copiati da `src/extractors/__fixtures__/bingebang/` di **fmhywebstremio** (commit di riferimento `cfd18ed2a52a9d320fd36b4dfea54d2996b92639`; omesso soltanto `home.html` non necessario), licenza **MIT** Copyright (c) 2025 WebStreamr (testo integrale in [`LICENSE-MIT`](LICENSE-MIT)).
  - Nei test i fixture vengono decifrati con il ticket di test `fixture-ticket`. Le fixture non vengono lette né caricate dall'estensione a runtime.

## Test offline

Dalla radice del repository (serve Node.js 22+, nessuna dipendenza npm):

```sh
node --test extensions/bingebang/*.test.mjs
# oppure tutta la suite della repo (compresa CI):
node --test local-provider/*.test.mjs extensions/*/*.test.mjs
```

La suite esegue `BingeBang.js` in `node:vm` con una sandbox simile a QuickJS (**senza** `Buffer`, `process`, `require`, `TextEncoder`, `node:crypto`) e `fetch` mock che simula il bridge ARVIO (`ok`, `status` 0 su errore di rete, `headers.get` case-insensitive, `text()`). Copre: film felice con i fixture MIT dove dei server nel fixture (`Yildun`, `Wezen`, `Fomalhaut`) solo i primi 2 appartengono alle 10 label (`Fomalhaut` viene saltato prima di `/resolve`), tutte e 10 le label con `title === name` restituite di default senza taglio a 8, esclusione di label diverse/case diverse/mancanti e deduplicazione per label, verifica `deep_check` HLS con varianti Referer e header passati al player, MP4 progressivo non sondato, `deep_check=false` che mantiene verifica `.txt`, errore di episodio sbagliato su TV S02E01 (`play-wrong-episode`), non confusione fra ID interno BB e TMDB, assenza chiave TMDB (fallback HTML), ricerca fallback `/explore`, Turnstile → `[]` senza chiamare `/api/player/sources`, 403 generico non Turnstile → passa al candidato successivo, rifiuto URL `bingeapi`/embed/play, decrittazione con ticket dinamico e verifica `#EXTM3U` su URL `.txt`, input invalidi ed errori di rete.

## Limiti conosciuti

- **Turnstile / CAPTCHA non bypassati**: se il dominio attivo propone una sfida anti-bot su una pagina `/play`, il provider prova gli altri candidati corrispondenti; se tutti sono bloccati restituisce `[]`. Anche una sfida su `/sources` o `/resolve` genera un messaggio `[BingeBang]` chiaro e non viene aggirata. Non usa WebView, cookie di browser esterni o solver. Se il browser mostra un CAPTCHA, prova senza VPN/proxy o da un'altra rete.
- **Dominio che cambia**: il gateway `bingebang.club` di solito punta al dominio attivo; se non è raggiungibile o cambia la struttura delle pagine, impostare manualmente `baseUrl`.
- **Corrispondenza basata su titolo e anno**: la corrispondenza usa titoli TMDB (`en-US`) + anno; titoli molto diversi nella versione locale italiana potrebbero richiedere che il titolo inglese/originale sia presente nella scheda BingeBang.
- **Riproduzione live su TV non verificata dall'ambiente di sviluppo cloud**: durante lo sviluppo la connettività TLS diretta dal sandbox verso `bingebang.sx` falliva, quindi l'end-to-end HTTP reale e la riproduzione Media3/ExoPlayer sul dispositivo Android devono essere testati sull'app sideload con il pulsante **Test** (TMDB 603) e aprendo un titolo nella schermata dettagli. I test Node verificano logica, crittografia, filtro delle 10 label esatte, fixture MIT e contratto dati, non la riproduzione sul televisore. Vedi anche [`docs/testing-guide.md`](../../docs/testing-guide.md) per la checklist pratica su Android.
