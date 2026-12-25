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

**Contact and contrast.** High and Ultra use the existing nine static sun samples. Each tap follows the slope of the
receiving face so the shadow stays closer to its caster. The geometric normal keeps small bumps from moving the
shadow. Grazing angles keep a conservative bias. The moving atlas, map sizes and blocker search are unchanged.
The eight ambient occlusion samples cover a wider area while the inner samples stay near contact. The extra reach
fades indoors and at dusk. The first-person gun keeps its own radius. Daylight fill is reduced only on bright bakes.

**Close surfaces.** `applySettings()` writes `ironDetail` for the level materials. High traces at most four steps into
nearby masonry, Ultra eight. Both use the existing roughness array and fade relief from 4 to 11 metres and toward
grazing angles. Brick uses pale mortar and the occlusion channel because the facade kit has no displacement map.
Use named layer entries in `RELIEF` in `src/world/shaders.js` only for tiling wall materials. Glass and atlas trims
must keep their UVs. Fine normals reuse the level noise up to 9 metres. On ground they fade with wetness and never
enter the mirror distortion. Low, Medium and automatic load shedding skip the height trace and extra noise reads.

**Visual checks.** Compare the same preset and time at `yard` (yellow container edge and puddles), `street`
(cable reel and doors), `containers` (diagonal shadows), and `factory` (dark catwalk). Repeat at dusk. For a
grazing look at the brick joints, load `?harness=1&only=render,world&quality=ultra`, wait for `__game.ready` and run

```js
__game.freeCamera({ position: [-16.45, 1.55, 10.95], target: [-14.9, 1.6, 10], fov: 68, hideViewmodel: true });
__game.step(2);
__game.render();
```

**Transparent effects.** Additive materials need `fog: false`. `ctx.render.particleDepth` is filled just before the first
transparent object. Give soft particles a `renderOrder` above -1e6 (any normal value). Colours are linear HDR: sunlit
white is about 3, the sky about 0.6, so fire and flashes need 10 to 100.

**New objects.** Call `await ctx.render.warmUp(object)` at load (`{ view: true }` for the first-person scene) so that the
first appearance does not stall. Never add lights while playing. Use `ctx.render.addLight`.

**Picture colours.** `SUN_TINT` and `SUN_GAIN` in `lighting.js` make the sun redder and stronger on screen than in the
bake, so a change of mood needs no new bake.

**Loading.** The engine awaits `render.prepare()` before `engine:ready`: static shadows and probes over many frames, shaders,
textures (uncompressed ones over 1K are halved, see `shrink.js`), and on the first start a benchmark that picks the preset.

**4K High.** When the WebGL drawing buffer reaches 3840 pixels on the long edge and 2160 on the short edge,
High starts at 80% of each output dimension with scene MSAA off and SMAA on. The canvas stays full size.
For example, a 2560 × 1440 CSS viewport at the 1.5 pixel-ratio cap gives 3840 × 2160 output and a
3072 × 1728 scene. Automatic scaling can drop below 80% and recover up to it. Smaller buffers and all
other presets keep their CSS-based sizing and usual antialiasing.

**Measuring.** `?stats=1` shows a readout, `?bench=1` tours the views for 40 s per preset (`&seconds=` changes that) and
shows a table. `info()` covers one frame with all passes; `draws` counts the parts of multi-draws.

`?profile` in the URL fills `ctx.render.info().gpu` with GPU milliseconds per pass.

### Combat benchmark and texture storage

Use the same hardware, browser and production build settings for every run. Start a preview with
`npm run build` and `npm run preview -- --host 127.0.0.1`. With Playwright for Node available and Edge
installed, run the following from the repository root. Change the URL if the port is busy. Set
`BROWSER_CHANNEL` to use another installed Chromium channel.

```sh
node tools/bench_combat.mjs trace http://127.0.0.1:4173/ shots/combat
node tools/bench_combat.mjs time http://127.0.0.1:4173/ shots/combat/run1
node tools/bench_combat.mjs uncapped http://127.0.0.1:4173/ shots/combat/uncapped1
```

The harness runs all systems at High, 1920 × 1080, scale 1. It uses a fixed 1/60 s simulation tick per
frame and a seeded yard fight with mission waves, three extra hostiles, strafing, aiming, fire, a grenade
and two weapon changes. The player is invulnerable to keep the fight going. Each run warms 264 frames
then measures 420. Verify the GPU string, sample count, combat counters, scale and errors in the JSON.
Use fresh output directories and alternate the builds for at least three runs each. Timing samples are
wall-clock intervals between animation frames and include browser pacing. `uncapped` requests no browser
frame limit or GPU vsync for that process. These numbers describe headless throughput. Display latency is unmeasured.

Only `trace` wraps WebGL allocation and deletion calls. It saves live texture and renderbuffer sizes,
per-frame totals, a peak reset at the end of warm-up, then a separate peak for a five-weapon inventory
exercise. The PNGs and quality switches are outside the timing runs. Compare scenes at the same camera
pose. Ambient particles may vary slightly. All storage figures are nominal bytes. Divide by 1,048,576
for MiB. WebGL cannot report physical residency, driver alignment, retained driver copies or the cost
of the window compositor. The tool measures the game's WebGL2 context and excludes the swap chain,
CPU images, geometry and unrelated browser allocations. Check `unknown` and the reported GL errors
before trusting a new format or device.

The cheaper in-game `textureMemory()` estimates live storage by WebGL handle, including hidden preloads,
cube faces, compressed mip chains, depth and MSAA. Keep the following lifetimes in sync with the passes.

- Sun and probe targets use external depth-only framebuffers. Their depth textures still belong to three.
- With separate MSAA renderbuffers, the scene's resolve texture holds the particle depth until the final
  resolve. Other paths use a separate copy to prevent a framebuffer feedback loop.
- The occlusion scratch image is free for near blur after smoothing. SMAA finishes reading edges before
  its final blend, so the blend can overwrite those edges. Recheck these dependencies when upgrading three.
- Packed weapon maps preserve all six source channels. The normal's Z component lives in the surface
  texture's alpha so its filtered value survives at every distance. Soldiers use the level's native
  S3TC transcode on supported hardware. Its rounding can differ from BC7. Texture sizes stay unchanged.
