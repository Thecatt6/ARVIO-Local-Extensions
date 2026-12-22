# ARVIO Local Extensions

Estensioni JavaScript eseguite direttamente in [ARVIO-Local](https://github.com/Thecatt6/ARVIO/tree/ARVIO-Local), senza un server Node.js personale.

## Inizia da qui

- [Guida per sviluppatori](docs/development.md): contratto runtime, esempi, impostazioni, test e regole per contribuire.
- [Riferimento del runtime](docs/runtime-reference.md): importazione ZIP, risorse locali e aggiornamenti firmati.
- [Strumenti per provider HTTP autorizzati](local-provider/README.md): configurazione, generatore e firma degli aggiornamenti.
- [Release automatiche e autoupdate](docs/releases.md): tutti i `.js` importabili pubblicati su GitHub Releases, manifest con SHA-256 e indicazioni per aggiungere l'autoupdate nell'app.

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
- Queste estensioni non contengono la direttiva firmata `// @arvio-update` dell'app (i loro file restano identici a quelli nel repo). L'import manuale di byte identici a un pacchetto già installato viene rifiutato da ARVIO: per installare manualmente una versione modificata rimuovi prima il vecchio provider locale dall'app, importa il nuovo `.js` e riabilitalo. Per la pubblicazione automatica su GitHub Releases e per un autoupdate gestito dall'app leggi [`docs/releases.md`](docs/releases.md).

La riproduzione effettiva sul televisore e il flusso live contro i siti reali non sono stati verificabili dall'ambiente cloud di sviluppo (TLS verso quei domini bloccato): sono coperti da test offline con fixture e bridge mock. La checklist di test Android (import, abilitazione, configurazione, schermata dettagli, riproduzione e disattivazione) va completata su un dispositivo con build sideload.

## Release automatiche su GitHub (tutti i `.js` importabili)

Il workflow [`.github/workflows/release.yml`](.github/workflows/release.yml) pubblica automaticamente **tutti i file `.js` pronti per l'importazione singola** in una release GitHub con tag fisso **`extensions-latest`** (marcata *Latest*):

- **quando**: a ogni push su `main` (quindi subito dopo il merge di una PR) oppure manualmente da **Actions → Publish extensions release → Run workflow** (branch `main`). Sulle PR costruisce e testa il pacchetto senza pubblicare nulla;
- **cosa contiene**: i 3 scraper streaming (`BingeBang.js`, `StreamingCommunity.js`, `Fprime.js`) e anche i 4 script `.js` della cartella `local-provider/` già documentati come importabili singolarmente (`demo-big-buck-bunny.js`, `demo-local-addon.js`, `demo-media-formats.js`, `provider-configurable.js`), più `manifest.json` (URL, dimensione, SHA-256, versione crescente, commit) e `SHA256SUMS`;
- **cosa NON contiene** (di proposito): `local-provider/provider-template.js` (modello con `/*__CONFIG__*/ null` per il generatore `build-provider.mjs`, non importabile direttamente), i tool `.mjs` (`build-provider.mjs`, `publish-update.mjs`), i file `*.test.mjs` e `fixtures/`.

I file `.js` nella release sono **byte per byte identici** a quelli nel repository (non vengono stampati header o firme aggiuntive).

| Contenuto | Link diretto stabile (attivo dopo il primo run su `main`) |
|---|---|
| Pagina della release | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/tag/extensions-latest |
| Manifest per autoupdate | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/manifest.json |
| BingeBang | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/BingeBang.js |
| StreamingCommunity | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/StreamingCommunity.js |
| Fprime | https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/Fprime.js |

Nota: i link `releases/download/extensions-latest/...` funzionano **dopo** che il workflow è andato almeno una volta sul branch `main` (cioè dopo il merge della PR). Anche per i file scaricati dalla release vale la regola dell'import manuale: build **sideload**, importare il **singolo `.js`** (*non* `Source code (zip)`), poi **abilitalo** in Settings → Plugins.

Formato del manifest, verifica SHA-256, redirect HTTP delle release GitHub e un prompt pronto per affidare l'autoupdate a un altro agent sono documentati in **[`docs/releases.md`](docs/releases.md)**.

## Test per gli sviluppatori

Con Node.js 22 o successivo, dalla radice:

```sh
node --test local-provider/*.test.mjs extensions/*/*.test.mjs scripts/*.test.mjs
```

Nessuna dipendenza npm. Node serve esclusivamente per test e strumenti sul PC, non per l'esecuzione delle estensioni nell'app.

## Contribuire

Usare un branch separato per ciascun provider e aprire una PR. Inserire nuove estensioni in `extensions/<id>/`, con JS importabile, README, test offline, provenienza e permessi delle fonti. Non includere credenziali, sorgenti non autorizzate o codice remoto eseguibile. Ogni provider deve poter essere installato indipendentemente. Quando aggiungi, rinomini o elimini un file `.js` in `extensions/` o `local-provider/`, aggiorna `IMPORTABLE_EXTENSIONS` (se pronto per l'import diretto) oppure `EXCLUDED_JS` (con il motivo, se non importabile) in `scripts/build-release.mjs`: la suite di test controlla che nessun `.js` resti senza classificazione.

Il codice riutilizzato da ARVIO conserva la licenza Apache-2.0. Il film di prova Big Buck Bunny è © Blender Foundation / www.bigbuckbunny.org, CC BY 2.5; i media non sono inclusi nel repository.
