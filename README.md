# ARVIO Local Extensions

Estensioni JavaScript eseguite direttamente in [ARVIO-Local](https://github.com/Thecatt6/ARVIO/tree/ARVIO-Local), senza un server Node.js personale.

## Inizia da qui

- [Guida per sviluppatori](docs/development.md): contratto runtime, esempi, impostazioni, test e regole per contribuire.
- [Riferimento del runtime](docs/runtime-reference.md): importazione ZIP, risorse locali e aggiornamenti firmati.
- [Strumenti per provider HTTP autorizzati](local-provider/README.md): configurazione, generatore e firma degli aggiornamenti.

## Estensioni di prova

| File | Funzione |
|---|---|
| [demo-big-buck-bunny.js](local-provider/demo-big-buck-bunny.js) | Provider di stream per TMDB 10378 |
| [demo-local-addon.js](local-provider/demo-local-addon.js) | Catalogo, ricerca, metadata e stream in locale |
| [demo-media-formats.js](local-provider/demo-media-formats.js) | Test riproduzione MP4, HLS e DASH con Big Buck Bunny |
| [provider-configurable.js](local-provider/provider-configurable.js) | Provider generico configurabile dall'app per API autorizzate |

Scarica il singolo file JS da GitHub (Raw / Download raw file), quindi in ARVIO sideload apri **Settings → Plugins → Add repository → Import local file**. Seleziona il file e abilita l'estensione. Per cataloghi locali serve una build con supporto sperimentale alle risorse locali. Non importare l'intero ZIP del repository GitHub: non è un pacchetto ARVIO.

Il nuovo test dei formati offre tre sorgenti documentate da Google Cast, ma la riproduzione su Android deve ancora essere verificata. I due demo originali sono conservati per confronto.

## Test per gli sviluppatori

Con Node.js 22 o successivo, dalla radice:

```sh
node --test local-provider/*.test.mjs
```

Nessuna dipendenza npm. Node serve esclusivamente per test e strumenti sul PC, non per l'esecuzione delle estensioni nell'app.

## Contribuire

Usare un branch separato per ciascun provider e aprire una PR. Inserire nuove estensioni in `extensions/<id>/`, con JS importabile, README, test offline, provenienza e permessi delle fonti. Non includere credenziali, sorgenti non autorizzate o codice remoto eseguibile. Ogni provider deve poter essere installato indipendentemente.

Il codice riutilizzato da ARVIO conserva la licenza Apache-2.0. Il film di prova Big Buck Bunny è © Blender Foundation / www.bigbuckbunny.org, CC BY 2.5; i media non sono inclusi nel repository.
