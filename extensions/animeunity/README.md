# AnimeUnity per ARVIO-Local

Provider HTTP autonomo [`AnimeUnity.js`](AnimeUnity.js) per la build **sideload** di ARVIO-Local. Espone `getStreams(tmdbId, mediaType, season, episode)` e restituisce playlist HLS directe, non pagine del player.

## Uso

1. Importa il singolo file in **Settings → Plugins → Add repository → Import local file** e abilitalo.
2. Attiva **Plugins** anche nelle integrazioni delle sorgenti della scheda titolo.
3. Imposta `language` su `it` (doppiaggio) o `sub` (sottotitoli). `title` può sovrascrivere il titolo ottenuto da TMDB; `baseUrl` permette di cambiare dominio.
4. Con `verify = true` (default) la playlist viene controllata e deve contenere `#EXTM3U`; disattivarlo salta solo questo controllo, non la validazione HTTPS.

Il provider usa le API pubbliche `GET /api/search`, `GET /api/anime/{id}/episodes`, `GET /api/episodes/{id}/downloads`, la pagina Inertia dell'episodio e il player VixCloud pubblico. Non usa login, DRM, CAPTCHA o servizi di bypass.

Restituisce sempre la playlist HLS master e il campo `type: "hls"`. Quando la verifica è attiva, `language` elenca tutte le lingue audio dichiarate dai tag `EXT-X-MEDIA` (unite, se serve, alla lingua esplicita dell'API del video); con `verify = false` si usa solo la lingua esplicita dell'API. `Sub ITA` nel titolo indica i sottotitoli, non una traccia audio italiana.

## Limiti

- La correlazione con TMDB è best-effort: titolo, anno e tipo vengono confrontati; i redirect numerici TMDB verso la pagina con slug sono seguiti e validati, e il suffisso del titolo viene rimosso. Se TMDB non è disponibile si può usare `title` manualmente.
- Per i film, se il titolo TMDB completo non trova un candidato, il provider prova alias semplificati come `Naruto Movie`; l'alias serve solo a trovare i risultati; la selezione richiede ancora un riscontro con il titolo TMDB originale, l'anno e il tipo. Questo fallback non cambia il mapping delle serie.
- Per le serie il mapping stagione/episodio usa le informazioni TMDB quando disponibili; AnimeUnity può numerare gli episodi in modo assoluto. Verificare sempre la puntata su un dispositivo.
- VixCloud può cambiare dominio, token o risposta. I token non sono memorizzati né riutilizzati.
- I test offline non sostituiscono l'importazione, l'attivazione e la riproduzione su Android.

## Test

```sh
node --test extensions/animeunity/*.test.mjs
```

I test usano risposte sintetiche e un sandbox senza Node/Buffer/crypto; coprono ITA, SUB-ITA, parsing Inertia/VixCloud, verifica HLS e input non validi.
