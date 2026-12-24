# OpenZGCA desk object models

The GLB files in this directory are locally packaged copies of Poly Haven
models released under CC0 1.0 Universal. They are loaded only when a matching
desk object is selected; the procedural versions remain available as a
fallback.

- Source and contributor credits: `sources.json`
- Upstream provider: <https://polyhaven.com/models>
- License: <https://creativecommons.org/publicdomain/zero/1.0/>
- Rebuild command: `node tools/fetch_desk_assets.mjs`

The build script downloads the 1k glTF package, embeds its textures into a
single GLB, and records the exact source and author metadata.
