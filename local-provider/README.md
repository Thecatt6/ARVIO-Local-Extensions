# Stremio-Lab → ARVIO Local

This is a port of the generic Stremio-Lab stream resolver to ARVIO's QuickJS
provider interface. It runs inside the sideload app without a personal Node.js
server, npm packages, Docker or a Stremio manifest. Catalogs remain managed by
ARVIO. The source-specific CS3/Inertia extractor is not included.

## Quick smoke test (no configuration)

1. Build/install the sideload version of ARVIO-Local.
2. In Settings → Plugins → Add repository → Import local file, choose
   `demo-big-buck-bunny.js`, then enable the provider.
3. Search for **Big Buck Bunny (2008)** (TMDB 10378) and request sources.
   The demo only returns the corresponding openly licensed film. The
   media file is hosted by Blender, not by ARVIO or a personal server.
   © Blender Foundation / www.bigbuckbunny.org, CC BY 2.5.
   Official download page: https://peach.blender.org/download/
   Playback availability requires device/network verification.

## Your authorized stream API

Copy `config.example.json` or `config.direct.example.json` to
`config.local.json`. Replace the placeholder domains with the actual
origins for your authorized content. Do not commit this file.

From this directory, generate the self-contained JavaScript provider on a PC
using Node.js (no npm install needed):

```sh
mkdir -p generated
node build-provider.mjs config.local.json generated/my-provider.js
```

Import the resulting file exactly as the demo and enable it after review.
The generator refuses to overwrite an existing output file; pick a new
filename for an updated configuration and remove the previous import.

* Provider URLs can be static `baseUrl` or obtained from a JSON/HTML registry.
* The endpoint implements the Stremio stream resource:
  `/stream/movie/tt1234567.json` or
  `/stream/series/tt1234567%3A1%3A2.json`.
* By default the script maps TMDB IDs to IMDb using the existing ARVIO
  `TMDB_API_KEY`; alternatively provide explicit `imdbMap` entries like
  `"movie:42": "tt1234567"`. A provider accepting `tmdb:42` can set
  `"idFormat": "tmdb"` instead.
* HTML registry mode uses `registryFormat: "html"` with an optional CSS
  `registrySelector` and `registryAttribute` (content, href or data-endpoint).
  The registry must declare one endpoint; absolute HTTPS and root-relative URLs
  are supported. Each search reads the registry anew (the QuickJS context is
  recreated for each call). After a request fails, one retry is allowed if
  the trusted registry declares a different approved endpoint.
* Origins are explicit allowlists. Strict document fetch requires the updated
  app runtime, rejects redirects and private/special DNS addresses, and has a
  10-second per-call timeout. It does not execute remotely supplied scripts.
  Media playback is handled by ARVIO's ordinary player, not a local proxy.
* Direct media entries are optional. These map an exact movie/episode key
  to a direct, authorized video URL; no API lookup is required.
* This does not execute arbitrary Node.js addons or port torrent resolution,
  catalogs, subtitles, protected player extraction, or provider settings UI.

## Tests

`node --test provider.test.mjs` runs offline against mocked host bridges.
The tests validate the generated JavaScript contract; Android QuickJS and
actual playback still require device verification.

## In-app configuration

On updated ARVIO-Local, import `provider-configurable.js` directly to set
up a single authorized stream provider without using Node.js. The example
contains placeholder domains only. Open Settings → Plugins → Addon settings
→ the imported provider → Configure. Enter your authorized endpoint or
registry and explicit comma-separated origin allowlists, then save and
enable the provider. The script revalidates the configuration on every run
and returns no streams if it is invalid. No address discovery outside these
origins is performed.

Generated single-provider scripts also expose these fields. Multi-provider or
direct-media configurations expose an advanced JSON field. Older generated
scripts need to be regenerated/imported once to include the new settings
declaration. Subsequent changes only need the in-app form; Restore defaults
resets the draft to the original packaged configuration and takes effect on Save.

## Publish signed updates

The optional publisher tool uses the Node.js standard library only. Keep the
private key offline, not in GitHub or the addon. Generate it once:

```sh
node publish-update.mjs keygen publisher-private.pem publisher-public.hex
```

Stamp the initial configurable JavaScript provider with your own stable identity
and public HTTPS feed URL (replace the example domain):

```sh
node publish-update.mjs stamp-js provider-configurable.js provider-v1.js \
  dev.example.provider 1 https://updates.example.org/release.json publisher-public.hex
node publish-update.mjs sign provider-v1.js release.json \
  dev.example.provider 1 https://updates.example.org/provider-v1.js publisher-private.pem
```

Publish the signed script and feed to the specified HTTPS locations; import
`provider-v1.js` locally once. For version 2, stamp the new **unstamped** source
with version 2 and the same ID, feed, and key; sign it, then replace the hosted
feed after uploading the new package. The app can check/install or opt into
daily checks. Upload the immutable versioned package before the feed so
clients never see a partially published release.

ZIP packages can declare the same update metadata inside manifest.json under
`update`, then be signed using the same `sign` command with a .zip input;
the app enforces matching provider IDs and metadata. No hosting or private key
is provisioned by this tool. Private or authentication-required repositories
are not suitable as direct feeds without a public, authorized HTTPS endpoint.
Existing unsigned addons must be imported as a signed package once (their old
device-local settings are not automatically migrated across this trust change).
