# Release automatiche e autoupdate delle estensioni

Questo documento descrive il workflow [`release.yml`](../.github/workflows/release.yml) e il manifest della release `extensions-latest` usato da ARVIO-Local.

## 1. Cosa pubblica il workflow

| Evento | Comportamento |
|---|---|
| Pull request verso `main` | Esegue i test offline, costruisce il bundle e carica l'artefatto Actions `extensions-release-bundle`. **Non pubblica nulla.** |
| Push su `main` o `workflow_dispatch` su `main` | Esegue test e build, poi aggiorna la release rolling con tag fisso **`extensions-latest`**. |

Il job `publish` gira solo su `main`, con `contents: write` e una concurrency serializzata. Il bundle contiene i file `.js`, `manifest.json`, `SHA256SUMS` e `RELEASE_NOTES.md`; le note sono usadas come testo della release, non come asset `.js`.

Ordine di pubblicazione:

1. upload dei `.js` con `--clobber`;
2. confronto degli asset `.js` già presenti sulla release con quelli prodotti e cancellazione con `gh release delete-asset` dei file obsoleti;
3. upload di `SHA256SUMS`;
4. riallineamento del tag se la release esiste già;
5. upload di `manifest.json` per ultimo, così un client legge un manifest solo dopo che i file referenziati sono presenti;
6. aggiornamento di titolo, note e flag *Latest* con `gh release edit`.

## 2. Provider configurati nel builder

`IMPORTABLE_EXTENSIONS` in [`scripts/build-release.mjs`](../scripts/build-release.mjs) contiene sei provider `getStreams`:

| Provider | File | Gruppo | Contratto |
|---|---|---|---|
| StreamingCommunity | `StreamingCommunity.js` | `extensions` | `getStreams` |
| Fprime | `Fprime.js` | `extensions` | `getStreams` |
| AnimeUnity | `AnimeUnity.js` | `extensions` | `getStreams` |
| AnimeSaturn | `AnimeSaturn.js` | `extensions` | `getStreams` |
| IlCorsaroViola | `IlCorsaroViola.js` | `extensions` | `getStreams` |
| NotTorrent | `NotTorrent.js` | `extensions` | `getStreams` |

Dopo il prossimo publish su `main`, la release conterrà **8 asset**:

- `AnimeSaturn.js`;
- `AnimeUnity.js`;
- `Fprime.js`;
- `IlCorsaroViola.js`;
- `NotTorrent.js`;
- `StreamingCommunity.js`;
- `manifest.json`;
- `SHA256SUMS`.

`RELEASE_NOTES.md` è incluso nell'artefatto Actions e usato per le note della release, non caricato come asset separato. I demo di `local-provider/` e il template `provider-template.js` non vengono prodotti. Il cleanup dei vecchi asset `.js` del workflow elimina anche i file obsoleti, compresa l'eventuale vecchia `BingeBang.js`, al prossimo publish.

I link fissi sono:

- release: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/tag/extensions-latest
- manifest: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/manifest.json
- `AnimeSaturn.js`: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/AnimeSaturn.js
- `AnimeUnity.js`: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/AnimeUnity.js
- `Fprime.js`: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/Fprime.js
- `IlCorsaroViola.js`: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/IlCorsaroViola.js
- `NotTorrent.js`: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/NotTorrent.js
- `StreamingCommunity.js`: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/StreamingCommunity.js

Questi link dei nuovi provider diventano operanti solo dopo un publish; questa modifica locale non esegue alcun upload.

## 3. Manifest e compatibilità con ARVIO-Local

Il manifest mantiene **`schemaVersion: 1`**. Ogni voce ha:

- `group: "extensions"`;
- `contract: "getStreams"`;
- `addonId: null`;
- `version` uguale al version intero del manifest;
- `fileName`, `path`, `url`, `sourceUrl`, `size`, `sha256` e un campo informativo `description`.

`contentHash` è calcolato come SHA-256 della concatenazione, per `files` ordinate per `fileName`, delle righe `"<sha256>  <fileName>\n"`. È la stessa formula già accettata dall'app.

Verifiche fatte sul sorgente di `Thecatt6/ARVIO`, branch `ARVIO-Local`:

- `GitHubExtensionRelease.parse` accetta questo manifest; `description` è un campo extra ignorato da Gson;
- il catalogo mostra le voci con `group == "extensions"` e non crea la sezione *Esempi* se non ci sono altri gruppi;
- il client nativo OkHttp segue i redirect consentiti di GitHub e verifica dimensione e SHA-256;
- `updateGitHubExtension` aggiorna **in-place** conservando `repo.id`, `scraper.id`, `enabled`, `autoUpdateLocal` e le `SCRAPER_SETTINGS` salvate;
- se un asset rimosso non ha più una voce corrispondente, `entryFor` fallisce prima del download e l'errore è isolato per repository: non blocca gli aggiornamenti degli altri provider.

Non servono riscritture dell'autoupdate per l'aggiunta di nuovi file. Come verifica aggiuntiva opzionale, si può estendere `GitHubExtensionReleaseTest` con un manifest contenente più voci e il campo `description`.

## 4. Limiti dei nuovi adattatori

- **AnimeUnity** e **AnimeSaturn** usano API pubbliche e player pubblici; i test offline verificano il parsing e il contratto, non la riproduzione live su Android o TV.
- **IlCorsaroViola** usa un endpoint Stremio pubblico di terzi e richiede la build ARVIO-Local con il contratto torrent della PR #5, **P2P torrents** attivo e un TorrServer esterno. Restituisce solo sorgenti torrent convalidate; non implementa BitTorrent o debrid e non accetta `externalUrl`, player o link media HTTP.
- **NotTorrent** è solo un client HTTP dell'endpoint pubblico NoTorrent. Non implementa BitTorrent, debrid o esecuzione di addon Stremio arbitrari e non restituisce redirect, `externalUrl`, paywall o player come media diretti. Un risultato vuoto è quindi possibile anche quando il servizio Stremio risponde.
- FMHY Tracker/feed resta uno strumento di scoperta e verifica delle sorgenti, non una dipendenza runtime di questi provider.

## 5. Migrazione sul dispositivo

La rimozione di BingeBang dal repository e dalla release **non disinstalla automaticamente** una copia già importata sul telefono: va rimossa manualmente da *Settings → Plugins* se non desiderata.

Per i provider esistenti, l'aggiornamento in-place conserva le impostazioni. Per i nuovi provider importare il singolo `.js`, abilitarlo dopo l'import e verificare la categoria **Plugins** nelle integrazioni stream della scheda titolo. Non reimportare byte identici a un pacchetto già installato: ARVIO può rifiutarli come duplicati.
