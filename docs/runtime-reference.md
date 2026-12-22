# Local plugins (sideload build)

Open Settings → Plugins → Add repository → Import local file. Select a JavaScript
provider (.js), or a ZIP containing a root manifest.json and JavaScript files.
The selected file is copied into app-private storage, so its original location
is no longer required. Providers are disabled on import; review and enable only
code you trust. No HTTP addon server is required.

Example manifest.json for a ZIP:

```json
{
  "name": "My local providers",
  "version": "1.0.0",
  "scrapers": [
    {
      "id": "test",
      "name": "Test",
      "version": "1.0.0",
      "filename": "provider.js",
      "supportedTypes": ["movie", "tv"]
    }
  ]
}
```

Scripts must implement the existing ARVIO JavaScript provider contract. This
is not a Node.js runtime and cannot directly execute a Stremio SDK server,
install npm packages, or execute CS3 DEX files. Port providers to ARVIO's
QuickJS API first.

Packages accept at most 5 MiB compressed and expanded content, 64 ZIP entries
and 32 providers. Imports are device-specific. Exact duplicate packages are
rejected; to install an updated file, import the new file and remove the old
repository manually. A device must have an Android document picker. The Play
build does not expose local importing.

## Porting Stremio-Lab providers

See [local-provider](../local-provider/README.md) for a ready-to-import
open-film demo and a generator for explicitly authorized HTTP stream APIs.

## Declarative addon settings

A JavaScript provider can declare its settings without executing code, on one
line within the first 20 lines of the script (local .js, ZIP or HTTP JS provider):

```js
// @arvio-settings [{"key":"language","label":"Language","type":"choice","options":["it","en"],"default":"it"},{"key":"enabled","label":"Enable example","type":"boolean","default":true}]
module.exports.getStreams = async function (id, type) {
    const language = SCRAPER_SETTINGS.language;
    // Return authorized streams using this setting.
    return [];
};
```

Open Settings → Plugins → Addon settings → Configure. Supported field types:
`text`, `password`, `boolean`, `integer`, `choice` (options array), and
`json` (a JSON object or array stored as a string, parse with JSON.parse).
Optional fields: `description`, `required`, `default`. The app merges typed
defaults with saved settings; older providers without a declaration continue
to run, but cannot display their own custom form. Passwords are masked in the
form, stored in the app's local preferences (not an encrypted credentials vault)
and not synchronized to the cloud. Never embed a password as a default.
No provider-defined Android UI or arbitrary JavaScript is evaluated for the form.

## Signed local package updates (opt-in)

New local JS or ZIP packages may declare a publisher and immutable update feed.
The original file is the trust anchor: only import a file whose publisher and
code you trust. Automatic updates start **off** for each repository. Open
Settings → Plugins → Signed addon updates to check/install manually or enable
a background check approximately every 24 hours when connected. Android may
defer background work. Packages without a declaration are not polled.

For standalone JS, place a one-line declaration among the first 24 lines:

```js
// @arvio-update {"id":"dev.example.provider","version":1,"feedUrl":"https://updates.example.org/release.json","publicKey":"P256_SPKI_DER_HEX"}
```

For ZIP, declare the same object as the root `update` field in manifest.json.
Use a strictly increasing positive integer version, the same ID, public key,
feed URL, package format and provider IDs in every release. The update feed and
package URL must be canonical public HTTPS, on the same origin, without
redirects, authentication, query strings or fragments. Older unsigned imports
are not silently converted to signed ones.

The feed is a JSON object with `id`, `version`, `format` (js/zip), `packageUrl`,
`sha256` (lowercase hex), and `signature` (lowercase DER ECDSA hex). Sign UTF-8
text joined with LF (no trailing LF): ARVIO-LOCAL-UPDATE-V1, ID, version,
format, package URL, SHA-256. Use SHA256withECDSA with a P-256 key. The app
verifies the signature before downloading the package, verifies SHA-256,
validates package metadata and stages code files before committing all
metadata together. Updates retain installed provider IDs, enable flags
(subject to manifest disable), and previously saved settings. A failed
verification retains the existing installation. This is signature checking,
not a sandbox for untrusted publisher code: signed releases can change what
the provider does, including how it uses its existing settings.

See [the publisher tool](../local-provider/README.md#publish-signed-updates)
for generating keys and signed feeds. Never include private signing keys
in a repository or an addon.

## Local catalog, metadata and stream resources (experimental)

Import `local-provider/demo-local-addon.js` and enable it under Plugins.
The Home catalog, search, native detail and stream requests use the same local
resource handler, with no HTTP listener. Restart the app or refresh Home if the
catalog has not appeared yet. The demo uses an openly licensed Blender film.

A local JS file (or JS entry in a ZIP) may declare a one-line `// @arvio-addon`
JSON manifest in the first 24 lines, as in the demo. This is separate from the
optional `@arvio-settings` and `@arvio-update` declarations. Supported media types
are `movie`, `series`; resources are `catalog`, `meta`, `stream`; catalog extras
are `search`, `skip`. Metadata requires explicit `idPrefixes`. The provider
exports `module.exports.handleResource = async ({ resource, type, id, extra }) => ...`.
Return `{metas:[...]}`, `{meta: {...}}` (or `null`) and `{streams:[...]}` for the
respective resources. These follow the existing Stremio response models in
`StreamApi.kt`. `extra` values are strings. Existing `getStreams` providers are
unchanged; resource-mode providers must use `handleResource` instead. Do not
return arbitrary URLs from untrusted sources or access content without permission.

This is not a Node.js emulator. Port filesystem, environment, Node networking,
buffer and server dependencies to injected settings and the native fetch bridge;
use strict public-only fetch for authorized HTTP endpoints. State is recreated for
each resource call. Virtual addon entries are derived from locally installed files,
not installed via remote URLs. Remove the package under Plugins; disabling a
provider under Addons removes it from the active addon list but keeps the local package; re-enable it under Plugins.
Resource-mode support is experimental until verified on Android. No website-specific
adapter is bundled. Catalog order may sync like other catalog preferences, but
local scripts must be installed independently on each device.
