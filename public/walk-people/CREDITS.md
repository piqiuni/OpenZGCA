# Campus pedestrians

Source models, rigs, animations and textures by [Grab3D](https://grab3d.com/models/characters/),
released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

| Local file | Original | Skeleton |
| --- | --- | --- |
| walker.glb | [Man (Rigged)](https://grab3d.com/models/characters/man/) | 54 joints (with articulated fingers) |
| hiker.glb | [Hiker (Rigged)](https://grab3d.com/models/characters/hiker/) | 24 joints |
| older.glb | [Business Woman (Rigged)](https://grab3d.com/models/characters/business-woman/) | 24 joints |

Adapted for OpenZGCA: simplified mesh geometry with border-locked meshoptimizer
(~24K–40K triangles per character), compacted skinned vertex attributes with
normalized weights, resized embedded textures to at most 1024 px JPEG, centered
hip X/Z root motion across `walk` and `run`, and synthesized a seamless
rig-native `idle` clip (ordered `idle`, `walk`, `run`). All model files are
served locally.
