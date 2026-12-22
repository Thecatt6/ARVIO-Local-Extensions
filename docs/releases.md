# Release automatiche e autoupdate delle estensioni

Questo documento descrive il workflow [`release.yml`](../.github/workflows/release.yml) e come l'app ARVIO-Local usa il manifest della release `extensions-latest`.

## 1. Cosa pubblica il workflow

| Evento | Comportamento |
|---|---|
| Pull request verso `main` | Esegue i test offline, costruisce il bundle e carica l'artefatto Actions `extensions-release-bundle`. **Non pubblica nulla.** |
| Push su `main` o `workflow_dispatch` su `main` | Esegue test e build, poi aggiorna la release rolling con tag fisso **`extensions-latest`**. |

Il job `publish` gira solo su `main`, con `contents: write` e una concurrency serializzata. Il bundle contiene i file `.js`, `manifest.json`, `SHA256SUMS` e `RELEASE_NOTES.md`; le note restano nell'artefatto Actions e nella release, non come asset `.js`.

Ordine di pubblicazione:

1. upload dei `.js` con `--clobber`;
2. confronto degli asset `.js` già presenti sulla release con quelli prodotti e cancellazione con `gh release delete-asset` dei file obsoleti;
3. upload di `SHA256SUMS`;
4. riallineamento del tag se la release esiste già;
5. upload di `manifest.json` per ultimo, così un client legge un manifest solo dopo che i file referenziati sono presenti;
6. aggiornamento di titolo, note e flag *Latest* con `gh release edit`.

## 2. Contenuto della release dopo la rimozione di BingeBang

`IMPORTABLE_EXTENSIONS` in [`scripts/build-release.mjs`](../scripts/build-release.mjs) contiene solo:

| Provider | File | Gruppo | Contratto |
|---|---|---|---|
| StreamingCommunity | `StreamingCommunity.js` | `extensions` | `getStreams` |
| Fprime | `Fprime.js` | `extensions` | `getStreams` |

Dopo il prossimo publish su `main`, la release conterrà **4 asset**:

- `Fprime.js`;
- `StreamingCommunity.js`;
- `manifest.json`;
- `SHA256SUMS`.

`BingeBang.js`, i demo di `local-provider/` e il template `provider-template.js` non vengono più prodotti. Il cleanup dei vecchi asset `.js` del workflow elimina anche `BingeBang.js` dalla release esistente al prossimo publish. I file demo restano nel repository solo per gli sviluppatori e i loro test.

Link fissi:

- release: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/tag/extensions-latest
- manifest: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/manifest.json
- `Fprime.js`: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/Fprime.js
- `StreamingCommunity.js`: https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/StreamingCommunity.js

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
- il client native OkHttp segue i redirect consentiti di GitHub e verifica dimensione e SHA-256;
- `updateGitHubExtension` aggiorna **in-place** conservando `repo.id`, `scraper.id`, `enabled`, `autoUpdateLocal` e le `SCRAPER_SETTINGS` salvate;
- se un asset rimosso non ha più una voce corrispondente, `entryFor` fallisce prima del download e l'errore è isolato per repository: non blocca gli aggiornamenti degli altri provider.

Non servono riscritture dell'autoupdate per questa rimozione. Come verifica aggiuntiva opzionale, si può estendere `GitHubExtensionReleaseTest` con un manifest contenente le due voci rimanenti e il campo `description`.

## 4. Migrazione sul dispositivo

La rimozione dal repository e dalla release **non disinstalla automaticamente** BingeBang da un telefono che lo ha già importato:

1. dopo il publish, in *Settings → Plugins* premi **Check for updates** solo sui provider che vuoi mantenere;
2. rimuovi manualmente **BingeBang** da *Settings → Plugins* se non lo vuoi più;
3. non reimportare `Fprime.js` o `StreamingCommunity.js` per questo specifico cambiamento: i loro byte non sono stati modificati dalla rimozione.

I vecchi demo eventualmente installati non vengono disinstallati d'ufficio; possono essere rimossi manualmente dalla stessa schermata.
