# ARVIO Local Extensions

Estensioni JavaScript eseguite direttamente in [ARVIO-Local](https://github.com/Thecatt6/ARVIO/tree/ARVIO-Local), senza un server Node.js personale.

## Inizia da qui

- [Guida per sviluppatori](docs/development.md): contratto runtime, esempi, impostazioni, test e regole per contribuire.
- [Riferimento del runtime](docs/runtime-reference.md): importazione ZIP, risorse locali e aggiornamenti firmati.
- [Strumenti per provider HTTP autorizzati](local-provider/README.md): configurazione, generatore e firma degli aggiornamenti.
- [Guida rapida al primo test su Android](docs/testing-guide.md): cosa importare, cosa provare e come leggere gli errori quando avrai 10 minuti.
- [Release automatiche e autoupdate](docs/releases.md): i 6 provider `.js` configurati per la pubblicazione su GitHub Releases, manifest con SHA-256 e indicazioni per l'autoupdate nell'app.

## Esempi per sviluppatori (non pubblicati nella release)

| File | Funzione |
|---|---|
| [demo-big-buck-bunny.js](local-provider/demo-big-buck-bunny.js) | Provider di stream per TMDB 10378 |
| [demo-local-addon.js](local-provider/demo-local-addon.js) | Catalogo, ricerca, metadata e stream in locale |
| [demo-media-formats.js](local-provider/demo-media-formats.js) | Test riproduzione MP4, HLS e DASH con Big Buck Bunny |
| [provider-configurable.js](local-provider/provider-configurable.js) | Provider generico configurabile dall'app per API autorizzate |

Scarica il singolo file JS da GitHub (Raw / Download raw file), quindi in ARVIO sideload apri **Settings → Plugins → Add repository → Import local file**. Seleziona il file e abilita l'estensione. Per cataloghi locali serve una build con supporto sperimentale alle risorse locali. Non importare l'intero ZIP del repository GitHub: non è un pacchetto ARVIO.

Il nuovo test dei formati offre tre sorgenti documentate da Google Cast, ma la riproduzione su Android deve ancora essere verificata. I due demo originali sono conservati per confronto.

*Nota:* questi 4 file in `local-provider/` sono utilità/demo per sviluppatori e restano importabili manualmente da `Raw`, ma **non** vengono più pubblicati nella release `extensions-latest`, che contiene solo i 6 provider qui sotto.

## Estensioni per siti di streaming (`getStreams` su schermata dettaglio)

Estensioni JavaScript in `extensions/<id>/`, ognuna **importabile in modo indipendente** come singolo file `.js` (contratto provider `getStreams(tmdbId, mediaType, season, episode)`, senza cataloghi propri e **senza** server Node sul telefono). Gli adapter streaming restituiscono solo playlist/video diretti (`.m3u8`/`.mp4` con header di riproduzione, verificati dove serve con `#EXTM3U`), non URL di pagine `watch`/`embed`/`play` o player iframe; **IlCorsaroViola** è l’eccezione documentata per il contratto torrent P2P. Nessun adapter aggirerà CAPTCHA/Turnstile, login o DRM.

| Estensione | File da scaricare e importare | Guida e provenienza |
|---|---|---|
| **StreamingCommunity** | [`extensions/streamingcommunity/StreamingCommunity.js`](extensions/streamingcommunity/StreamingCommunity.js) (sito nativo StreamingCommunity + eventuale VixSrc opzionale) | [`extensions/streamingcommunity/README.md`](extensions/streamingcommunity/README.md) |
| **Fprime** | [`extensions/fprime/Fprime.js`](extensions/fprime/Fprime.js) (`fprime.at` — soli server **Aurora** e **Astra** con le label esatte, HLS verificati con `Referer` del sito) | [`extensions/fprime/README.md`](extensions/fprime/README.md) |
| **AnimeUnity** | [`extensions/animeunity/AnimeUnity.js`](extensions/animeunity/AnimeUnity.js) (API pubblica + VixCloud, HLS ITA/SUB-ITA) | [`extensions/animeunity/README.md`](extensions/animeunity/README.md) |
| **AnimeSaturn** | [`extensions/animesaturn/AnimeSaturn.js`](extensions/animesaturn/AnimeSaturn.js) (API pubblica + SaturnCDN, MP4/HLS ITA/SUB-ITA) | [`extensions/animesaturn/README.md`](extensions/animesaturn/README.md) |
| **IlCorsaroViola** | [`extensions/ilcorsaroviola/IlCorsaroViola.js`](extensions/ilcorsaroviola/IlCorsaroViola.js) (endpoint Stremio pubblico, torrent P2P tramite TorrServer) | [`extensions/ilcorsaroviola/README.md`](extensions/ilcorsaroviola/README.md) |
| **NotTorrent** | [`extensions/notorrent/NotTorrent.js`](extensions/notorrent/NotTorrent.js) (client HTTP conservativo: solo media diretti, niente torrent/redirect/paywall) | [`extensions/notorrent/README.md`](extensions/notorrent/README.md) |

**IlCorsaroViola** è un adapter torrent P2P basato sull'endpoint Stremio pubblico e sul contratto della PR #5 di ARVIO-Local. Richiede **P2P torrents** attivo e un TorrServer esterno; non implementa BitTorrent o debrid e non accetta `externalUrl`, player o link media HTTP come sorgenti torrent.

Per le playlist HLS multi-audio i provider restituiscono la **master playlist** e, quando sono leggibili, il campo opzionale `language` con tutte le lingue audio esplicite (per esempio `ITA, ENG`). I sottotitoli non vengono confusi con l'audio e nel campo `language` non si inventa una lingua mancante. Il campo è metadato per ARVIO, non una lista di track: l'enumerazione e la selezione dei track restano in ExoPlayer. La preferenza di lingua di StreamingCommunity non viene più aggiunta automaticamente all'URL VixCloud; un eventuale `lang` già fornito dal player resta invece invariato. Così la preferenza dell'utente non viene confusa con un parametro della fonte.

**Verifica del runtime da fare:** per i metadati di lingua, la build ARVIO-Local deve propagare `LocalScraperResult.language` a `StreamBehaviorHints.language`. Il contratto torrent della PR #5 è invece già incluso; il comportamento P2P/TorrServer va verificato su Android/TV.

Requisiti e passaggi essenziali (dettagliati nei README dei singoli provider):

- Serve la build **sideload** di ARVIO (`ARVIO-Local`): la build **Play** non include l'importazione locale di file `.js`.
- Scarica i singoli file da GitHub (*Raw* / *Download raw file*) oppure, dopo il prossimo publish, dagli asset della release `extensions-latest` (`StreamingCommunity.js`, `Fprime.js`, `AnimeUnity.js`, `AnimeSaturn.js`, `IlCorsaroViola.js`, `NotTorrent.js`) — mantenendo quei nomi (per un `.js` singolo ARVIO usa il nome del file come nome del provider nell'app). Non importare lo ZIP intero di questo repository GitHub (`Source code (zip)`), le cartelle `fixtures/` o i file `.test.mjs`.
- In ARVIO apri **Settings → Plugins → Add repository → Import local file** e seleziona il `.js` scelto (limiti ARVIO: 5 MiB, 64 entry ZIP, 32 provider per pacchetto).
- Gli script importati localmente partono **disabilitati** (`enabled=false`): dopo l'import abilitali in **Settings → Plugins** (singolarmente o abilitando tutti gli scraper del repository) e tieni acceso il toggle globale dei Plugin.
- Per vederli **nella schermata di dettaglio** dei film/serie verifica che la categoria **Plugins** sia abilitata nelle integrazioni delle sorgenti (Stream integrations → PLUGINS). Quando apri una scheda ARVIO chiama `getStreams` con l'ID TMDB e aggiunge man mano i risultati degli scraper.
- Il pulsante **Test** nella schermata Plugins chiama `getStreams("603", "movie", null, null)` (film TMDB 603, *The Matrix*), utile per controllare subito il provider.
- Queste estensioni non contengono la direttiva firmata `// @arvio-update` dell'app (i loro file restano identici a quelli nel repo). L'import manuale di byte identici a un pacchetto già installato viene rifiutato da ARVIO. Per installare una versione modificata puoi **rimuovere prima il vecchio provider locale dall'app**, importare il nuovo `.js` e riabilitalo, **oppure** (consigliato, perché conserva `enabled` e tutte le `SCRAPER_SETTINGS` senza creare duplicati) usare in Settings → Plugins **Check for updates** o il toggle di auto-update della voce locale, che nell'app `ARVIO-Local` aggiorna in-place dalla release `extensions-latest`. Per la pubblicazione automatica su GitHub Releases e per un autoupdate gestito dall'app leggi [`docs/releases.md`](docs/releases.md).

La riproduzione effettiva sul televisore e il flusso live contro i siti reali non sono stati verificabili dall'ambiente cloud di sviluppo (TLS verso quei domini bloccato): sono coperti da test offline con fixture e bridge mock. La checklist di test Android (import, abilitazione, configurazione, schermata dettagli, riproduzione e disattivazione) va completata su un dispositivo con build sideload.

## Release automatiche su GitHub (solo i 6 provider `.js`, minimale)

Il workflow [`.github/workflows/release.yml`](.github/workflows/release.yml) pubblica automaticamente **solo i 6 provider** della cartella `extensions/` in una release GitHub con tag fisso **`extensions-latest`** (marcata *Latest*):

- **quando**: a ogni push su `main` (dopo il merge di una PR) oppure manualmente da **Actions → Publish extensions release → Run workflow** (branch `main`). Sulle PR costruisce e testa il bundle senza pubblicare nulla;
- **8 asset in totale**: `StreamingCommunity.js`, `Fprime.js`, `AnimeUnity.js`, `AnimeSaturn.js`, `IlCorsaroViola.js`, `NotTorrent.js`, più `manifest.json` (URL, dimensione, SHA-256, versione crescente, commit) e `SHA256SUMS`;
- **niente più demo né Big Buck Bunny**: i file `.js` di `local-provider/` (`demo-big-buck-bunny.js`, `demo-local-addon.js`, `demo-media-formats.js`, `provider-configurable.js`) e il template `provider-template.js` non vengono pubblicati. Il workflow elimina anche eventuali vecchi asset `.js` rimasti dalla versione precedente della release `extensions-latest` così che la pagina Release resti pulita.

I 6 file `.js` configurati nella release sono **byte per byte identici** a quelli nel repository (non vengono stampati header o firme aggiuntive).

| Contenuto | Link diretto stabile |
|---|---|
| Pagina della release | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/tag/extensions-latest |
| Manifest per autoupdate | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/manifest.json |
| StreamingCommunity | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/StreamingCommunity.js |
| Fprime (`Aurora`, `Astra`) | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/Fprime.js |
| AnimeUnity (ITA/SUB-ITA) | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/AnimeUnity.js |
| AnimeSaturn (ITA/SUB-ITA) | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/AnimeSaturn.js |
| IlCorsaroViola (torrent P2P via TorrServer) | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/IlCorsaroViola.js |
| NotTorrent (solo media diretti) | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/NotTorrent.js |

Quando avrai un momento per provarle sul dispositivo segui [`docs/testing-guide.md`](docs/testing-guide.md). Per l'autoupdate gestito dall'app leggi **[`docs/releases.md`](docs/releases.md)**.

## Test per gli sviluppatori

Con Node.js 22 o successivo, dalla radice:

```sh
node --test local-provider/*.test.mjs extensions/*/*.test.mjs scripts/*.test.mjs
```

Nessuna dipendenza npm. Node serve esclusivamente per test e strumenti sul PC, non per l'esecuzione delle estensioni nell'app.

## Contribuire

Usare un branch separato per ciascun provider e aprire una PR. Inserire nuove estensioni in `extensions/<id>/`, con JS importabile, README, test offline, provenienza e permessi delle fonti. Non includere credenziali, sorgenti non autorizzate o codice remoto eseguibile. Ogni provider deve poter essere installato indipendentemente. La release contiene **solo** provider `getStreams` dentro `extensions/` elencati in `IMPORTABLE_EXTENSIONS` in `scripts/build-release.mjs` (oggi i 6 qui sopra). Se aggiungi o rinomini un provider `.js` in `extensions/` e vuoi pubblicarlo nella release, aggiorna `IMPORTABLE_EXTENSIONS`: la suite di test verifica che nessun `.js` in `extensions/` resti non elencato e che nessun demo di `local-provider/` possa entrare nella release.

Il codice riutilizzato da ARVIO conserva la licenza Apache-2.0. Il film di prova Big Buck Bunny è © Blender Foundation / www.bigbuckbunny.org, CC BY 2.5; i media non sono inclusi nel repository.
