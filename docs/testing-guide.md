# Guida rapida: provare i 3 provider su ARVIO sideload (quando hai 10 minuti)

Questa guida serve per il **primo test reale** di `BingeBang.js`, `Fprime.js` e `StreamingCommunity.js` sull'app ARVIO-Local (build **sideload**, branch `ARVIO-Local` del repo dell'app).

Da sapere prima: i test offline sul PC verificano logica, crypto, parser, budget e contratto QuickJS, ma dal nostro ambiente cloud **non è possibile riprodurre i flussi HLS reali sui domini dei siti** (filtro di rete verso quei CDN). Il primo vero test sulla rete di casa e nel player lo fai tu sul dispositivo. Le indicazioni su dove vedi i nomi e sul comportamento di aggiornamento sono state verificate direttamente sul codice sorgente dell'app `ARVIO-Local`.

## 1. Preparazione (una volta sola, ~3 minuti)

1. **Usa la build sideload**: dev'essere la build **sideload** (`ARVIO-Local`), non la build Google Play (i plugin locali `.js` esistono solo nella variante sideload).
2. **Scarica solo i 3 file `.js` dalla release `extensions-latest`** — nella release ci sono solo questi 3 `.js`, `manifest.json` e `SHA256SUMS` (**niente più demo né Big Buck Bunny**):
   - https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/BingeBang.js
   - https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/StreamingCommunity.js
   - https://github.com/Thecatt6/ARVIO-Local-Extensions/releases/download/extensions-latest/Fprime.js

   Non usare mai *Source code (zip)* e non rinominare i file. In alternativa puoi anche usare il **catalogo integrato nell'app** (*Settings → Plugins → estensioni da GitHub*): ora elenca solo queste 3 estensioni (non compare più la sezione Esempi).
3. **Importali uno per uno** in *Settings → Plugins → Add repository → Import local file*.
   - Nome che vedi nell'app per ciascun provider: **`BingeBang`**, **`StreamingCommunity`**, **`Fprime`** (l'app usa il nome del file senza `.js`).
4. **Abilitali dopo l'import**: nell'app gli `.js` importati localmente nascono con `enabled = false`. Attiva le voci in *Settings → Plugins* (o "abilita tutti" nella sezione plugin) e controlla che sia acceso anche il **toggle globale dei Plugin**.
5. **Abilita la fonte nella scheda del titolo**: la lista sorgenti chiamata dai `.js` compare solo se l'integrazione **Plugins** (`StreamIntegrationType.PLUGINS`) è abilitata in *Integrazioni stream* della scheda (con `allowedProviderIds` che include i provider plugin). Se non compaiono pur essendo abilitati in Settings → Plugins, controlla questo punto!

## 2. I test da fare (in ordine, ~5 minuti)

| Passo | Dove | Cosa fare | Risultato atteso |
|---|---|---|---|
| A | *Settings → Plugins* | Usa il pulsante **Test** su ciascuno dei 3 provider (l'app prova la fonte con una chiamata di test e mostra i primi risultati o i dettagli diagnostici) | Nessun errore di sintassi/QuickJS. L'app permette a ogni scraper fino a **120 secondi** di timeout. |
| B | Scheda di un film molto comune (*Inception*, TMDB `27205`, oppure *Matrix* TMDB `603`) | Apri la scheda del film e lascia caricare le fonti nella sezione Plugins | Compaiono fonti con i nomi indicati nella tabella qui sotto. Avvia 1–2 flussi diversi e controlla che il video parta e continui dopo i primi 10 secondi. |
| C | Serie che conosci bene **su un episodio che non sia S01E01**, es. *The Boys* (TMDB `76479`) **S02E03** | Richiedi le fonti per S02E03 e avvia una fonte di BingeBang/Fprime/StreamingCommunity che riesci a riconoscere | La puntata riprodotta è **S02E03**, non la puntata 1. BingeBang controlla che la pagina dichiari la stagione/episodio giusti prima di risolvere i server. |
| D | Impostazioni e cambio opzioni | In *Settings → Plugins* apri le impostazioni della singola voce e cambia un'opzione (es. `maxServers` a `3` o `deep_check`) | Le impostazioni vengono salvate (`SCRAPER_SETTINGS`) e passate a `SCRAPER_SETTINGS` nel motore JS al prossimo run; ricordati di riabilitare tutto come prima dopo i test. |

### Quale nome devi vedere sulla riga della fonte

Nell'app il `title` restituito dal provider diventa `source` della sorgente (**il nome principale scritto sulla riga della fonte**), mentre il badge dell'addon/provider riporta il nome del plugin in Settings (`BingeBang`, `Fprime`, `StreamingCommunity`). La `quality` che restituiamo va nel badge qualità (`2160p`, `1080p`, `720p`, `480p` oppure `Auto`), non dentro il nome della fonte.

| Provider | Nome principale sulla riga della fonte (`title` / `source`) | Cosa NON deve comparire |
|---|---|---|
| **BingeBang** | **Solo** queste 10 label esatte, con queste maiuscole: **`Sirius`, `Markab`, `Yildun`, `Vega`, `Canopus`, `Regulus`, `Wezen`, `Mira`, `Botein`, `Aldebaran`**. Non è detto che su ogni film il sito ne offra tutti e 10, ma solo quelli tra questi 10 che BingeBang realmente restituisce e risolve. | Nessun `BingeBang · Sirius` né prefissi del genere (`title` = `name` = label secca); nessun server extra del sito (`Fomalhaut`, ecc.); nessun `sirius`/`vega` con lettere minuscole diverse; nessun `Server 1` inventato. |
| **Fprime** | **Solo** `Aurora` e/o `Astra` (`title` = `name` = label). | Nessun `Artemis` o altre label non richieste, nessun link a pagine HTML. |
| **StreamingCommunity** | Fonti del sito con nome `StreamingCommunity · ITA` (oppure `StreamingCommunity · Sub ITA` / `· ENG` a seconda dei tag audio/lingua impostati; se il sito la marca come CAM il prefisso contiene `StreamingCommunity CAM` e la qualità mostrata è `CAM`). Se l'opzione `includeVixSrc` è attiva (default `true`) possono comparire anche righe `VixSrc · ITA` (o tag lingua corrispondente). | Nessun `VixSrc` se metti `includeVixSrc = false`. Nota: StreamingCommunity non usa codename stellari — le 10 label stellari riguardano BingeBang! |

## 3. Impostazioni disponibili per provider (`Settings → Plugins → impostazioni della voce`)

- **BingeBang** (3 impostazioni)
  - `baseUrl` (`text`, default vuoto): origine manuale, es. `https://bingebang.sx`. Vuoto = rilevamento automatico tramite gateway/domini ufficiali (`bingebang.club` → fallback `bingebang.sx`). Utile se cambia il dominio principale.
  - `maxServers` (`integer`, default `10`, ammessi `1`–`10`): quante delle 10 label richieste restituire al massimo (in ordine `Sirius`, `Markab`, `Yildun`, `Vega`, `Canopus`, `Regulus`, `Wezen`, `Mira`, `Botein`, `Aldebaran`). Il filtro sulle 10 label avviene **prima** del taglio per numero, quindi con `maxServers` a `10` nessun server non richiesto "ruba" uno slot a una delle 10 label!
  - `deep_check` (`boolean`, default `true`): oltre a controllare **sempre** gli URL `.txt` (che possono nascondere HTML/iframe), verifica via HTTP che anche i normali URL HLS risolvano una playlist `#EXTM3U` provando in ordine tre `Referer` (`<base>/`, URL pagina `/play/`, origine del CDN) e **passa al player gli `headers` della variante che ha funzionato**. Gli MP4 progressivi (es. `Wezen` quando è MP4) non vengono sondati né rovinati. Se `quality` non era nota dal sito (`Auto`) e nella playlist provata c'è una `RESOLUTION=` valida, la usa per riempire `quality` (altrimenti resta `Auto`, mai inventata).

- **Fprime** (3 impostazioni)
  - `aurora` (`boolean`, default `true`), `astra` (`boolean`, default `true`): attiva/disattiva i due soli server restituiti.
  - `deep_check` (`boolean`, default `true`): il master `.m3u8` viene controllato **sempre** con `Referer`/`Origin` corretti (anche con `deep_check` su `false`). Con `deep_check` attivo controlla anche la variante e i primi 32 byte del primo segmento (`Range: bytes=0-31`) con una policy tollerante ai guasti temporanei:
    - **blocca** solo se i byte mostrano chiaramente HTML/pagine di errore o non-playlist spacciate per m3u8, oppure errori bloccanti netti (`401`, `403`, `404` sul segmento/variante);
    - **non penalizza / non blocca** i timeout di rete, status `0` (errore OkHttp/timeout del bridge) o errori `5xx`/`429` sul segmento (che possono dipendere da rate-limit momentaneo ma non significano che ExoPlayer non riuscirà a leggerli con gli header passati).

- **StreamingCommunity** (3 impostazioni, invariato rispetto alla Fase 1)
  - `language` (`choice`, `it` o `en`, default `it`), `includeVixSrc` (`boolean`, default `true` — mettilo `false` se non vuoi le fonti extra VixSrc), `baseUrl` (`text`, opzionale se cambia dominio).

## 4. Aggiornamento dall'app dopo il merge (invece di reimportare a mano!)

Qui attenzione perché nella fase di test cambiano gli hash:

- Dopo il merge su `main` e la pubblicazione, **`BingeBang.js` e `Fprime.js` hanno uno `sha256` diverso** dalla versione che hai importato prima. **`StreamingCommunity.js` non è cambiato** e ha lo stesso identico `sha256`.
- Se importi di nuovo **lo stesso identico file** con *Import local file*, l'app lo **rifiuta** (`Plugin already imported; use Check for updates`). Se importi invece il **nuovo `.js`** con *Import local file* creeresti un **secondo provider** (`id` `local-<nuovoSha>` diverso dal vecchio `local-<vecchioSha>`) che **parte disabilitato (`enabled=false`)**!
- Quindi, **se hai già installato i 3 provider sul dispositivo**, il modo giusto per aggiornarli senza perdere nulla è:
  1. *Settings → Plugins* → sulla voce **BingeBang** premi **Check for updates** (idem su **Fprime**), oppure abilita il **toggle auto-update** di quella voce locale.
  2. L'aggiornamento della release (`updateGitHubExtension` nell'app) aggiorna **in-place**:
     - conserva `repo.id` (quindi non cambia `local-<sha256 iniziale>` e non salta neanche l'ID `plugin_repo:<id>` nelle integrazioni della scheda), conserva `scraper.id`, **non crea doppioni**;
     - conserva `enabled` (se BingeBang era abilitato resta abilitato), `enabled` del repo, `autoUpdateLocal` e il nome che avevi;
     - conserva **tutte le `SCRAPER_SETTINGS` salvate** (perché sono indicizzate per `scraper.id` e non vengono toccate dal commit dell'aggiornamento).
  3. In più l'autoupdate controlla `version` crescente: il merge su `main` aumenta il conteggio commit, quindi non viene scambiato per un downgrade. Per i file importati manualmente come `BingeBang.js`, `Fprime.js` e `StreamingCommunity.js` l'aggiornamento dalla release funziona lo stesso (`canUseGitHubRelease` li riconosce grazie al nome file).
- Se proprio vuoi importare manualmente il nuovo `.js` (non consigliato se avevi già impostato opzioni): prima **rimuovi** il vecchio BingeBang/Fprime da Settings → Plugins, poi importa il nuovo `.js`, poi riabilitalo e reimposta le sue opzioni.
- I 4 **vecchi demo** (`demo-big-buck-bunny.js`, `demo-local-addon.js`, `demo-media-formats.js`, `provider-configurable.js`):
  - se non li hai installati, **non li vedi più** nel catalogo GitHub dell'app e non puoi più scaricarli dagli asset della release (il workflow li cancella dall'asset list della release rolling);
  - se li avevi installati, **non spariscono dal tuo telefono da soli** e **non bloccano** gli aggiornamenti dei 3 provider (l'app non riesce a trovarli nel nuovo manifest ma interrompe solo quel singolo controllo, prima ancora di fare download di rete). Puoi rimuoverli quando vuoi da *Settings → Plugins*.

## 5. Troubleshooting rapido e cosa riferire

| Sintomo | Cosa controllare prima |
|---|---|
| Nessuna fonte appare sulla scheda del film, ma i 3 provider sono in *Settings → Plugins* | Sono **abilitati** (`enabled`)? Toggle globale **Plugin** acceso? Integrazione **Plugins** attiva nell'elenco integrazioni della scheda? |
| Il Test in Settings → Plugins va in errore subito | Hai importato il `.js` giusto (non `manifest.json` o lo zip)? Stai usando la build **sideload**? |
| BingeBang mostra meno di 10 label | Normale: mostra solo quelle che BingeBang restituisce davvero per quel film e che passano i controlli (e rispetta il tuo `maxServers` se < 10). Se vuoi vedere tutte quelle disponibili tieni `maxServers` a `10`. |
| BingeBang mostra pochissimo (`0` risultati) su più titoli | Prova `deep_check` su `false` **solo per diagnostica** (gli URL `.txt` restano sempre controllati): se così compaiono ma non partono, i CDN stavano rifiutando gli header o il `Referer`; se non compaiono neanche, controlla il messaggio `[BingeBang]`: `Cloudflare/Turnstile` indica un controllo anti-bot (il provider non lo aggira e prova un altro candidato `/play` se disponibile), `No matching title found` indica un problema di metadati/ricerca, `No exact requested server label matched; received: ...` indica che il sito ha restituito label diverse da quelle richieste. Se il browser mostra un CAPTCHA, prova senza VPN/proxy o da un'altra rete; non è possibile bypassarlo dal provider. |
| Fprime non mostra `Aurora`/`Astra` | Prova `deep_check = false` per isolare il test: ricorda che il master `#EXTM3U` viene controllato comunque, quindi se non compare nemmeno così il problema è a monte (API/HTML risposta del sito, server disattivato con i toggle `aurora`/`astra`, ecc.). |

Se devi riferire un problema (qui o a un altro agent), scrivi:
1. Nome del provider in Settings (`BingeBang` / `Fprime` / `StreamingCommunity`), film o serie (**TMDB ID**), tipo (`movie` o `tv`) e **stagione/episodio** esatti.
2. Quale label/server volevi (es. `Sirius` o `Aurora`) e se il problema era *non compare* o *compare ma il video non parte* (messaggio/codice player).
3. Che valori avevi su `maxServers` e `deep_check` (o `aurora`/`astra` per Fprime), e se hai usato il `.js` preso da quale URL (o catalogo GitHub in-app). Niente token/cookie privati: non incollare credenziali di sessione.
