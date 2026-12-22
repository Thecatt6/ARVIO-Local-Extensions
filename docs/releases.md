# Release automatiche su GitHub (minimale) e autoupdate

Questo documento descrive cosa pubblica il workflow [`release.yml`](../.github/workflows/release.yml) sul repository `Thecatt6/ARVIO-Local-Extensions` e come l'autoupdate dell'app ARVIO deve usarlo.

## 1. Cosa fa il workflow

File: `.github/workflows/release.yml` (*Publish extensions release*).

| Evento | Cosa succede |
|---|---|
| Pull request verso `main` | Esegue tutti i test offline, costruisce il bundle `.js` + `manifest.json` e lo carica come artefatto Actions verificabile. **Non pubblica nessuna release.** |
| Push su `main` (merge di una PR) | Esegue test e build, poi aggiorna la release GitHub con tag fisso **`extensions-latest`** (*Latest*). |
| Avvio manuale (*workflow_dispatch*) su `main` | Come il push su `main` (utile da **Actions → Publish extensions release → Run workflow** su `main`). |

Dettagli di pubblicazione:

- Pubblica solo da `refs/heads/main` (`permissions: contents: write` sul solo job `publish`, `contents: read` sul resto) con `concurrency` serializzato su `main` e `cancel-in-progress: false`.
- **Pulisce gli asset obsoleti**: prima di caricare `manifest.json` confronta gli asset `.js` presenti sulla release con quelli prodotti ora e cancella con `gh release delete-asset` i vecchi `.js` non più previsti (così i file demo pubblicati nella prima versione della release spariscono anche dalla pagina Release, non solo da `manifest.json`).
- I 3 file `.js` sono **byte per byte identici** ai file nel repository: nessun header `// @arvio-update` aggiunto e nessuna firma ECDSA apposta sopra.
- Prima vengono caricati i `.js`, poi (dopo la pulizia dei vecchi asset) `SHA256SUMS` e **per ultimo `manifest.json`**, così un client che legge il nuovo manifest trova già caricati tutti gli `.js` che referenzia. Il tag `extensions-latest` viene riallineato al commit di build.

## 2. Quali file ci sono (e quali NO) nella release

La release contiene **esattamente 5 asset** (i 3 `.js` qui sotto, più `manifest.json` e `SHA256SUMS`):

| `id` | `fileName` (asset) | `path` sorgente | `group` | `contract` | Server / contenuto |
|---|---|---|---|---|---|
| `bingebang` | `BingeBang.js` | `extensions/bingebang/BingeBang.js` | `extensions` | `getStreams` | **Solo** le 10 label esatte `Sirius`, `Markab`, `Yildun`, `Vega`, `Canopus`, `Regulus`, `Wezen`, `Mira`, `Botein`, `Aldebaran` (`name` = `title` = label) |
| `streamingcommunity` | `StreamingCommunity.js` | `extensions/streamingcommunity/StreamingCommunity.js` | `extensions` | `getStreams` | StreamingCommunity + VixSrc opzionale (`includeVixSrc`, default `true`) |
| `fprime` | `Fprime.js` | `extensions/fprime/Fprime.js` | `extensions` | `getStreams` | **Solo** `Aurora` e `Astra` su `fprime.at` (`name` = `title` = label) |

**Non vengono più pubblicati nella release** (continuano a esistere in `local-provider/` nel repository solo per sviluppatori/test e possono eventualmente essere scaricati via *Raw* da lì, mai dalla release):
- `demo-big-buck-bunny.js`
- `demo-local-addon.js`
- `demo-media-formats.js`
- `provider-configurable.js`
- `provider-template.js` (template per `build-provider.mjs` con `/*__CONFIG__*/ null`)

Inoltre non sono asset della release `fixtures/`, `*.test.mjs` o i tool Node `.mjs`. Gli archivi `Source code (zip/tar.gz)` in fondo alla pagina di una release sono quelli automatici di GitHub e **non vanno mai importati** in ARVIO.

Garanzia sul codice (`scripts/build-release.mjs`):
- pubblica solo file elencati in `IMPORTABLE_EXTENSIONS` con `path` che inizia per `extensions/`, contratto `getStreams` e senza `@arvio-addon` (`local-provider/` non viene nemmeno scansionato per la release);
- fallisce la build se dentro `extensions/` esiste un `.js` non elencato in `IMPORTABLE_EXTENSIONS` (nessuna estensione nuova entra o resta fuori per sbaglio).

## 3. URL stabili

- Pagina della release: `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/tag/extensions-latest`
- Manifest JSON (indice per l'autoupdate): `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/manifest.json`
- Checksum testuali (`sha256sum -c`): `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/SHA256SUMS`
- Singolo provider (schema fisso `releases/download/extensions-latest/<fileName>`):
  - `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/BingeBang.js`
  - `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/StreamingCommunity.js`
  - `https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/Fprime.js`

Alternative equivalenti (se vuoi metadati GitHub REST o download diretto senza 302 degli asset release):
- REST pubblica (limite anonimo ~60 req/h per IP): `GET https://api.github.com/repos/Thecatt6/ARVIO-Local-Extensions/releases/tags/extensions-latest`.
- Per ogni voce di `manifest.json` esiste anche `sourceUrl` su `raw.githubusercontent.com/<owner>/<repo>/<commit>/<path>`: punta a quel commit esatto, ha gli stessi byte (`sha256` del manifest) e non passa dal redirect della release.

## 4. Formato di `manifest.json` (`schemaVersion: 1`)

Rispetto alla prima versione pubblicata il formato JSON **non rompe la compatibilità**: stessi campi (più l'extra informativo `description`), ma `files` ora contiene solo i 3 file di `extensions/` e quindi `group` vale `"extensions"`, `contract` `"getStreams"` e `addonId` è sempre `null` per tutte e 3 le voci (campi mantenuti per non rompere codice già scritto contro di essi).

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
  "contentHash": "<sha256 esadecimale delle righe 'sha256  fileName\\n' concatenate>",
  "files": [
    {
      "id": "bingebang",
      "name": "BingeBang",
      "group": "extensions",
      "fileName": "BingeBang.js",
      "path": "extensions/bingebang/BingeBang.js",
      "contract": "getStreams",
      "addonId": null,
      "description": "Solo i server Sirius, Markab, Yildun, Vega, Canopus, Regulus, Wezen, Mira, Botein e Aldebaran",
      "version": 123,
      "size": 45365,
      "sha256": "<sha256 esadecimale minuscolo dei byte esatti del file>",
      "url": "https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/BingeBang.js",
      "sourceUrl": "https://raw.githubusercontent.com/Thecatt6/ARVIO-Local-Extensions/0123456789abcdef0123456789abcdef01234567/extensions/bingebang/BingeBang.js"
    }
  ]
}
```

Campi chiave:
- `version`: intero positivo crescente (conteggio commit raggiungibili da `HEAD` su `main`, grazie a `fetch-depth: 0` nel checkout). Non fare downgrade di `version`.
- `commit`: commit esatto dei sorgenti pubblicati. `contentHash`: cambia solo quando cambia davvero il contenuto (SHA-256) di almeno uno dei `.js` pubblicati, non per push che modificano solo README/test.
- `files[]`: solo i 3 provider streaming; `fileName` è il nome con cui il `.js` deve essere scaricato/presente (`BingeBang.js`, `StreamingCommunity.js`, `Fprime.js`).

## 5. Come l'app ARVIO (`ARVIO-Local`) usa questo manifest (verificato sul sorgente)

Sul branch `ARVIO-Local` di `https://github.com/Thecatt6/ARVIO` l'autoupdate della release `Thecatt6/ARVIO-Local-Extensions` **è già implementato**. Punti chiave del codice esistente (verificati leggendo i file dell'app) e cosa devi sapere con la release minimale a 3 file:

- File coinvolti nell'app:
  - `app/src/main/kotlin/com/arflix/tv/core/plugin/GitHubExtensionRelease.kt` — parser/validatore del manifest e regole di matching.
  - `app/src/sideload/kotlin/com/arflix/tv/core/plugin/GitHubExtensionReleaseClient.kt` — client OkHttp nativo per `manifest.json` e `.js`.
  - `app/src/sideload/kotlin/com/arflix/tv/core/plugin/PluginManager.kt` — `listGitHubExtensions`, `installGitHubExtension`, `updateLocalPlugin` → `updateGitHubExtension`, `checkAutomaticLocalUpdates`.
  - `app/src/main/kotlin/com/arflix/tv/ui/screens/plugin/ExtensionCatalogDialog.kt` — il catalogo che legge `manifest.files`.

- **Compatibilità del manifest con il parser già scritto**:
  - `schemaVersion: 1`, `repository: "Thecatt6/ARVIO-Local-Extensions"`, `tag: "extensions-latest"` → validi.
  - `files` con 3 voci (`1..64` ammesse da `require`), `id` diversi e `fileName` diversi → valido.
  - Tutte hanno `group == "extensions"` (ammesso: `require(f.group in setOf("extensions", "local-provider"))`), `contract == "getStreams"`, `addonId == null` (`contract` e `addonId` coerenti con la regola dell'app e con il plugin installato, che non è un addon `handleResource`).
  - `version` è lo stesso intero positivo (`version` del manifest, che cresce a ogni merge su `main` perché è il conteggio dei commit) sia in `manifest.version` sia in ogni `entry.version`.
  - `contentHash` segue la formula identica a quella che l'app ricalcola (`sha256` esadecimale dei byte UTF-8 di `"<sha256>  <fileName>\n"` per ogni voce ordinata per `fileName`).
  - Il nuovo campo `description` dentro ogni voce di `files` viene **ignorato senza errori** da Gson (`data class Entry` non elenca `description`, ma Gson non fallisce per i campi extra). Non cambia `schemaVersion`.
- **Catalogo senza demo e senza sezione "Esempi"**:
  - `ExtensionCatalogDialog` mostra `manifest().files` senza hardcodare nomi; ordina prima `group == "extensions"` e stampa l'intestazione "Esempi" (`plugin_catalog_examples`) **solo** se esiste almeno una voce con `group != "extensions"`.
  - Dopo la pubblicazione della release minimale il catalogo mostrerà **solo 3 voci** sotto il gruppo Estensioni: `BingeBang`, `Fprime`, `StreamingCommunity` (titolo = `fileName` senza `.js`), e la sezione Esempi non apparirà più.
  - Nell'app i nuovi `.js` installati dal catalogo o importati a mano nascono disabilitati (`enabled = false`): l'utente li abilita in Settings → Plugins.
- **Download, redirect e verifiche lato app (già corretti nel codice attuale)**:
  - Il client `GitHubExtensionReleaseClient` usa OkHttp nativo con `Cache-Control: no-cache`, timeout di chiamata 25s, `callTimeout` gestito fuori dal bridge plugin (`arvioPublicOnly` **non** viene usato per scaricare dalla release: è solo per le richieste pubbliche HTTPS dei provider dentro QuickJS).
  - Segue fino a 5 redirect manualmente solo verso host HTTPS sulla porta 443 `release-assets.githubusercontent.com` e `objects.githubusercontent.com` (`allowedRedirect`), quindi i **302 di `github.com/.../releases/download/...` funzionano già**.
  - Verifica sempre `bytes.size == entry.size` e `sha256(bytes) == entry.sha256` (`verifyPackage`) prima di installare; in caso di mismatch sulla release rolling rifà una volta fetch del manifest e ritenta (in `updateGitHubExtension`).
  - `contentHash` / `sha256` / `size` nel manifest e `SHA256SUMS` pubblicato sono quindi sufficienti: non serve aggiungere `@arvio-update` ECDSA ai `.js` (`entryFor`/`updateGitHubExtension` richiedono anzi che questi `.js` restino senza publisher ECDSA `localUpdate`).

## 6. Cambio di `sha256`/`local-<sha256>` e cosa succede ai demo (da sapere / da girare all'altro agent)

### Cosa cambia dopo il merge su `main`

- **`StreamingCommunity.js` non è stato modificato** in questa PR: il suo contenuto e quindi il suo `sha256` restano identici alla release precedente. Neanche i suoi installati verranno riscritti (in `updateGitHubExtension`, se `entry.sha256 == previous.localCodeGeneration` non scarica e non aggiorna il codice).
- **`BingeBang.js` e `Fprime.js` cambiano contenuto** → avranno **nuovo `sha256`**. Conseguenze precise nell'app:
  - Un **nuovo import manuale da file** crea un repo con `id = "local-<sha256 nuovo>"` e `url = "local-plugin:<sha256 nuovo>"` (ed `enabled = false` sugli scraper); per di più reimportare **lo stesso identico file** viene rifiutato con `Plugin already imported; use Check for updates`.
  - L'**aggiornamento tramite release** (`updateLocalPlugin` → `updateGitHubExtension`, usato sia da **Check for updates** manuale sia dall'auto-update per singola repo) invece **aggiorna in-place**:
    - passa `old.id` a `prepareLocalPackage(entry.fileName, bytes, old.id)` → `repo.id` resta `local-<vecchioSha>` (non cambia, quindi nemmeno l'ID `plugin_repo:<repoId>` usato dal filtro *Integrazioni → PLUGINS* cambia!) e `scraper.id` resta `<old.id>:provider` (e quindi resta valida la chiave delle impostazioni salvate `SCRAPER_SETTINGS` in `scraper_settings` dentro `PluginDataStore`, che `commitLocalUpdate` non cancella né modifica!).
    - non crea duplicati: `require(scraper.id == previous.id ...)` e `mergeUpdatedScrapers` controllano che l'insieme degli ID provider non cambi; l'unico scraper viene sostituito nello stesso slot.
    - conserva `enabled` del repo e di ogni scraper (`mergeUpdatedScrapers` imposta `enabled = old.enabled && it.manifestEnabled`, e per i `.js` singoli `manifestEnabled` è `true`), conserva `autoUpdateLocal` e il nome mostrato del provider (`scraper.copy(name = previous.name)`), così `maxServers = 10` default non azzera impostazioni salvate dall'utente (`PluginSettingsSchema.effective` parte da `saved` e conserva i valori salvati validi, tipo un `maxServers = 8` messo prima; il nuovo default `10` vale per chi non aveva impostazioni salvate).
  - `entryFor` richiede `version` nuova `>=` della precedente (`githubReleaseVersion`) e, se uguale alla versione già registrata, che il `sha256` sia quello registrato. Poiché il merge su `main` aumenta il conteggio commit (`version`), i vecchi client installati che hanno già provato la release precedente vedranno una `version` più alta e accetteranno l'aggiornamento.
  - Per gli `.js` importati a mano ma mai legati al manifest, `entryFor` usa `repo.localSourceFilename` (es. `BingeBang.js`, `Fprime.js`, `StreamingCommunity.js`); anche se mancasse (`localSourceFilename == null`) usa `repo.name + ".js"` → funziona comunque se il nome repo è quello del file importato, e `canUseGitHubRelease` richiede un singolo scraper `id == "$id:provider"`, `filename == "provider.js"` e `name == repo.name`: tutto vero per i nostri 3 file importati singolarmente. Quando l'utente attiva il toggle auto-update su una di queste repo manuali, `setLocalAutoUpdate` esegue subito `updateLocalPlugin(repoId)` per legarla a `githubReleaseId`/`githubReleaseVersion`.

### Cosa fare per provare l'aggiornamento su un dispositivo che ha già la versione vecchia

1. Fai il merge della PR su `main` e aspetta che il workflow *Publish extensions release* finisca (job `publish` verde). Verifica che sulla pagina `extensions-latest` ci siano **solo 5 asset**: `BingeBang.js`, `StreamingCommunity.js`, `Fprime.js`, `manifest.json`, `SHA256SUMS` (i 4 vecchi `.js` `local-provider/*` saranno stati cancellati dal workflow).
2. Nell'app (sul branch `ARVIO-Local` compilato) in *Settings → Plugins* su **BingeBang** e **Fprime**: premi **Check for updates** sulla voce (o abilita il toggle di auto-update della voce). Non reimportare i nuovi `.js` con *Import local file* sopra quelli vecchi (creerebbe duplicati disabilitati o rifiuti per hash).
3. Controlla che:
   - BingeBang e Fprime siano **ancora abilitati** come prima e senza doppioni;
   - le impostazioni salvate (`deep_check`, `maxServers`, `baseUrl`, `aurora`, `astra`, ecc.) siano rimaste;
   - nell'apertura di un film le fonti mostrino ora `Sirius`... (BingeBang) e `Aurora`/`Astra` (Fprime).
4. I **vecchi demo** pubblicati prima (`demo-big-buck-bunny.js`, `demo-local-addon.js`, `demo-media-formats.js`, `provider-configurable.js`):
   - non sono più nel manifest e non sono più asset scaricabili dalla release (`github.com/.../releases/download/extensions-latest/<demo>.js` → 404);
   - se erano installati sul telefono, l'app **non li disinstalla da sola** e l'autoupdate non li rompe per gli altri: `entryFor` solleva `"No matching GitHub release asset"` **prima** di chiamare `download`, quindi **nessun 404 scaricato in loop** e, in `checkAutomaticLocalUpdates`, l'eccezione è gestita per singola repo (`.onFailure` → solo un `Log.w`) senza bloccare gli aggiornamenti di BingeBang, StreamingCommunity o Fprime;
   - se li vuoi togliere dal telefono li rimuovi a mano da *Settings → Plugins*. Se non li avevi installati, semplicemente non ti compariranno più nel catalogo.

### Messaggio breve da girare all'agent che lavora su `Thecatt6/ARVIO` (solo se vuoi far verificare/aggiungere un test di regressione)

Non servono riscritture dell'autoupdate: sul branch `ARVIO-Local` il codice in `GitHubExtensionRelease.kt`, `GitHubExtensionReleaseClient.kt` e `PluginManager.updateGitHubExtension` è già compatibile con la nuova release minimale (`schemaVersion` resta `1`, `group` sempre `"extensions"`, `contract` `"getStreams"`, `addonId` sempre `null`, `contentHash` invariato come formula, `version` crescente; il nuovo campo `description` in `files[]` è ignorato da Gson senza errori). La release `extensions-latest` pubblica ora **solo 3 `.js`** (`BingeBang.js`, `StreamingCommunity.js`, `Fprime.js`) più `manifest.json` e `SHA256SUMS`, e il workflow cancella dalla release i vecchi asset `.js` non più prodotti. Quindi nel catalogo compariranno solo quei 3 file (niente sezione Esempi). L'autoupdate in-place già preserva `repo.id`, `scraper.id`, `enabled`, `autoUpdateLocal` e le `SCRAPER_SETTINGS` (chiavi in `scraper_settings` non toccate da `commitLocalUpdate`), così il cambio di `sha256` di BingeBang e Fprime non cambia il `repo.id` né crea duplicati. `StreamingCommunity.js` ha invece `sha256` invariato. I demo eventualmente già installati non sono più presenti nel manifest né negli asset: `entryFor` fallisce prima del download e l'errore è isolato per-repo senza bloccare gli altri aggiornamenti. Puoi solo aggiungere, se vuoi, un test unitario offline in `GitHubExtensionReleaseTest` con un manifest che contiene solo quelle 3 voci (`description` extra inclusa nel JSON grezzo) per assicurarti che `parse` passi e che un import di `BingeBang.js`/`Fprime.js` aggiornato con nuovo `sha256` passi per `updateGitHubExtension` mantenendo `id`, `enabled` e settings.
