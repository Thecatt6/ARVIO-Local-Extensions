# StreamingCommunity per ARVIO-Local (`getStreams`)

Provider JavaScript **autonomo in un singolo file** ([`StreamingCommunity.js`](StreamingCommunity.js)) per trovare sorgenti video **direttamente nella schermata di dettaglio** di ARVIO-Local per film e serie già presenti nell'app.

Espone il contratto `getStreams(tmdbId, mediaType, season, episode)` (esportato sia su `module.exports.getStreams` sia su `globalThis.getStreams`):
- **non** usa `// @arvio-addon` e **non** implementa `handleResource` (nessun catalogo proprio);
- `mediaType` accetta `movie` e `tv` (`series`/`show` → `tv`), per le serie con `season` ed `episode`;
- restituisce sempre un array di `{ url, title, quality, headers }` con playlist HLS `.m3u8` dirette, **mai** URL `/embed/`, `/watch/` o `/play/` HTML.

## Installazione nell'app (build sideload)

Richiede **ARVIO build sideload**: la **build Google Play non dispone dell'importazione di file locali `.js`**.

1. Scarica **solo il file [`StreamingCommunity.js`](StreamingCommunity.js)** (*Raw* / *Download raw file* su GitHub). Non rinominarlo se vuoi che nell'app e nelle sorgenti il provider si chiami `StreamingCommunity` (ARVIO usa il nome del file senza `.js` come nome dello scraper per gli import `.js` singoli).
2. Nell'app apri **Settings → Plugins → Add repository → Import local file** e seleziona `StreamingCommunity.js`.
   - Non importare lo ZIP intero del repository GitHub, la cartella `fixtures/` o i file `.test.mjs`. I limiti generali degli archivi ARVIO restano **5 MiB**, **64** entry, **32** provider (l'import diretto di un singolo `.js` li soddisfa ampiamente).
   - Ogni provider di questa repository è indipendente: puoi importare `StreamingCommunity.js` da solo o insieme a `Fprime.js`.
3. **Abilitalo dopo l'import**: gli script importati localmente partono con `enabled = false`. In **Settings → Plugins** abilita lo scraper `StreamingCommunity` (o *attiva tutti gli scraper del repository*), e controlla che il toggle generale dei Plugin sia attivo.
4. Per la **schermata dettagli** controlla inoltre che l'integrazione **Plugins** sia attiva nelle integrazioni delle sorgenti (dove le voci locali sono identificate come `plugin_repo:...`): così ARVIO invocherà `getStreams` per film (`mediaType = "movie"`) ed episodi TV (`mediaType = "tv"`, con stagione ed episodio) e aggiungerà i flussi trovati nella lista sorgenti della scheda.
5. Il pulsante **Test** in **Settings → Plugins** chiama `getStreams("603", "movie", null, null)` (The Matrix, film TMDB 603): utile per un controllo rapido dell'estensione senza creare un episodio di test manuale.

### Aggiornamenti manuali

Lo script non usa `// @arvio-update`. ARVIO identifica un pacchetto locale col suo SHA-256 e rifiuta l'importazione di un file con gli stessi byte già importati. Per passare a una nuova versione modificata rimuovi prima la vecchia installazione locale dall'app, importa il nuovo file e riabilitalo (riparte con `enabled=false`).

## Come funziona: due canali complementari

Le richieste HTTP del sito usano cookie di sessione gestiti solo in memoria durante la singola chiamata, un budget complessivo di ~45 secondi (ARVIO interrompe comunque il plugin dopo 60 secondi con `withTimeout`) e **nessuna esecuzione di codice ricevuto dalla rete** (`masterPlaylist` e `data-page` vengono letti come testo con regex/`JSON.parse`).

### 1. Percorso nativo StreamingCommunity (eseguito per primo)

È il percorso principale che restituisce risultati etichettati **`StreamingCommunity · ...`** (oppure **`StreamingCommunity CAM · ...`** con `quality: "CAM"` quando il titolo su StreamingCommunity è marcato CAM/TS/CINEMA nei metadati).

1. **Dominio del sito** (che ruota spesso):
   - se imposti `baseUrl` nelle impostazioni del provider, viene usato **solo** quell'origine (es. `https://tuodominio.example`);
   - altrimenti prova `direct.streamingcommunity` letto al momento via HTTPS da `https://raw.githubusercontent.com/Stream4me/addon/master/channels.json` (accettato solo se il nome di dominio contiene `streamingcommunity`) e i domini di riserva `https://streamingcommunityz.gratis` e `https://streamingcommunityz.mov` (quelli risultavano coerenti con il dominio pubblico attivo in fase di ricerca a dicembre 2026).
2. **Titolo da cercare**: TMDB API in `it-IT` (o `en-US` se imposti `language = en`) con `TMDB_API_KEY` fornita dal runtime (se presente, non vuota e non placeholder), inviata **solo** ad `api.themoviedb.org`. Se la chiave manca o la chiamata non riesce, legge il titolo e l'anno dalla pagina pubblica HTML di `www.themoviedb.org`.
3. **Ricerca e corrispondenza esatta**:
   - `GET {dominio}/{it|en}/search?q=...`: legge `props.titles` dal JSON Inertia (sia corpo JSON diretto sia attributo HTML `data-page` con entità decodificate). La ricerca testuale di StreamingCommunity può essere rumorosa, quindi i candidati vengono filtrati con un punteggio (tipo `movie`/`tv`, somiglianza del titolo, vicinanza dell'anno) e controllati fino ai primi 4 candidati sopra soglia.
   - Per ogni candidato viene aperta la scheda `/{lang}/titles/{id-slug}` (normalizzando lo slug senza duplicare il prefisso numerico `id-` se già presente) e letto `props.title`:
     - **se `tmdb_id` è presente, deve essere uguale a `tmdbId` richiesto** — altrimenti il candidato viene scartato e non si apre alcun player per lui;
     - `id` di StreamingCommunity **non** viene mai trattato come ID TMDB.
4. **ID episodio vero (solo TV)**:
   - per i film l'iframe è `/{lang}/iframe/{titleId}`;
   - per le serie apre `/{lang}/titles/{id-slug}/season-{S}` (prima come HTML/`data-page`, poi con header Inertia `X-Inertia: true` e `X-Inertia-Version` se necessario) e verifica che **`loadedSeason.number` corrisponda a `S`**: StreamingCommunity può infatti rispondere HTTP 200 con gli episodi della stagione 1 quando la stagione richiesta non esiste;
   - cerca l'episodio con `ep.number == E` e usa **`ep.id`** (non il numero progressivo) come `episode_id` nell'URL `/{lang}/iframe/{titleId}?episode_id={ep.id}&next_episode=1`.
5. **Da `/iframe/` a playlist VixCloud `.m3u8`**:
   - dall'HTML/iframe della pagina `/iframe/` estrae l'URL del player VixCloud (`<iframe src>`, `embed_url` oppure, nel payload Inertia, `props.embedUrl` o `props.scws_url` (fallback `https://vixcloud.cc`) combinato con `props.video.scws_id` — così funziona anche quando l'host del player `scws_url` cambia separatamente dal dominio principale);
   - scarica l'HTML del player (con sequenza di `Referer` plausibili in caso di 403: URL `/iframe/`, home del dominio SC, origine stessa del player) e legge **`window.masterPlaylist`** (`url` e `params.token` / `params.expires`, più `window.canPlayFHD`). Il `token` che a volte compare nell'URL `/embed/` non è il token della playlist: viene usato esclusivamente il token di `masterPlaylist`;
   - costruisce l'URL playlist aggiungendo `.m3u8` al path `/playlist/...` (`/playlist/55501.m3u8`), i parametri `token`, `expires`, `h=1` (se `canPlayFHD`) ed eventuale `b=1` ereditato dall'embed; un `lang` già presente nell'URL o nei parametri del player viene preservato, mentre la preferenza `it`/`en` non viene aggiunta automaticamente;
   - **probe di riproducibilità obbligatorio**: esegue richieste GET sulla playlist con varianti di header (`Referer` dell'origine embed, `Referer` esatto dell'embed URL, `Referer` dell'origine della playlist) e **accetta la playlist solo se la risposta HTTP è 2xx e il corpo inizia con `#EXTM3U`**. Se nessuna variante passa il controllo, quella playlist **non viene restituita** (meglio nessuna sorgente piuttosto che un link che fallisce subito sul player);
   - restituisce la **master playlist** con gli **stessi esatti header** che hanno passato la verifica (`Referer` + `User-Agent` ASCII stampabili: ARVIO li passerà al player in `proxyHeaders.request`), con `quality` ricavata dalla massima `RESOLUTION=` nel master playlist (`2160p`, `1080p`, `720p`, `480p`, altrimenti `Auto`/`1080p` da `canPlayFHD`) e un'etichetta display derivata dalle tracce audio/sottotitoli o, come fallback esistente, dalla preferenza del titolo. Il campo `language` contiene invece **tutte e sole** le lingue audio esplicitamente presenti in `EXT-X-MEDIA` (per esempio `ITA, ENG`); i sottotitoli non vengono conteggiati come audio e, se i tag mancano, il campo resta vuoto. L'URL restituito resta la master, non una sola rendition audio/video.

### 2. Percorso VixSrc companion (`includeVixSrc`, default `true`)

In coda al percorso nativo (nel tempo budget rimasto, entro i 45 s interni), se `includeVixSrc` non è `false` prova anche il canale gemello **VixSrc** (`https://vixsrc.to`, che usa la stessa famiglia di player VixCloud):

- chiama `https://vixsrc.to/api/movie/{tmdbId}?lang=it` (o `lang=en` se impostato) e per le serie `https://vixsrc.to/api/tv/{tmdbId}/{S}/{E}?lang=it`. Questi endpoint pubblici rispondono via JSON `{"src": "/embed/..."}` direttamente da un ID TMDB (sono un ottimo supplemento quando la ricerca testuale del sito principale non trova il titolo);
- risolve `src` **solo** se la sua origine finale è esattamente quella di VixSrc chiamata (`vixsrc.to`); un `src` assoluto che punti ad altri domini non viene seguito (ripiega sulla pagina del film/episodio sull'origine `https://vixsrc.to` con `?lang=...`). Segue eventualmente fino a 2 `<iframe>` interni solo se nella prima risposta non c'è già un token playlist;
- per `403` sulla richiesta dell'embed riprova con un `Referer` della pagina su `vixsrc.to` (comportamento di controllo referer osservato sui player VixCloud/VixSrc);
- poi applica **lo stesso** parser `masterPlaylist` e **lo stesso** probe `#EXTM3U` obbligatorio prima di restituire la playlist, etichettata `VixSrc · ITA` (o `Sub ITA` ecc.). Non restituisce mai l'URL `/embed/...` come risultato.

## Impostazioni del provider (`@arvio-settings`)

Configurabili in **Settings → Plugins** sulla voce del provider:

| Chiave | Tipo | Default | Descrizione |
|---|---|---|---|
| `language` | `choice` (`it`, `en`) | `it` | Lingua preferita per ricerca sul sito, pagine player/API (`lang`) e tag mostrati (`it-IT` / `en-US` anche verso TMDB). Non viene aggiunta automaticamente all'URL della playlist VixCloud; un `lang` già presente nella fonte viene preservato. |
| `includeVixSrc` | `boolean` | `true` | Aggiunge al fondo anche eventuali playlist trovate tramite il canale gemello `vixsrc.to` (etichettate `VixSrc`). Se impostato su `false`, `vixsrc.to` non viene chiamato per nulla. |
| `baseUrl` | `text` | `""` (vuoto) | Origine manuale di StreamingCommunity (es. `https://streamingcommunityz.gratis`). Se impostato, sovrascrive la lista automatica di domini (niente `channels.json`). |

## Provenienza e licenze

- **Codice di `StreamingCommunity.js`, test (`streamingcommunity.test.mjs`) e fixture di test (`fixtures/vixcloud-embed.html`, `fixtures/vixcloud-master.m3u8`)**: **scritti ex novo** per questo repository, sotto licenza **Apache-2.0** (`LICENSE` alla radice della repository). Le due fixture nella cartella `fixtures/` sono documenti **sintetici di esempio** costruiti apposta per i test (non scaricati da un sito live e non appartenenti a progetti terzi); `fixtures/` non serve a runtime nell'app.
- **Fatti di protocollo e di dominio utilizzati** (niente codice copiato):
  - Protocollo VixCloud / VixSrc osservato sulle risposte pubbliche dell'endpoint JSON `vixsrc.to/api/...` e dalle strutture pubbliche note di `window.masterPlaylist` (`params.token`, `params.expires`, `window.canPlayFHD`) e dalla gestione Referer sui player VixCloud (descritta anche in discussioni pubbliche come l'issue #803 del progetto VibraVid). L'implementazione JavaScript è autonoma e pensata per QuickJS/ARVIO.
  - Dominio corrente di StreamingCommunity (`streamingcommunityz.gratis`) verificato rispetto alla voce pubblica `direct.streamingcommunity` in `https://raw.githubusercontent.com/Stream4me/addon/master/channels.json` (repository GPLv3 di **Stream4me**). L'unico uso di quel file GPL è la **lettura runtime via HTTPS di una stringa di dominio** (fatto fattuale) quando non imposti `baseUrl`: **non viene incorporato alcun codice GPLv3** e non viene usato il relè HTTP localhost di `client.py` di Stream4me.
  - Implementazioni pubbliche **senza licenza** (es. `waelum.js`, script privati di ItaStream per VixSrc ecc.): studiate al massimo per comprendere i concetti generali del protocollo, ma **nessuna riga di codice ne è stata copiata o tradotta** — la crittografia non serve qui (leggiamo token pubblici da `masterPlaylist`), e parser Inertia, probe `#EXTM3U`, filtri `tmdb_id`/stagione e bridge ARVIO sono scritti da zero per questa repo.

## Test offline

Con Node.js 22+ dalla radice del repository (zero dipendenze npm):

```sh
node --test extensions/streamingcommunity/*.test.mjs
# oppure tutta la suite della repo (compresa CI):
node --test local-provider/*.test.mjs extensions/*/*.test.mjs
```

La suite lancia lo script dentro `node:vm` senza `Buffer`, `process`, `require` o `TextEncoder`, con `fetch` mock fedele al bridge OkHttp di ARVIO (che risolve `status: 0` senza lanciare eccezioni in caso di errore socket). Casi coperti: contratto `@arvio-settings` valido secondo `PluginSettingsSchema`; happy path film con decoy dal `tmdb_id` sbagliato scartato e slug già prefissato non duplicato; prova che il `Referer` scelto per `headers` di riproduzione sia quello che ha effettivamente ottenuto `#EXTM3U` dal probe; `props.scws_url` + `props.video.scws_id` con host player alternativo; TV con verifica `loadedSeason.number`, uso di `episode_id = ep.id` (diverso da `ep.number`), rifiuto della stagione 1 quando non esiste la stagione richiesta (sia HTML sia risposta JSON `X-Inertia`), episodio inesistente rifiutato; flag CAM (`quality: "CAM"`) e tag `Sub ITA` da sottotitoli senza audio ITA; playlist che risponde HTML errore / 403 esclusa dai risultati; retry su `/embed` dopo 403 con catena di `Referer`; auto-discovery da `channels.json` e fallback quando GitHub non risponde; funzionamento senza `TMDB_API_KEY` (fallback TMDB HTML); percorso VixSrc film/TV, lingua `en`, retry Referer su 403, rifiuto di `src` su domini estranei e di pagine JW Player in errore; deduplicazione URL tra i due canali; input invalidi (`season=0`, `episode=0`, `tmdbId` non numerico, `mediaType` non valido) → `[]` con zero chiamate di rete; budget temporale verificato con orologio virtuale.

## Limiti conosciuti

- **Riproduzione su TV non verificata dal sandbox di sviluppo**: dal sandbox usato per scrivere il codice le connessioni TLS dirette verso `vixsrc.to` e i domini `streamingcommunity` fallivano. I test verificano tutta la pipeline con risposte realistiche, ma **importazione, pulsante Test (TMDB 603), presenza nella schermata dettagli e avvio effettivo in ExoPlayer sul televisore vanno provati su ARVIO sideload**.
- **Token a scadenza e rotazione dei domini**: i parametri `token`/`expires` di VixCloud hanno scadenza breve e il dominio del player (`scws_url`) o quello principale di StreamingCommunity possono cambiare senza preavviso. Se i domini automatici risultano irraggiungibili, aggiorna `baseUrl` dalle impostazioni del provider (oppure disattiva/abilita `includeVixSrc` per scegliere i canali desiderati).
- **StreamingCommunity non pubblica sempre audio italiano**: il provider segnala `Sub ITA` quando trova sottotitoli italiani (o `sub_ita` sul titolo senza tracce audio leggibili nel playlist) e `ITA` quando rileva audio italiano. Il campo `language` riporta solo le lingue audio lette dalla playlist; la scelta del track dentro ExoPlayer resta gestita dal player/impostazioni di ARVIO. La propagazione di `language` a `StreamBehaviorHints.language` dipende anche dalla build ARVIO-Local: senza quella propagazione il badge strutturato può non comparire, mentre la master e i track restano invariati.
- **Contenuti CAM/TS**: quando StreamingCommunity classifica un titolo come CAM/CINEMA/TS lo mostra come `quality: "CAM"` e nel titolo (`StreamingCommunity CAM`).
- **Nessun bypass di CAPTCHA, login o DRM**: se il sito mostra una protezione interattiva non risolvibile con semplici richieste HTTP o l'embed non serve `#EXTM3U` senza browser, il provider non tenta bypass e restituisce `[]` (o le sole sorgenti effettivamente verificate).
