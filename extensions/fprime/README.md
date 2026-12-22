# Fprime (`fprime.at`) — Aurora & Astra per ARVIO-Local

Estensione autonoma in JavaScript per la build **sideload** di **ARVIO-Local**: espone i due server **`Aurora`** e **`Astra`** di `fprime.at` nella schermata di dettaglio di film e serie TV tramite la funzione standard `getStreams(tmdbId, mediaType, season, episode)`.

- Non richiede un server Node.js sul telefono/TV né addon Stremio esterni.
- Non utilizza WebAssembly, `crypto.subtle`, servizi di decrittazione esterni (nessun `enc-dec.app`), browser/WebView, cookie persistenti, CAPTCHA solver o bypass DRM.
- Tutta la crittografia (SHA-256, HMAC-SHA256, AES-256-CTR) è eseguita in JavaScript puro dentro QuickJS.
- Non ritorna URL di pagine web (`watch`/`embed`/`play`) né iframe: ritorna solo playlist **HLS verificate** (risposta `200` con inizio `#EXTM3U`).

## Installazione in ARVIO (build sideload)

1. Scarica **solo il singolo file** [`extensions/fprime/Fprime.js`](Fprime.js) da GitHub (*Raw* / *Download raw file*). Non importare lo ZIP dell'intero repository.
2. Su un dispositivo con **ARVIO build sideload** (nella build Google Play `FEATURE_PLUGINS_ENABLED` è `false`), apri **Settings → Plugins → Add repository → Import local file** e seleziona `Fprime.js`.
3. Gli script importati localmente partono **disabilitati**: dopo l'import vai in **Settings → Plugins** e **abilitalo** (verifica anche che sia acceso il toggle globale dei Plugin).
4. Controlla che nella scheda titolo (Stream integrations) la fonte **Plugins** sia abilitata.
5. Per provarlo subito usa il pulsante **Test** nella schermata Plugins (che chiama `getStreams("603", "movie", null, null)`, *The Matrix*) oppure apri la scheda di un film o di una puntata di una serie.

> Per installare manualmente una versione successiva dello stesso file, ricorda che ARVIO rifiuta byte identici a un pacchetto già installato: rimuovi prima la vecchia voce locale e poi importa il nuovo file.

## Risultati restituiti

Per ogni server che supera la verifica viene restituito un oggetto con:

- **`name` e `title` identici all'etichetta esatta del server**: **`Aurora`** oppure **`Astra`** (in Kotlin `PluginStreamSource` usa `title` per il nome sorgente mostrato nell'elenco, quindi vedrai proprio `Aurora` e/o `Astra`).
- **`url`**: playlist HLS diretta `https://...`. Se un URL non contenesse né `.m3u8` né `/hls` viene aggiunto `#.m3u8` (fragment non inviato via HTTP, riconosciuto da `isLikelyHlsPlaybackUrl` di ARVIO per selezionare il player HLS di ExoPlayer).
- **`quality`**: risoluzione stimata in modo onesto dalla variante più larga (`RESOLUTION=`) dichiarata nella master playlist (`2160p`, `1440p`, `1080p`, `720p`, `480p`, ecc.), oppure `Auto` se la playlist non la indica. Non viene inventata una risoluzione fissa. Per titoli con aspect ratio cinematografico (es. `1920x800` o `3840x1608`) la stima usa la larghezza, per cui non vengono etichettati erroneamente come `800p` o `1608p`.
- **`provider` e `type`**: `Fprime` e `hls`. **`language`** (solo se presente) elenca tutte le lingue audio lette dai tag `EXT-X-MEDIA` della master, per esempio `ITA, ENG`; non vengono dedotte lingue da titoli o da sottotitoli.
- **`headers`**: `{ "Referer": "https://fprime.at/", "Origin": "https://fprime.at", "User-Agent": "<UA desktop Chrome>" }`.
  - Verificato nel sorgente Kotlin di ARVIO-Local: `LocalScraperResult.headers` → `PluginStreamSource.kt` (`StreamBehaviorHints(proxyHeaders = ProxyHeaders(request = headers))`) → `safePlaybackHeaders()` (accetta `Referer`, `Origin`, `User-Agent` con valori ASCII stampabili) → `httpDataSourceFactory.setDefaultRequestProperties(...)` in `PlayerScreen.kt`, quindi gli header vengono applicati sia alla richiesta delle playlist sia alle richieste dei segmenti video.

## Come funziona (protocollo osservato del player pubblico di `fprime.at`)

### Aurora (`storage.insidethisplaceiswarm.cc`)

1. **Handshake di sessione** `POST https://storage.insidethisplaceiswarm.cc/content/index` con corpo JSON `{c: "z", ts, n, s}`:
   - `n` = 16 caratteri esadecimali casuali, `ts` = timestamp UNIX (secondi).
   - Chiave `key0 = SHA-256("aphrodite.z.v2" || seed)` (dove `seed` è una costante pubblica a 32 byte del client web).
   - `s = HMAC-SHA256_hex(key0, "v2:z:" + ts + ":" + n)`.
2. Il server risponde con un oggetto `{"d": "<hex>"}` nel formato GCM (`iv` 12 byte || ciphertext || tag 16 byte). Il contenuto viene decifrato **localmente** con AES-256-CTR usando il contatore iniziale `iv || 00 00 00 02` e chiave `HMAC-SHA256(key0, "aphrodite-seal-v2|" + ts + "|" + nonce)`. Il tag non viene verificato con la decifratura ma il testo ottenuto viene validato rigorosamente come JSON contenente `sid`, `skey` ed `exp`.
3. **Richiesta firmata** `GET /content/movie/<tmdbId>` (film) oppure `GET /content/tv/<tmdbId>/<stagione>/<episodio>` (serie) con header:
   - `X-Az-Id`, `X-Az-Ts` (timestamp + offset orario della sessione), `X-Az-Nonce` (16 hex),
   - `X-Az-Tag = HMAC-SHA256_hex(skey, "v2:" + sid + ":" + path + ":" + X-Az-Ts + ":" + X-Az-Nonce)`,
   - oltre a `Referer` e `Origin` del sito.
   - Vengono accettate **solo** risposte con `found === true` e `url` che inizia con `https://`.
4. **Dominio CDN**: le risposte di Aurora indicano ancora l'host storico `totallyacdn.cc`, che non ha più record DNS. Il provider riscrive `totallyacdn.cc` in **`totallyacdn.fun`** conservando identici percorso e parametri di firma (`sign=...`), quindi restituisce l'URL `.fun` che ha effettivamente superato la verifica `#EXTM3U` sul dispositivo.

### Astra (`serverone.insidethisplaceiswarm.cc`)

1. **Richiesta JSON** `GET https://serverone.insidethisplaceiswarm.cc/astra?tmdbId=<id>&type=movie` oppure `...&type=tv&seasonId=<S>&episodeId=<E>` (header `Referer`/`Origin` del sito).
2. Il campo `sources.Astra.url`:
   - se inizia con `as_`, il resto della stringa esadecimale viene decifrato **localmente** con AES-256-CTR (`iv` 12 byte || `ct` || `tag` 16 byte, contatore iniziale `iv || 00 00 00 02`);
   - viene accettato solo se il risultato è un URL `https://...` HLS e la master playlist risponde `#EXTM3U`.

### Anti-honeypot (`Referer` obbligatorio)

È stato osservato dal vivo che richiamare `totallyacdn.fun` (`/cdn/hls/...` come pure i segmenti `/mp4-proxy?payload=...&headers=...`) **senza** l'header `Referer: https://fprime.at/` non restituisce un errore ma esegue un redirect HTTP `302` verso un video YouTube esca (`watch?v=2xfLxR1bhh4`, canale `@Redirect-c8n`). Per questo motivo:

- Tutte le verifiche (`#EXTM3U` sul master, `#EXTM3U` sulla variante e primi byte non-HTML/non-playlist del segmento con `deep_check` attivo) vengono fatte con `Referer: https://fprime.at/` e `Origin: https://fprime.at`.
- Ogni stream restituito all'utente porta nello stesso oggetto `headers` con `Referer`, `Origin` e `User-Agent`, così il player nativo li invierà a sua volta. Se un server non passa la verifica viene **scartato** anziché mostrare un link che porta a una pagina video esca.

## Verifiche di rete eseguite (22 dicembre 2026) e limiti dell'ambiente cloud

- **Astra verificato live** dal nostro ambiente di test: la chiamata GET pubblica ad `/astra?tmdbId=27205&type=movie` ha restituito un token `as_...` che è stato decifrato nella URL `https://stream.hls.lol/nesterov/master.m3u8?...`; il master ha risposto `#EXTM3U` con varianti `640x266`, `1280x534` e `1920x800` (la stessa risposta è conservata come fixture di test reale).
- **Limiti di rete dell'ambiente di sviluppo (da non ignorare)**: dalla shell bash della sandbox cloud le connessioni TLS verso `fprime.at` e i domini CDN falliscono per filtraggio SNI in uscita; le richieste esterne possibili (`fetch_page` o servizi pubblici come Microlink nel piano gratuito) **non permettono di impostare un header `Referer` arbitrario** né di eseguire la `POST` di handshake con corpo JSON custom.
  - Di conseguenza la chiamata firmata completa di Aurora e la risposta del CDN **con** `Referer: https://fprime.at/` non hanno potuto essere interrogate direttamente da questo ambiente cloud.
  - La catena crittografica e di firma (handshake `key0`, `proof`, decifrazione sessione, `X-Az-Tag` sulla path) è comunque verificata nei test offline da un **mini-server mock che calcola e controlla gli stessi HMAC/AES con la libreria standard `node:crypto`** (rifiutando con `401`/`403` ogni firma errata).
  - **La verifica definitiva della riproduzione sul televisore/telefono va fatta sull'app con build sideload** (pulsante Test con TMDB 603 e apertura di alcuni film/episodi in scheda dettaglio). Il controllo di `#EXTM3U` sul master viene sempre fatto dal plugin sul dispositivo prima di elencare la fonte: master che rispondono HTML o non `#EXTM3U` non vengono mai mostrati. Anche col `deep_check` attivo, varianti/segmenti che rispondono HTML, playlist al posto del segmento o `401`/`403`/`404` vengono scartati; solo gli errori di rete/transitori inconclusi (`status: 0` timeout/socket, `5xx`/`429`) sul solo segmento o variante non nascondono più un master già verificato.

## Impostazioni del provider (`@arvio-settings`)

Modificabili da **Settings → Plugins → impostazioni della voce Fprime**:

| Chiave | Tipo | Default | Descrizione |
|---|---|---|---|
| `aurora` | `boolean` | `true` | Abilita il server **Aurora** |
| `astra` | `boolean` | `true` | Abilita il server **Astra** |
| `deep_check` | `boolean` | `true` | Dopo aver verificato il master `#EXTM3U`, controlla anche variante (`Range: bytes=0-32767`) e primi 32 byte del primo segmento (`Range: bytes=0-31`). Scarta se trova HTML/esche o playlist al posto del segmento, oppure `401`/`403`/`404`; tollera invece timeout/errori di rete `status: 0` o `5xx`/`429` quando il master è già verificato. Se `false` verifica comunque sempre il master |

Se la chiamata sta impiegando molto tempo (`Date.now()` oltre **22 s** dall'inizio), le richieste extra del `deep_check` non vengono avviate ma viene tenuto il server che ha già mostrato un master `200` `#EXTM3U`. Se il master stesso non è valido, il server non viene mai elencato.

### Budget temporale e protezione dai timeout

Il runtime dei plugin ARVIO interrompe tutta l'esecuzione (`PLUGIN_TIMEOUT_MS`) dopo **60 s**, non restituendo risultati parziali. Per evitarlo:

- Il bridge di ARVIO non rigetta la promise su errore di rete (torna `{status: 0}`): il provider controlla esplicitamente gli status HTTP e racchiude ogni chiamata in `try/catch`.
- In ARVIO le `fetch` sono sotto il cofano sincrone sul thread JS, e il polyfill `setTimeout` **non esegue il callback**: il provider non usa timer né `Promise.race` basati su timer.
- Su tutte le richieste HTTPS viene passato **`arvioPublicOnly: true`** (il flag pubblico previsto da `docs/development.md` di questo repository): il `PluginRuntime.kt` di ARVIO usa per queste richieste un client OkHttp con **`callTimeout(10s)` per singola chiamata** e `followRedirects(false)` (i redirect non vengono seguiti). Una richiesta verso `http://` viene rifiutata.
- Il provider non inizia nuove richieste dopo **30 s** dall'inizio di `getStreams` (con al massimo 1 retry di sessione per Aurora solo su errori di rete/5xx/401-403/429 ed entro i primi 16 s; nessun retry inutile su `found:false`).
  - Con `callTimeout` nativo di 10 s per richiesta e finestra di avvio a 30 s, il tempo complessivo nel caso peggiore resta ampiamente sotto i 60 s di ARVIO (~40 s).

## Provenienza e licenze

- **Codice (`Fprime.js`) e test (`fprime.test.mjs`)**: scritti **ex novo** per questa repository in JavaScript ES5 puro (con `Promise`) per QuickJS e il contratto `getStreams` di ARVIO-Local, rilasciati sotto licenza **Apache-2.0** (vedi `LICENSE` alla radice del repository).
- **Fatti di protocollo**: gli endpoint pubblici, la forma dei parametri URL, i nomi degli header `X-Az-*`, la struttura del messaggio di handshake/decifrazione AES-CTR (`iv || 00000002`) e le costanti pubbliche presenti nel client del sito sono stati ricostruiti dall'osservazione del funzionamento pubblico di `fprime.at` (tra cui la documentazione tecnica delle chiamate pubbliche del sito riportata nella ricerca comunitaria Nuvio). Non è stato copiato codice sorgente di terze parti né richiesto alcun servizio di decifratura remoto.
- **Fixture (`fixtures/astra-response.json` e `fixtures/astra-master.m3u8`)**: risposte reali raccolte il 22 dicembre 2026 dall'endpoint pubblico Astra e dalla master playlist HLS ottenuta decifrando quel payload (contengono token temporanei non più validi per riproduzione reale futura, utilizzati solo come dati per testare la decifrazione offline e il parser HLS). Le fixture non vengono lette o caricate dall'estensione sul telefono.

## Test offline per sviluppatori

Dalla radice della repository (richiede Node.js 22+, nessun pacchetto npm):

```sh
node --test extensions/fprime/*.test.mjs
# suite completa eseguita anche dalla CI:
node --test local-provider/*.test.mjs extensions/*/*.test.mjs
```

I test eseguono `Fprime.js` in `node:vm` dentro una sandbox senza `Buffer`, `process`, `require`, `TextEncoder`, `URL` globale, `crypto`, WebAssembly e con il `setTimeout` dummy che non chiama il callback (parità col runtime QuickJS di ARVIO). Coprono: firma HMAC dell'handshake e `X-Az-Tag` verificati con `node:crypto`, retry di sessione scaduta e errore 503, `found:false` senza retry, filtro HTTPS, honeypot (`302`/HTML sul master, HTML o playlist al posto del segmento che vengono comunque scartati anche col `deep_check` nuovo, mentre timeout `status: 0`/`5xx` o varianti HTML distinguono errori inconclusi da contenuto errato), `Referer` sui segmenti, playlist varianti da oltre 1 MiB (simulazione del taglio `readAtMostBytes` del bridge ARVIO), disabilitazione toggle e `deep_check`, film/serie (`tv`, `series`, `show`, stagioni/episodi predefiniti), input non validi (zero chiamate di rete), modalità offline sia con `status:0` sia con promise rigettate, e mapping identico a `PluginRuntime.kt` + `safePlaybackHeaders`.
