# AnimeSaturn per ARVIO-Local

Provider HTTP autonomo [`AnimeSaturn.js`](AnimeSaturn.js) per ARVIO-Local sideload. Restituisce URL MP4/HLS diretti tramite `getStreams`.

## Uso

1. Importa `AnimeSaturn.js` come singolo file e abilitalo dopo l'import.
2. `language = it` seleziona la versione doppiata; `language = sub` seleziona la versione sottotitolata.
3. `baseUrl` consente di indicare un altro dominio quando cambia; il default è `https://www.animesaturn.net`.
4. `title` è un override facoltativo del titolo TMDB. `verify = true` controlla le playlist HLS quando necessario.

Il flusso usa le API pubbliche di ricerca/watch e il solo server SaturnCDN compatibile. Per il player legge `window.__E`, richiede la playlist interna con `X-Requested-With` e decodifica localmente il payload Base64/XOR. Non vengono usati login, DRM, CAPTCHA, proxy o bypass.

Per HLS verificati, `language` elenca le lingue audio esplicitamente presenti nella master e `type` indica `hls` o `dash`. Per `language = it` il provider segnala `ITA` perché ha selezionato il catalogo doppiato; per `sub` non inventa una lingua audio se il playlist non la dichiara. `Sub ITA` resta un'etichetta dei sottotitoli.

## Limiti

- I server StreamTape, MixDrop e altri player non sono supportati da questo adattatore: vengono ignorati.
- Per i film, se il titolo TMDB completo non trova un candidato, il provider prova alias semplificati come `Naruto Movie`, anche nella pagina pubblica `/filter`; l'alias non sostituisce il confronto con il titolo TMDB originale, anno e tipo. Questo fallback non cambia il mapping delle serie.
- Il mapping delle serie usa gli episodi assoluti e, quando TMDB fornisce i dati delle stagioni, calcola l'offset; i redirect TMDB numerici verso la pagina con slug sono seguiti e validati. Verificare la corrispondenza sul dispositivo.
- I domini e i token possono cambiare. Aggiornare `baseUrl` invece di seguire redirect o domini non verificati.
- I test offline non dimostrano la riproduzione live su Android/TV.

## Test

```sh
node --test extensions/animesaturn/*.test.mjs
```

I test coprono ITA/SUB-ITA, decoding XOR/Base64 con fixture generate localmente, filtro dei server non supportati e input non validi.
