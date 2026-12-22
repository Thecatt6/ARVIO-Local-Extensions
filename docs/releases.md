# Release automatiche su GitHub e autoupdate delle estensioni

Questo documento descrive cosa pubblica il workflow [`release.yml`](../.github/workflows/release.yml) e come un altro componente (o un altro agent che modifica l'app ARVIO-Local) può leggere le release per aggiornare automaticamente le estensioni.

## 1. Cosa fa il workflow

File: `.github/workflows/release.yml` (*Publish extensions release*).

| Evento | Cosa succede |
|---|---|
| Pull request verso `main` | Esegue tutti i test offline, costruisce il bundle della release in memoria/artefatto Actions e verifica che ogni `.js` sia valido. **Non pubblica nessuna release.** |
| Push su `main` (incluso il merge di una PR) | Esegue test e build, poi crea o aggiorna la release GitHub con tag fisso **`extensions-latest`** (*Latest*). |
| Avvio manuale (*workflow_dispatch*) su `main` | Come il push su `main`: utile per ripubblicare o riallineare la release dal pulsante **Actions → Publish extensions release → Run workflow**. |

Dettagli operativi del job di pubblicazione:

- non parte mai da una pull request e pubblica solo da `refs/heads/main` (token `GITHUB_TOKEN` con `permissions: contents: write` dichiarato nel job; permesso di lettura per tutto il resto);
- `concurrency` con `cancel-in-progress: false` evita che due pubblicazioni scrivano contemporaneamente gli asset;
- i file `.js` sono copiati **senza modifiche** (`sha256` identico ai file nel repository); prima vengono caricati i `.js` e `SHA256SUMS`, per ultimo `manifest.json`;
- il tag `extensions-latest` (e il campo `target` della release) viene riallineato al commit di `main` che ha prodotto i file;
- la build fallisce se trova un nuovo file `.js` in `extensions/` o `local-provider/` non elencato né in `IMPORTABLE_EXTENSIONS` né in `EXCLUDED_JS` di [`scripts/build-release.mjs`](../scripts/build-release.mjs): così non viene mai pubblicato per sbaglio un template o uno script di test.

## 2. Quali file `.js` vengono pubblicati (e quali no)

Tutti gli asset stanno in fondo alla release (non in sottocartelle), con il loro **nome file originale**, perché per un `.js` singolo ARVIO usa il nome del file come nome del provider nell'app.

| `id` nel manifest | Asset `.js` | Percorso sorgente | `group` | `contract` |
|---|---|---|---|---|
| `bingebang` | `BingeBang.js` | `extensions/bingebang/BingeBang.js` | `extensions` | `getStreams` |
| `streamingcommunity` | `StreamingCommunity.js` | `extensions/streamingcommunity/StreamingCommunity.js` | `extensions` | `getStreams` |
| `fprime` | `Fprime.js` | `extensions/fprime/Fprime.js` | `extensions` | `getStreams` |
| `demo-big-buck-bunny` | `demo-big-buck-bunny.js` | `local-provider/demo-big-buck-bunny.js` | `local-provider` | `getStreams` |
| `demo-local-addon` | `demo-local-addon.js` | `local-provider/demo-local-addon.js` | `local-provider` | `handleResource` |
| `demo-media-formats` | `demo-media-formats.js` | `local-provider/demo-media-formats.js` | `local-provider` | `handleResource` |
| `provider-configurable` | `provider-configurable.js` | `local-provider/provider-configurable.js` | `local-provider` | `getStreams` |

In altre parole: **tutti i `.js` che la documentazione del repo indica come importabili direttamente da soli** (i 3 scraper streaming + i 4 della sezione "Estensioni di prova" / "In-app configuration").

Non vengono pubblicati come `.js` di release:

- `local-provider/provider-template.js` — modello per il generatore Node `build-provider.mjs`: contiene `/*__CONFIG__*/ null` da sostituire e non dichiara `@arvio-settings`, quindi non è un pacchetto pronto per l'utente;
- `local-provider/build-provider.mjs` e `local-provider/publish-update.mjs` — sono programmi Node `.mjs` che usano `node:fs`, `node:crypto`, ecc., non script QuickJS per ARVIO;
- `*.test.mjs`, `fixtures/`, `manifest.json` di pacchetto ZIP — non sono provider singoli.

Nella release non ci sono nemmeno pacchetti ZIP generati da noi: gli unici "Source code (zip/tar.gz)" presenti sono gli archivi sorgente automatici di GitHub e **non vanno importati in ARVIO**.

## 3. URL stabili e alternativi

Questi URL sono attivi **dopo la prima esecuzione del workflow su `main`** (dopo aver fatto merge della PR oppure dopo aver premuto *Run workflow* su `main`):

- Pagina della release: `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/tag/extensions-latest`
- Pagina *latest* (equivalente finché `extensions-latest` è marcata *Latest*): `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/latest`
- Manifest JSON: `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/manifest.json`
- Checksum testuali: `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/SHA256SUMS` (formato `sha256sum`, 2 spazi)
- Singolo `.js` (schema fisso): `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/<fileName>`
  - `.../BingeBang.js`
  - `.../StreamingCommunity.js`
  - `.../Fprime.js`
  - (`.../demo-big-buck-bunny.js`, `.../demo-local-addon.js`, `.../demo-media-formats.js`, `.../provider-configurable.js`)

Due alternative equivalenti per l'app:

1. **API REST pubblica delle release** (utile per avere `browser_download_url` e metadati della release senza leggere HTML):
   `GET https://api.github.com/repos/Thecatt6/ARVIO-Local-Extensions/releases/tags/extensions-latest`
   Restituisce un oggetto con `tag_name`, `target_commitish` e `assets[]` (`name`, `size`, `browser_download_url`, ecc.).
   - Limite anonimo di `api.github.com`: circa **60 richieste/ora per IP** (5000 con token); gestire HTTP 403/429 (`Retry-After` / backoff).
   - Scaricare direttamente `https://github.com/.../releases/download/...` NON consuma la quota REST di `api.github.com`.
2. **`sourceUrl` nel manifest** (`https://raw.githubusercontent.com/Thecatt6/ARVIO-Local-Extensions/<commit>/<path>`):
   punta a quel commit esatto su `raw.githubusercontent.com`, ha gli stessi byte (`sha256` del manifest) e non passa dal redirect della release.

## 4. Formato di `manifest.json`

`manifest.json` è determinista: a parità di commit di input non contiene timestamp casuali, quindi non cambia se non cambiano il contenuto o il commit della build.

```json
{
  "schemaVersion": 1,
  "name": "ARVIO Local Extensions",
  "version": 123,
  "tag": "extensions-latest",
  "commit": "0123456789abcdef0123456789abcdef01234567",
  "repository": "Thecatt6/ARVIO-Local-Extensions",
  "releaseUrl": "https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/tag/extensions-latest",
  "manifestUrl": "https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/manifest.json",
  "contentHash": "<sha256 di tutte le righe 'sha256  fileName\\n' ordinate per fileName>",
  "files": [
    {
      "id": "bingebang",
      "name": "BingeBang",
      "group": "extensions",
      "fileName": "BingeBang.js",
      "path": "extensions/bingebang/BingeBang.js",
      "contract": "getStreams",
      "addonId": null,
      "version": 123,
      "size": 42733,
      "sha256": "be8cf3cab06cd8654eec200f8faca9813f12d0889d78856ca05f93ce9904541c",
      "url": "https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/BingeBang.js",
      "sourceUrl": "https://raw.githubusercontent.com/Thecatt6/ARVIO-Local-Extensions/0123456789abcdef0123456789abcdef01234567/extensions/bingebang/BingeBang.js"
    }
  ]
}
```

Significato dei campi principali:

- `schemaVersion`: vale `1` oggi; controllalo prima di fidarti di nuovi campi.
- `version`: intero positivo **crescente** (numero di commit raggiungibili da `HEAD` su `main`; il checkout usa `fetch-depth: 0` apposta). È un contatore di build della release, non il `version` di `@arvio-update`.
- `contentHash`: cambia **solo se cambia almeno uno dei 7 `.js`**; così un push che modifica solo README/test non provoca reinstallazioni inutili anche se `version` sale.
- `files[]`:
  - `fileName`: nome dell'asset nella release e nome da dare al file scaricato;
  - `path`: percorso nel repo (utile per ricavare l'id interno se l'app già lo memorizza);
  - `group`: `extensions` = i 3 provider streaming che ti interessano; `local-provider` = demo/modello configurabile;
  - `contract`: `getStreams` oppure `handleResource`;
  - `addonId`: valorizzato per i script con `// @arvio-addon` (`handleResource`), `null` per `getStreams`;
  - `size`: byte esatti del file; `sha256`: SHA-256 esadecimale minuscolo dei byte;
  - `url`: URL di download dell'asset della release; `sourceUrl`: copia immutabile su `raw.githubusercontent.com` allo stesso commit.

## 5. Indicazioni importanti per chi implementa l'autoupdate nell'app ARVIO-Local

Questi punti nascono da come funziona oggi ARVIO-Local (vedi [`docs/runtime-reference.md`](runtime-reference.md)):

1. **Segui i redirect HTTP (302) lato app, non con il `fetch` degli scraper.**
   Gli URL `https://github.com/.../releases/download/...` rispondono normalmente **302 Found** verso la CDN degli asset di GitHub (`*.githubusercontent.com`). Usa quindi il download nativo dell'app (es. OkHttp con `followRedirects`/`followSslRedirects` attivi, che è il default) in un coroutine/worker di rete, **non** il bridge `fetch` dei plugin con `arvioPublicOnly: true` (che nei sorgenti ARVIO ha redirect disabilitati e `callTimeout` di 10s). Se per qualche motivo devi usare una fetch senza redirect, usa `sourceUrl` su `raw.githubusercontent.com` (che risponde direttamente col contenuto) e verifica comunque `sha256`.
2. **Verifica sempre SHA-256 (e `size`) prima di installare.**
   Scarica in un file/temp buffer temporaneo, controlla che la lunghezza sia uguale a `size` e che SHA-256 sia uguale a `sha256` (ignorando maiuscole/minuscole dopo la conversione in minuscolo, non rispettando whitespace extra). Solo dopo la verifica promuovi il pacchetto.
   - Se il `sha256` non corrisponde può esserci una pubblicazione in corso (gli asset vengono aggiornati prima di `manifest.json`): ricarica `manifest.json` bypassando la cache (`Cache-Control: no-cache` / query anti-cache solo lato OkHttp — nota che l'URL resta HTTPS pubblico) e riprova una volta.
3. **Relazione con gli aggiornamenti firmati già presenti in ARVIO.**
   I 7 file pubblicati qui **non** hanno `// @arvio-update` e **non** sono firmati ECDSA (`publish-update.mjs`): l'update firmato integrato di ARVIO richiede un pacchetto iniziale firmato importato una volta a mano, un feed sulla stessa origine del pacchetto e URL canonici senza redirect — non compatibile con l'uso diretto degli URL asset di GitHub Releases che fanno 302.
   Quindi l'autoupdate dalle release GitHub va realizzato come **funzione dedicata dell'app** che legge `manifest.json` dalla release `extensions-latest` (non modificando i `.js` e non richiedendo chiavi private sul server GitHub).
4. **Conserva stato, impostazioni e abilitazione; ricorda che gli import nuovi partono disabilitati.**
   Oggi in ARVIO-Local (`docs/runtime-reference.md`):
   - i file `.js` importati localmente partono con **`enabled=false`**;
   - l'importazione manuale di un pacchetto **byte-identico** viene rifiutata e per cambiarlo manualmente l'utente rimuove il vecchio repository locale, importa il nuovo file e lo riabilita.
   Per un autoupdate decente l'aggiornamento dentro l'app deve quindi **sostituire il codice del pacchetto locale esistente conservando identità (repository/provider) interna, flag `enabled` degli scraper e impostazioni salvate** (`SCRAPER_SETTINGS`), invece di cancellare e reimportare come un pacchetto nuovo (cosa che lo disabiliterebbe e/o resetterebbe le sue opzioni). Se l'implementazione passa dal flusso di staging/validazione già usato dall'import locale, assicurati di preservare quei metadati e che il nome file resti `BingeBang.js`, `StreamingCommunity.js`, `Fprime.js`, ecc.
5. **Come abbinare i file scaricati alle estensioni installate.**
   - Per i 3 provider streaming basta cercare tra i repository/pacchetti locali il file originario `BingeBang.js`, `StreamingCommunity.js`, `Fprime.js` (o il percorso sorgente se l'app lo registra); in alternativa l'utente può abilitare nel menu Plugin quali tra quelli presenti in `manifest.json` (`group == "extensions"`, ecc.) vuole aggiornare.
   - Prima installazione: se l'utente non ha ancora quell'estensione sul telefono, un'autoupdate non deve installarla di nascosto — mostra un pulsante "Installa" / "Scarica e importa" (consapevole che poi va abilitata, oppure abilitata solo se l'utente lo ha esplicitamente chiesto nel flusso d'installazione).
   - Filtra per `group` (`extensions`) se l'utente vuole aggiornare solo gli scraper dei siti di streaming e non i demo `local-provider`; per gli addon `handleResource` puoi anche usare `addonId` come chiave di riconoscimento.
6. **Frequenza e cortesia verso GitHub.**
   - Controllo automatico opt-in (es. spento di default o attivabile nelle impostazioni dei Plugin), al massimo **1 volta ogni 24 ore** in background su rete non misurata/batteria consentita + pulsante **"Controlla aggiornamenti estensioni"** manuale (con risultato visibile all'utente e log degli errori senza bloccare la schermata).
   - Usa cache HTTP/ETag quando possibile, timeout ragionevoli (es. 15–30s totali sul download dei `.js` che sono ~30–45 KB ciascuno), gestione offline silenziosa e mai esecuzione di codice prima della verifica SHA-256 + validazione dell'import.
   - Mostra sempre chiaramente che si tratta di pacchetti locali non firmati ECDSA che stai aggiornando dalla release ufficiale del repository `Thecatt6/ARVIO-Local-Extensions` (fissa `repository` in allowlist, non seguire URL JSON che puntino ad altri domini!).
   - Per sicurezza, accetta nel manifest solo voci con `url` che inizia per `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/` (oppure usa `fileName` per comporre tu stesso l'URL della release tag `extensions-latest`, dopo aver verificato che `fileName` corrisponda a `^[A-Za-z0-9_-]+\.js$` — così nessuno può indurre l'app a scaricare da un dominio arbitrario anche in caso di manifest alterato). La stessa cautela vale per `path`.

## 6. Prompt pronto da copiare per l'altro agent (sull'app ARVIO)

Se vuoi dare il lavoro di autoupdate a un agent che lavora sul codice di ARVIO, puoi incollargli questo:

```text
Lavora sul codice dell'app ARVIO (repository https://github.com/Thecatt6/ARVIO: la branch di default `ARVIO-Local` è la build sideload che abilita i plugin locali; lavora su un branch tuo derivato da `ARVIO-Local` e apri una PR verso `ARVIO-Local`, senza mergiarla tu stesso). Aggiungi nell'app ARVIO-Local una funzione di autoupdate delle estensioni locali .js che le prende dalle release GitHub del repository pubblico Thecatt6/ARVIO-Local-Extensions.

Prima leggi il documento di specifica:
https://github.com/Thecatt6/ARVIO-Local-Extensions/blob/main/docs/releases.md
e il riferimento al runtime/import locale:
https://github.com/Thecatt6/ARVIO-Local-Extensions/blob/main/docs/runtime-reference.md

Dati fissi della release (non modificare l'owner/repo):
- Tag fisso della release: extensions-latest (marcata Latest, aggiornata in place dal workflow ad ogni push su main).
- Manifest JSON (asset della release, contiene per ogni .js: fileName, path, group, contract, addonId, version, size, sha256, url, sourceUrl; in radice version intero crescente, commit, contentHash):
  https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/manifest.json
- Asset .js singoli: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/<fileName>
  I provider dei siti di streaming sono in manifest.json con group == "extensions": BingeBang.js, StreamingCommunity.js, Fprime.js. Ci sono anche altri 4 .js importabili con group == "local-provider" (demo e provider-configurable).

Requisiti:
1. L'autoupdate deve essere implementato lato app (Kotlin/OkHttp o WorkManager, non dentro i plugin QuickJS e non con la fetch bridge arvioPublicOnly che non segue redirect): gli URL github.com/.../releases/download/... rispondono 302 verso la CDN GitHub, quindi i redirect devono essere seguiti.
2. Prima scarica manifest.json, confronta version/contentHash (o lo sha256 per singolo file già noto/installato), e scarica solo i .js cambiati per le estensioni che l'utente ha effettivamente installato (oppure che ha esplicitamente scelto di aggiornare/installare). Non fare downgrade di version. Non installare automaticamente di nascosto provider nuovi non richiesti.
3. Verifica SEMPRE size e sha256 sui byte scaricati prima di installare; rifiuta file > 5 MiB; accetta solo fileName che matchano ^[A-Za-z0-9_-]+\.js$ e URL su https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/... . In caso di sha256 mismatch (possibile upload concorrente) rileggi manifest.json una volta e riprova.
4. NON usare il sistema @arvio-update firmato ECDSA (questi .js non hanno @arvio-update): implementa l'aggiornamento dei pacchetti locali sostituendo il codice del .js MA conservando l'identità del pacchetto/provider installato, il flag enabled degli scraper e le impostazioni SCRAPER_SETTINGS salvate dall'utente (gli import locali normali partono enabled=false e rifiutano pacchetti byte-identici: non passare da una semplice disinstallazione+installazione che perde stato o riabilita). Verifica la fattibilità leggendo il codice reale di import/staging dei plugin locali in ARVIO.
5. UI e schedulazione: toggle opt-in in Settings → Plugins (es. "Aggiornamento automatico estensioni", spento di default o scelta tua motivata), controllo manuale "Controlla aggiornamenti estensioni" con stato/errore visibile e notifica o riepilogo quando aggiorna qualcosa; job periodico (al massimo ogni 24h, rete non misurata, vincoli batteria rispettati), rispetto dei rate limit GitHub (non chiamare api.github.com più del necessario: preferisci manifest.json sull'asset URL della release con caching ETag).
6. Nessuna dipendenza npm, rispetta stile e architettura del progetto ARVIO, test offline per logica di confronto versioni/hash/allowlist URL e per il caso di pacchetto che viene aggiornato senza perdere enabled/settings. Compila la variante sideload e mostrami i test passati.
```
