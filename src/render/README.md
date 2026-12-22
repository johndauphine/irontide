# Render: notes for other areas

**Units** (`lighting.js`). The sun is a directional light of intensity 10 with `SUN_COLOR`. The unoccluded sky has a mean
radiance of 0.62, so open ground gets a sky irradiance of 1.95. A material with a `lightMap` takes its diffuse ambient
light only from the lightmap (irradiance in these units). Sunlight is added in real time, so bake indirect light and sky only.

**Baking in Blender.** `python -I src/render/sky_build.py` writes `/tmp/render/sky_bake.hdr`: the game's sky without the sun
disc, mean radiance 1. Use it as the world texture with strength 0.62 and a sun lamp of strength 10 with `SUN_COLOR`
(Blender's sun strength is irradiance, the same as here). three.js x, y, z is Blender x, -z, y. In a three.js equirect map
u = atan2(z, x) / 2pi + 0.5; check the rotation with a sphere before a long bake.

**Without a lightmap** objects are lit by a probe grid that measures sky visibility when the level is ready.

**Shadows.** Set `castShadow` and `receiveShadow` as usual. Casters that exist at `engine:ready` go into a static map that is
drawn once. If one of them moves or is removed, the map is redrawn by itself, but that costs one slow frame, so mark things that
will move with `mesh.userData.shadow = 'dynamic'`. Hiding a static object keeps its shadow; set
`ctx.render.shadows.dirty = true` after you hide one for good. Static objects must be visible at `engine:ready`.

**Transparent effects.** Additive materials need `fog: false`. `ctx.render.particleDepth` is filled just before the first
transparent object. Give soft particles a `renderOrder` above -1e6 (any normal value). Colours are linear HDR: sunlit
white is about 3, the sky about 0.6, so fire and flashes need 10 to 100.

**New objects.** Call `await ctx.render.warmUp(object)` at load (`{ view: true }` for the first-person scene) so that the
first appearance does not stall. Never add lights while playing. Use `ctx.render.addLight`.

`?profile` in the URL fills `ctx.render.info().gpu` with GPU milliseconds per pass.
