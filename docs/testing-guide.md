# Guida rapida: provare i provider su ARVIO sideload

Questa guida serve per il **primo test reale** dei provider della release `extensions-latest` sulla build **sideload** di ARVIO-Local (`ARVIO-Local`).

I test offline verificano sintassi QuickJS, contratto `getStreams`, parsing e casi limite con risposte mockate. Non equivalgono a un test di riproduzione sul telefono: domini, token e playlist possono cambiare.

## 1. Preparazione

1. Usa la build **sideload**, non la build Google Play: i plugin locali `.js` esistono solo nella variante sideload.
2. Dopo il publish, scarica i singoli file `.js` dalla release `extensions-latest`:
   - `StreamingCommunity.js`
   - `Fprime.js`
   - `AnimeUnity.js`
   - `AnimeSaturn.js`
   - `IlCorsaroViola.js`
   - `NotTorrent.js`

   I link fissi sono nella [documentazione release](releases.md). Non usare *Source code (zip)*, le cartelle `fixtures/` o i file `.test.mjs`.
3. In alternativa usa il **catalogo integrato nell'app** (*Settings → Plugins → estensioni da GitHub*) dopo la pubblicazione.
4. Importa i file uno per uno in *Settings → Plugins → Add repository → Import local file*. Il nome visibile è il nome del file senza `.js`.
5. Abilita i provider dopo l'import: gli `.js` importati localmente partono con `enabled = false`. Attiva le voci in *Settings → Plugins* e controlla anche il **toggle globale dei Plugin**.
6. Abilita la categoria **Plugins** nelle integrazioni delle sorgenti della scheda titolo. Senza `StreamIntegrationType.PLUGINS`, i risultati non appariranno nella schermata dettaglio.
7. Per **IlCorsaroViola** usa una build con il contratto torrent della PR #5, attiva **Settings → Playback → P2P torrents** e configura un TorrServer esterno raggiungibile. Il provider JS non include BitTorrent.

## 2. Test da fare

| Passo | Dove | Cosa fare | Risultato atteso |
|---|---|---|---|
| A | *Settings → Plugins* | Usa il pulsante **Test** su ciascun provider, se disponibile nella build. | Nessun errore di sintassi/QuickJS. L'app può applicare un timeout di 120 secondi. |
| B | Scheda di un anime, per esempio *Naruto* (TMDB `1`) | Apri la scheda e lascia caricare le fonti Plugins; prova S01E01 e S01E02. | AnimeUnity/AnimeSaturn mostrano fonti se il titolo e l'episodio sono disponibili. Verificare che la puntata sia quella richiesta, non sempre S01E01. |
| C | Scheda di un film comune, per esempio *Matrix* (TMDB `603`) | Apri la scheda e avvia 1–2 flussi disponibili. | Per Fprime/StreamingCommunity verificare l'avvio; per IlCorsaroViola verificare P2P/TorrServer; per NotTorrent un risultato vuoto è possibile perché accetta solo media diretti. |
| D | Impostazioni di un provider | Cambia `language`, `title`, `baseUrl` o `verify` dove disponibili. | Le impostazioni vengono salvate e passate come `SCRAPER_SETTINGS` al prossimo run. |
| E | Menu **Audio** del player, su TV e telefono | Apri una playlist HLS con più tracce (fixture/test o un titolo autorizzato con ITA ed ENG) e cambia traccia. | Il menu deve elencare tutte le tracce lette da ExoPlayer e la selezione deve cambiare l'audio effettivo; non basta leggere il badge della fonte. |

### Nomi e limiti attesi

- **Fprime**: solo `Aurora` e/o `Astra`; niente altre label o pagine HTML.
- **StreamingCommunity**: fonti `StreamingCommunity · ...`; con `includeVixSrc = false` niente fonti extra VixSrc.
- **AnimeUnity**: fonti `AnimeUnity · ITA` oppure `AnimeUnity · Sub ITA`; l'URL deve essere una playlist HLS, non la pagina del player.
- **AnimeSaturn**: fonti `AnimeSaturn · ITA` oppure `AnimeSaturn · Sub ITA`; solo il server SaturnCDN compatibile è supportato.
- **NotTorrent**: solo URL HTTPS con estensione media diretta. Redirect, `externalUrl`, paywall, Discord/upgrade e player non devono comparire come stream. Non ci sono torrent o debrid.
- **IlCorsaroViola**: solo magnet/infoHash/BTIH o URL `.torrent` HTTPS validi. Senza P2P attivo o TorrServer raggiungibile i torrent non saranno riproduttibili; non sono accettati debrid, `externalUrl` o player esterni.

## 3. Impostazioni disponibili

### Fprime

- `aurora` e `astra` (`boolean`, default `true`): attivano i due server.
- `deep_check` (`boolean`, default `true`): verifica master, variante e segmento quando possibile; il master `#EXTM3U` resta un controllo obbligatorio.

### StreamingCommunity

- `language` (`choice`, `it` o `en`, default `it`).
- `includeVixSrc` (`boolean`, default `true`).
- `baseUrl` (`text`, opzionale): origine manuale del sito.

### AnimeUnity e AnimeSaturn

- `language` (`choice`, `it` o `sub`, default `it`): selezione del doppiaggio o dei sottotitoli italiani.
- `title` (`text`, opzionale): override del titolo per migliorare la ricerca quando TMDB non fornisce un titolo compatibile.
- `baseUrl` (`text`): dominio pubblico dell'API; utile se cambia il dominio.
- `verify` (`boolean`, default `true`): controlla le playlist HLS con `#EXTM3U`; disattivarlo salta il probe, non la validazione HTTPS.

### IlCorsaroViola

- `baseUrl` (`text`): origine HTTPS dell'endpoint Stremio pubblico; predefinito `https://icv.stremio-italia.eu`.
- `imdbMap` (`json`, opzionale): mappa TMDB → IMDb, per esempio `{"movie:603":"tt0133093","tv:1396":"tt0903747"}`. Senza mapping il provider prova TMDB e poi il fallback `tmdb_<id>`.
- Richiede build con PR #5, **P2P torrents** attivo e TorrServer configurato; il test offline non verifica la riproduzione P2P.

### NotTorrent

- `baseUrl` (`text`): origine HTTPS dell'endpoint Stremio pubblico.
- `imdbMap` (`json`, opzionale): mappa, per esempio `{"movie:603":"tt0133093","tv:1396":"tt0903747"}`. Senza mappa il provider prova TMDB e poi il fallback `tmdb_<id>`.

## 4. Aggiornamento dall'app

L'aggiornamento da una release modifica i file in-place e conserva `repo.id`, `scraper.id`, `enabled`, `autoUpdateLocal` e le `SCRAPER_SETTINGS` salvate. La rimozione di un provider dalla release non disinstalla automaticamente una copia già installata.

L'import manuale di byte identici a un pacchetto già installato può essere rifiutato come duplicato. Se importi un file modificato senza aggiornare in-place, può creare un secondo provider disabilitato: rimuovi prima la vecchia installazione.

## 5. Test offline e troubleshooting

```sh
node --test extensions/notorrent/*.test.mjs
node --test extensions/ilcorsaroviola/*.test.mjs
node --test extensions/animesaturn/*.test.mjs
node --test extensions/animeunity/*.test.mjs
node --test local-provider/*.test.mjs extensions/*/*.test.mjs scripts/*.test.mjs
```

| Sintomo | Cosa controllare |
|---|---|
| Nessuna fonte appare | Provider abilitato? Toggle Plugin e integrazione Plugins della scheda attivi? |
| Il Test va in errore subito | Hai importato il `.js` giusto, non `manifest.json` o lo ZIP? Stai usando la build sideload? |
| AnimeUnity/AnimeSaturn non trovano il titolo | Prova `title` con il nome usato dal sito e controlla anno/tipo; il mapping TMDB è best-effort. |
| AnimeUnity non mostra HLS | Controlla `baseUrl`, `language` e `verify`; il player VixCloud può cambiare formato o dominio. |
| AnimeSaturn non mostra fonti | Controlla che il server restituito sia SaturnCDN; gli altri player non sono supportati da questo adattatore. |
| IlCorsaroViola: i torrent non partono | Verifica build con PR #5, P2P attivo, TorrServer configurato e raggiungibile; controlla anche che l'IMDb ID sia risolto correttamente. |
| NotTorrent restituisce vuoto | È un risultato consentito: redirect, `externalUrl` e paywall sono intenzionalmente scartati. |

Se il badge della fonte non mostra tutte le lingue ma il menu Audio di ExoPlayer le elenca, verifica che la build ARVIO-Local propaghi `LocalScraperResult.language` a `StreamBehaviorHints.language`; non correggere il runtime inventando header o track nel provider.

Se riferisci un problema, includi provider, TMDB ID, tipo, stagione/episodio, impostazioni e se il problema è *non compare* oppure *compare ma non parte*. **Non incollare token, cookie o credenziali di sessione.**
