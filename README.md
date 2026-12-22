# ARVIO Local Extensions

Estensioni JavaScript eseguite direttamente in [ARVIO-Local](https://github.com/Thecatt6/ARVIO/tree/ARVIO-Local), senza un server Node.js personale.

## Inizia da qui

- [Guida per sviluppatori](docs/development.md): contratto runtime, esempi, impostazioni, test e regole per contribuire.
- [Riferimento del runtime](docs/runtime-reference.md): importazione ZIP, risorse locali e aggiornamenti firmati.
- [Strumenti per provider HTTP autorizzati](local-provider/README.md): configurazione, generatore e firma degli aggiornamenti.

## Estensioni di prova

| File | Funzione |
|---|---|
| [demo-big-buck-bunny.js](local-provider/demo-big-buck-bunny.js) | Provider di stream per TMDB 10378 |
| [demo-local-addon.js](local-provider/demo-local-addon.js) | Catalogo, ricerca, metadata e stream in locale |
| [demo-media-formats.js](local-provider/demo-media-formats.js) | Test riproduzione MP4, HLS e DASH con Big Buck Bunny |
| [provider-configurable.js](local-provider/provider-configurable.js) | Provider generico configurabile dall'app per API autorizzate |

Scarica il singolo file JS da GitHub (Raw / Download raw file), quindi in ARVIO sideload apri **Settings → Plugins → Add repository → Import local file**. Seleziona il file e abilita l'estensione. Per cataloghi locali serve una build con supporto sperimentale alle risorse locali. Non importare l'intero ZIP del repository GitHub: non è un pacchetto ARVIO.

Il nuovo test dei formati offre tre sorgenti documentate da Google Cast, ma la riproduzione su Android deve ancora essere verificata. I due demo originali sono conservati per confronto.

## Estensioni per siti di streaming (`getStreams` su schermata dettaglio)

Estensioni JavaScript in `extensions/<id>/`, ognuna **importabile in modo indipendente** come singolo file `.js` (contratto provider `getStreams(tmdbId, mediaType, season, episode)`, senza cataloghi propri e **senza** server Node sul telefono). Restituiscono solo playlist/video diretti (`.m3u8`/`.mp4` con header di riproduzione, verificati dove serve con `#EXTM3U`), non URL di pagine `watch`/`embed`/`play` o player iframe. Non aggirano CAPTCHA/Turnstile, login o DRM.

| Estensione | File da scaricare e importare | Guida e provenienza |
|---|---|---|
| **BingeBang** | [`extensions/bingebang/BingeBang.js`](extensions/bingebang/BingeBang.js) (dominio rilevato da `bingebang.club`, predefinito `bingebang.sx`) | [`extensions/bingebang/README.md`](extensions/bingebang/README.md) |
| **StreamingCommunity** | [`extensions/streamingcommunity/StreamingCommunity.js`](extensions/streamingcommunity/StreamingCommunity.js) (sito nativo StreamingCommunity + eventuale VixSrc opzionale) | [`extensions/streamingcommunity/README.md`](extensions/streamingcommunity/README.md) |
| **Fprime** | [`extensions/fprime/Fprime.js`](extensions/fprime/Fprime.js) (`fprime.at` — soli server **Aurora** e **Astra** con le label esatte, HLS verificati con `Referer` del sito) | [`extensions/fprime/README.md`](extensions/fprime/README.md) |

Requisiti e passaggi essenziali (dettagliati nei README dei singoli provider):

- Serve la build **sideload** di ARVIO (`ARVIO-Local`): la build **Play** non include l'importazione locale di file `.js`.
- Scarica i singoli file `BingeBang.js`, `StreamingCommunity.js` e/o `Fprime.js` da GitHub (*Raw* / *Download raw file*) mantenendo quei nomi (per un `.js` singolo ARVIO usa il nome del file come nome del provider nell'app). Non importare lo ZIP intero di questo repository GitHub, le cartelle `fixtures/` o i file `.test.mjs`.
- In ARVIO apri **Settings → Plugins → Add repository → Import local file** e seleziona il `.js` scelto (limiti ARVIO: 5 MiB, 64 entry ZIP, 32 provider per pacchetto).
- Gli script importati localmente partono **disabilitati** (`enabled=false`): dopo l'import abilitali in **Settings → Plugins** (singolarmente o abilitando tutti gli scraper del repository) e tieni acceso il toggle globale dei Plugin.
- Per vederli **nella schermata di dettaglio** dei film/serie verifica che la categoria **Plugins** sia abilitata nelle integrazioni delle sorgenti (Stream integrations → PLUGINS). Quando apri una scheda ARVIO chiama `getStreams` con l'ID TMDB e aggiunge man mano i risultati degli scraper.
- Il pulsante **Test** nella schermata Plugins chiama `getStreams("603", "movie", null, null)` (film TMDB 603, *The Matrix*), utile per controllare subito il provider.
- Queste estensioni non usano `// @arvio-update` (niente auto-aggiornamento remoto). L'import di byte identici a un pacchetto già installato viene rifiutato da ARVIO: per installare manualmente una versione modificata rimuovi prima il vecchio provider locale dall'app, importa il nuovo `.js` e riabilitalo.

La riproduzione effettiva sul televisore e il flusso live contro i siti reali non sono stati verificabili dall'ambiente cloud di sviluppo (TLS verso quei domini bloccato): sono coperti da test offline con fixture e bridge mock. La checklist di test Android (import, abilitazione, configurazione, schermata dettagli, riproduzione e disattivazione) va completata su un dispositivo con build sideload.

## Test per gli sviluppatori

Con Node.js 22 o successivo, dalla radice:

```sh
node --test local-provider/*.test.mjs extensions/*/*.test.mjs
```

Nessuna dipendenza npm. Node serve esclusivamente per test e strumenti sul PC, non per l'esecuzione delle estensioni nell'app.

## Contribuire

Usare un branch separato per ciascun provider e aprire una PR. Inserire nuove estensioni in `extensions/<id>/`, con JS importabile, README, test offline, provenienza e permessi delle fonti. Non includere credenziali, sorgenti non autorizzate o codice remoto eseguibile. Ogni provider deve poter essere installato indipendentemente.

Il codice riutilizzato da ARVIO conserva la licenza Apache-2.0. Il film di prova Big Buck Bunny è © Blender Foundation / www.bigbuckbunny.org, CC BY 2.5; i media non sono inclusi nel repository.
