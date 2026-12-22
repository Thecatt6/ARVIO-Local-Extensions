# Guida rapida: provare i 2 provider su ARVIO sideload

Questa guida serve per il **primo test reale** di `Fprime.js` e `StreamingCommunity.js` sull'app ARVIO-Local (build **sideload**, branch `ARVIO-Local` del repository dell'app).

I test offline sul PC verificano logica, parser, budget e contratto QuickJS; dal nostro ambiente cloud non è possibile riprodurre i flussi HLS reali sui domini dei siti. Il primo test sulla rete di casa e nel player lo fai tu sul dispositivo.

## 1. Preparazione

1. Usa la build **sideload** (`ARVIO-Local`), non la build Google Play: i plugin locali `.js` esistono solo nella variante sideload.
2. Scarica solo questi due file `.js` dalla release `extensions-latest`:
   - https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/StreamingCommunity.js
   - https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/Fprime.js

   Dopo il prossimo publish, nella release ci saranno questi due `.js`, più `manifest.json` e `SHA256SUMS`: **niente demo né Big Buck Bunny**. Non usare *Source code (zip)* e non rinominare i file.
3. In alternativa usa il **catalogo integrato nell'app** (*Settings → Plugins → estensioni da GitHub*): dopo la pubblicazione elencherà solo i due provider rimasti.
4. Importa i file uno per uno in *Settings → Plugins → Add repository → Import local file*.
   - Nomi visibili nell'app: **`StreamingCommunity`** e **`Fprime`** (l'app usa il nome del file senza `.js`).
5. Abilita i provider dopo l'import: gli `.js` importati localmente partono con `enabled = false`. Attiva le voci in *Settings → Plugins* e controlla anche il **toggle globale dei Plugin**.
6. Abilita la categoria **Plugins** nelle integrazioni delle sorgenti della scheda titolo. Senza `StreamIntegrationType.PLUGINS` e con `allowedProviderIds` che include i provider plugin, i risultati non appariranno nella schermata dettagli.

## 2. Test da fare

| Passo | Dove | Cosa fare | Risultato atteso |
|---|---|---|---|
| A | *Settings → Plugins* | Usa il pulsante **Test** su ciascuno dei due provider. L'app esegue una chiamata di prova e mostra risultati o dettagli diagnostici. | Nessun errore di sintassi/QuickJS. L'app consente a ogni scraper fino a **120 secondi** di timeout. |
| B | Scheda di un film comune, per esempio *Inception* (TMDB `27205`) o *Matrix* (TMDB `603`) | Apri la scheda e lascia caricare le fonti nella sezione Plugins. | Compaiono fonti con i nomi indicati sotto. Avvia 1–2 flussi e controlla che il video parta e continui dopo i primi 10 secondi. |
| C | Una serie su un episodio diverso da S01E01, per esempio *The Boys* (TMDB `76479`) **S02E03**, se disponibile | Richiedi le fonti per S02E03 e avvia una fonte Fprime o StreamingCommunity. | La puntata riprodotta è **S02E03**, non la puntata 1. |
| D | Impostazioni di un provider | Modifica per esempio `deep_check`, `aurora`/`astra` per Fprime oppure `language`/`includeVixSrc` per StreamingCommunity. | Le impostazioni vengono salvate e passate come `SCRAPER_SETTINGS` al prossimo run. |

### Quali nomi devi vedere

Nell'app il `title` restituito dal provider diventa `source` della sorgente (il nome principale sulla riga della fonte), mentre il badge del provider riporta il nome del plugin in Settings. La `quality` va nel badge qualità (`2160p`, `1080p`, `720p`, `480p`, `CAM` oppure `Auto`).

| Provider | Nome principale sulla riga della fonte (`title` / `source`) | Cosa non deve comparire |
|---|---|---|
| **Fprime** | Solo `Aurora` e/o `Astra` (`title` = `name` = label). | Nessun `Artemis` o altra label non richiesta, nessun link a pagine HTML. |
| **StreamingCommunity** | Fonti con nome `StreamingCommunity · ITA`, oppure `StreamingCommunity · Sub ITA` / `· ENG` secondo i tag audio/subtitle; se il sito marca il contenuto CAM il prefisso contiene `StreamingCommunity CAM`. Con `includeVixSrc = true` possono comparire anche righe `VixSrc · ITA` o altri tag lingua. | Nessun `VixSrc` se `includeVixSrc = false`; nessun link a pagine HTML o player iframe. |

## 3. Impostazioni disponibili

### Fprime

- `aurora` (`boolean`, default `true`) e `astra` (`boolean`, default `true`): attivano o disattivano i due soli server restituiti.
- `deep_check` (`boolean`, default `true`): il master `.m3u8` viene controllato **sempre** con i `Referer`/`Origin` corretti, anche con `deep_check = false`. Con il controllo attivo vengono verificati anche la variante e i primi byte del primo segmento.
  - **Blocca** contenuti chiaramente HTML/non-playlist, playlist travestita da segmento o status netti `401`/`403`/`404`.
  - **Non penalizza** timeout/errori di rete (`status` 0), `429` o `5xx` sul controllo del segmento/variante.

### StreamingCommunity

- `language` (`choice`, `it` o `en`, default `it`).
- `includeVixSrc` (`boolean`, default `true`): se `false`, elimina le fonti extra VixSrc.
- `baseUrl` (`text`, opzionale): utile se cambia il dominio del sito.

## 4. Aggiornamento dall'app

La rimozione di un provider dalla release **non disinstalla automaticamente** una copia già installata sul telefono: va rimossa manualmente da *Settings → Plugins*.

Per i due provider rimasti, la rimozione non modifica i file `.js`; non serve quindi reimportarli per questo motivo. Se aggiorni da una versione precedente, usa **Settings → Plugins → Check for updates** sulla voce (o il toggle auto-update) invece di importare di nuovo il file sopra la vecchia installazione: l'aggiornamento in-place conserva `repo.id`, `scraper.id`, `enabled`, `autoUpdateLocal` e le `SCRAPER_SETTINGS` salvate.

L'import manuale di byte identici a un pacchetto già installato viene rifiutato da ARVIO. Se importi un file modificato senza aggiornare in-place, può creare un secondo provider disabilitato: in quel caso rimuovi prima la vecchia installazione e riabilita il nuovo provider.

## 5. Troubleshooting rapido

| Sintomo | Cosa controllare |
|---|---|
| Nessuna fonte appare nella scheda, ma i provider sono in *Settings → Plugins* | Sono abilitati (`enabled`)? Toggle globale **Plugin** acceso? Integrazione **Plugins** attiva nella scheda? |
| Il Test va in errore subito | Hai importato il `.js` giusto, non `manifest.json` o lo ZIP? Stai usando la build sideload? |
| Fprime non mostra `Aurora`/`Astra` | Prova `deep_check = false` per isolare il test. Il master `#EXTM3U` viene controllato comunque; se non compare nemmeno così, il problema è a monte (risposta del sito, server disattivati o rete). |
| StreamingCommunity non mostra fonti | Controlla `language`, `includeVixSrc` e `baseUrl`; prova il Test nella schermata Plugins e verifica che la categoria Plugins sia attiva nella scheda. |

Se devi riferire un problema, scrivi:

1. provider (`Fprime` o `StreamingCommunity`), film/serie con **TMDB ID**, tipo e, per le serie, stagione/episodio esatti;
2. label server attesa e se il problema è *non compare* oppure *compare ma il video non parte*;
3. valori delle impostazioni e origine del file `.js` (release o catalogo GitHub in-app).

**Non incollare token, cookie o credenziali di sessione.**
