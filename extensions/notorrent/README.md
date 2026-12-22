# NoTorrent HTTP adapter per ARVIO-Local

[`NotTorrent.js`](NotTorrent.js) è un client HTTP del endpoint Stremio pubblico di NoTorrent, convertito al contratto nativo ARVIO `getStreams`. **Non è un server Stremio e non implementa BitTorrent.**

## Comportamento

- Chiama `/stream/movie/{id}.json` o `/stream/series/{id}:S:E.json` sull'origine configurata (`baseUrl`, default `https://addon.notorrent2.workers.dev`).
- Usa prima l'IMDb ID ottenuto da TMDB/`imdbMap`, poi prova il fallback `tmdb_{id}`.
- Accetta soltanto URL HTTPS con estensione media diretta (`.m3u8`, `.mp4`, `.m4v`, `.mov`, `.webm`, `.mpd`).
- Rifiuta redirect, player/iframe/watch, `externalUrl` non media, paywall e link Discord/upgrade. Non segue redirect e non risolve torrent o debrid.
- Propaga `language` solo quando il provider Stremio lo dichiara esplicitamente (campo `language` o `behaviorHints.language`), e aggiunge `type: hls`/`dash` per i media diretti corrispondenti. Non deduce una lingua dal titolo e non cambia i filtri di sicurezza.

Di conseguenza il risultato può essere **vuoto** anche quando il servizio Stremio restituisce entries: è il comportamento previsto per questo adapter conservativo.

## Impostazioni

- `baseUrl`: origine HTTPS del servizio.
- `imdbMap`: JSON opzionale, per esempio `{"movie:603":"tt0133093","tv:1396":"tt0903747"}`.
- Se `TMDB_API_KEY` è disponibile, il provider interroga `/external_ids`; altrimenti prova la pagina pubblica TMDB o il fallback TMDB ID.

## Test

```sh
node --test extensions/notorrent/*.test.mjs
```

I test verificano URL diretti, deduplicazione, mapping IMDb/TMDB, ID serie e filtraggio di redirect/externalUrl/paywall.
