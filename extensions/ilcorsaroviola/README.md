# IlCorsaroViola per ARVIO-Local

[`IlCorsaroViola.js`](IlCorsaroViola.js) è un adapter autonomo `getStreams` per la build **sideload** di ARVIO-Local con il contratto torrent della PR #5. Usa un endpoint Stremio compatibile pubblico, con origine predefinita `https://icv.stremio-italia.eu`; non incorpora chiavi API, token o credenziali di terzi.

## Requisiti runtime

- Build ARVIO-Local con il supporto torrent della PR #5.
- **Settings → Playback → P2P torrents** attivo (disattivato per default).
- Un **TorrServer** esterno configurato nell’app; il provider JS non implementa BitTorrent.
- La categoria **Plugins** attiva nelle integrazioni delle sorgenti della scheda titolo.

## Comportamento

- Senza mapping o chiave API prova prima l’ID TMDB bare supportato dal backend: `/stream/movie/{tmdb}.json` e `/stream/series/{tmdb}:{stagione}:{episodio}.json`; se vuoto, risolve l’IMDb tramite `TMDB_API_KEY`, la pagina pubblica TMDB o `imdbMap` e prova il fallback `tmdb_<id>`.
- Con mapping o chiave API configurati mantiene la priorità IMDb; per i film usa `/stream/movie/{imdb}.json`, per le serie `/stream/series/{imdb}:{stagione}:{episodio}.json`.
- Le pagine TMDB numeriche possono reindirizzare alla URL con slug: il fallback metadata le segue solo su TMDB e valida l’URL finale; le richieste torrent restano senza redirect.
- Accetta solo sorgenti torrent convalidate: `infoHash` (40 hex o 32 base32), magnet con BTIH valido, BTIH bare o URL HTTPS `.torrent` sicuro.
- Propaga `fileIdx`/`fileIndex`, trackers HTTP(S)/UDP, `filename`, `language` esplicita, dimensione, seeders e peers. I trackers dei magnet vengono combinati con `sources`/`trackers`.
- Ignora link media HTTP, `externalUrl`, redirect, paywall, player e hash malformati. Non risolve debrid e non segue link esterni come media.
- Non deduce la lingua audio dal titolo o dalle bandiere: usa solo `language` o `behaviorHints.language` espliciti.
- Deduplica per hash, indice file e URL, con un massimo di 20 risultati.

## Impostazioni

- `baseUrl`: origine HTTPS dell’endpoint Stremio; non accetta credenziali, query o percorso arbitrario.
- `imdbMap`: JSON opzionale, per esempio `{"movie:603":"tt0133093","tv:1396":"tt0903747"}`.

## Limiti

Il CorsaroViola è un addon/aggregatore Stremio di terzi, non un’API ufficiale del sito Corsaro Nero. La disponibilità dell’endpoint e la qualità dei risultati dipendono dal servizio pubblico. Il provider non aggiunge adapter per IlCorsaroNero o IlCorsaroVerde: per questi servono endpoint autorizzati e stabili.

I test offline non verificano l’importazione, TorrServer o la riproduzione su Android/TV. Su dispositivo servono build sideload con PR #5, P2P attivo e TorrServer raggiungibile.

## Test

```sh
node --test extensions/ilcorsaroviola/*.test.mjs
```

I test coprono film e serie, mapping TMDB/IMDb, magnet, hash-only, BTIH bare, `.torrent`, metadati, deduplicazione, errori di rete e filtri di sicurezza.
