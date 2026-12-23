# IRONTIDE: shared contract

A single-player, first-person shooter in Three.js r188 (WebGL2). The quality bar is a current
Call of Duty, with original names, map and branding. **Never use Call of Duty names, logos or assets.**

**Setting:** "Saltworks", an abandoned harbour depot in late-afternoon sun. Close to mid-range combat across a
container yard, a factory hall, a market street with apartment facades and a rooftop route, about 90 x 70 m.
The player is one operator who holds the depot against waves of soldiers and completes objectives between them.

**Look:** photoreal, warm low sun, cool shadows, hazy depth, dust in the air, strong contrast, grounded colours.
Reference pictures (private, never copy into the repo): `/home/user/refs/*.jpg`.

**Player's machine:** a laptop with an integrated GPU (Snapdragon X, Adreno). At `high`, 1080p, stay under about
350 draw calls, 1.2 M triangles in view and 400 MB of texture memory. Instance, merge, LOD and cull. Avoid shaders that
loop heavily per pixel. The download (all of `public/assets`) must stay under 180 MB; budgets are in the ownership table.

## Rules

1. Edit only the files you own. If you need a change elsewhere, describe it in your final report.
2. Every module, class and exported function has a doc comment. Comment the reasons, not the obvious.
3. No `console.*`, no Python `print`. Use `createLogger(scope)` and `logging`.
4. Never throw in per-frame code. Avoid allocating in per-frame code: reuse vectors and pool objects.
5. Units are metres and seconds, Y up, -Z forward. Constants come from `src/shared/constants.js`.
6. Systems reach each other only through `ctx` and events. Other systems may be missing, so write `ctx.fx?.impact(...)`.
7. Check your own work by looking at captures: `python tools/capture.py --help`. Use `only=` to load few systems.
   Keep each capture small. Four CPU cores and a software renderer are shared by everyone.
8. Wrap Blender bakes and other heavy jobs in `tools/heavy.sh`. Use at most 3 threads.
9. Asset scripts are Python in `tools/`, rerunnable, and write to `public/assets/<area>/`. Sources live in `/tmp/dl`.
   Blender 5.3 is available as `import bpy`. Credit each source in `docs/credits/<area>.md` (author, licence, URL).
   Accept only CC0, CC BY, MIT or similar licences. No non-commercial ones.
10. Prefer GLB with meshopt compression and WebP textures (`npx gltfpack`, or Blender export). Keep hero assets at 2K.
11. Commit often, only your own paths: `git add <paths> && git commit -m "..." -- <paths>`. If the index is locked, retry.
12. Keep tool output short. Put scratch files in `/tmp/<area>/`.

## System shape

```js
export default class FxSystem {
  constructor(ctx) {}           // store ctx, no heavy work
  async init() {}               // load assets, subscribe to events
  fixedUpdate(step) {}          // 60 Hz simulation, optional
  update(dt, time) {}           // once per frame, dt is 0 while paused
  lateUpdate(dt, time) {}       // after every update, optional
}
```
Order: ui, render, physics, world, player, weapons, enemies, fx, audio, mode.

## ctx

| Key | API that others rely on |
| --- | --- |
| `scene`, `camera` | World scene and camera. The player owns the camera transform, unless `ctx.freeCamera` is set. |
| `viewScene`, `viewCamera` | Arms and gun, drawn after the world with cleared depth. `viewCamera` sits at the origin looking down -Z. The render system copies the world lighting into it, rotated by the camera. |
| `render` | `draw(dt)`, `sun` (DirectionalLight), `setAds(0..1, focusDistance)`, `pulse({flash, damage, blur, desaturate})`, `addLight(position, color, intensity, seconds)` for pooled short-lived lights, `particleDepth` (depth texture for soft particles), `info()` with draw calls and triangles |
| `physics` | `raycast(origin, direction, maxDistance, {mask, exclude}) -> {point, normal, distance, surface, kind: 'static'/'prop'/'enemy', ref, bone} or null`; `addStatic(mesh, surface)`; `addProp(mesh, {shape, mass, surface}) -> body`; `explode(center, radius, impulse)`; `applyImpulse(hit, impulse)`; `RAPIER`, `world`; `createCharacter({radius, height, position, group}) -> {move(delta, step), position, grounded, setHeight(h)}` |
| `world` | `views` (named free cameras), `spawns.player`, `spawns.enemy[]`, `cover[] {position, normal, high}`, `objectives[]`, `findPath(from, to) -> Vector3[]`, `lineOfSight(a, b)`, `playable(position)` |
| `player` | `position` (feet), `eye`, `velocity`, `yaw`, `pitch`, `stance` ('stand','crouch','slide'), `sprinting`, `grounded`, `ads` (0..1, set by weapons), `health`, `maxHealth`, `alive`, `damage(amount, from, source)`, `addRecoil(pitch, yaw)`, `addShake(amplitude, seconds)`, `respawn()`, `thirdPerson` (the camera is behind the operator), `aimLine(origin, direction)` (a shot from the eye to what lies under the crosshair, in either view), `body` (the operator on screen) |
| `weapons` | `current {id, name, ammo, reserve, magazine, mode, spread, reloading}`, `slots[]`, `grenades`, `smokes`, `smokeBetween(a, b)` (smoke hides b from a), `give(id)`, `refill()`, `muzzleWorld(target)` |
| `enemies` | `spawn(position, type) -> enemy`, `list` (living), `clear()`, enemy: `{position, head, alive, health, type, hit({damage, point, direction, bone, source})}` |
| `fx` | `impact({point, normal, surface, direction})`, `muzzle({position, direction, view, scale})`, `tracer(from, to)`, `casing({position, velocity, view})`, `explosion(position, radius)`, `blood({point, direction})`, `smoke(position, seconds)` |
| `audio` | `play(name, {position, volume, rate})`, `setMusic(intensity 0..1)`, `unlock()` |
| `ui` | `notify(text)`, `setObjective(text, progress)`, `showScreen(name)`, `marker(id, position, label)` |
| `mode` | `state` ('menu','playing','paused','dead','won'), `wave`, `score`, `kills`, `start()`, `restart()` |

## Input devices

`ctx.input` merges keyboard, mouse and controller into named actions, so systems never ask which device was used. The
exceptions are button hints, vibration (`src/core/haptics.js`) and aim assist (`src/player/AimAssist.js`), which read
`input.usingPad`. The button table is in `src/core/gamepad.js`. X both reloads and interacts: `ui.prompt` sets
`input.offered`, and from then on a tap reloads and a hold is `use`.

## Camera views

The setting `cameraView` is `first` or `third`. Only the picture differs: the eye, `yaw`, `pitch`, movement, recoil, damage and
what soldiers see are the same in both. So take the position of the player from `player.eye` or `player.position`, never from
`camera.position`, and take the line of a shot from `player.aimLine` while `player.thirdPerson` is true.

## Events (`ctx.events`)

| Name | Payload | From |
| --- | --- | --- |
| `weapon:fired` | `{weapon, origin, direction, hits:[raycast hit], suppressed}` | weapons |
| `weapon:reload` | `{weapon, phase:'start'/'magout'/'magin'/'charge'/'end', empty}` | weapons |
| `weapon:switch`, `weapon:empty`, `weapon:ads`, `weapon:firemode` | `{weapon, active?, mode?}` | weapons |
| `grenade:thrown`, `grenade:bounce`, `explosion` | `{position, radius?, damage?, source}`, grenades also `kind: 'frag'/'smoke'` | weapons, world |
| `grenade:smoke` | `{position, seconds, radius, source}` when a cloud starts | weapons |
| `enemy:fired` | `{enemy, origin, direction, end}` | enemies |
| `enemy:hit`, `enemy:killed` | `{enemy, point, bone, headshot, damage, source}` | enemies |
| `enemy:bark` | `{enemy, kind:'contact'/'reload'/'grenade'/'flank'/'down'}` | enemies |
| `player:damaged`, `player:died`, `player:respawned` | `{amount, from, health}` | player |
| `player:step`, `player:land`, `player:jump`, `player:slide` | `{surface, speed, foot}` | player |
| `mode:state`, `mode:wave`, `mode:score`, `mode:objective` | `{state / wave / points, reason / text, progress}` | mode |
| `settings:changed`, `input:lock`, `input:lockfailed` | `{key, value} / {locked}` | core |
| `input:padlost` | `{wasInUse}` when the controller disconnects | core |
| `assets:progress` | `{finished, requested, bytes, total}` | core |
| `assets:retry`, `assets:failed` | `{path, reason, attempt, attempts}` / `{path, reason, attempts}` | core |
| `engine:system`, `engine:systemfailed`, `engine:ready`, `engine:failed` | `{key, error?}` | core |
| `render:progress` | `{progress}` 0..1 while light and shaders are prepared | render |

Hit chain: weapons raycasts, then calls `enemy.hit(...)` when `kind === 'enemy'`, or `physics.applyImpulse` for props,
and emits `weapon:fired`. fx and audio react to events and are not called for things that an event already covers,
except `fx.muzzle`, `fx.casing` and `fx.tracer`, which weapons and enemies call directly with exact positions.
fx draws impacts from `weapon:fired` hits and blood from `enemy:hit`.

## Ownership and download budget

| Area | Files | Budget |
| --- | --- | --- |
| level | `src/world`, `tools/level_*`, `public/assets/level` | 90 MB |
| render | `src/render`, `public/assets/sky` | 12 MB |
| weapons | `src/weapons`, `tools/weapons_*`, `public/assets/weapons` | 25 MB |
| enemies | `src/enemies`, `tools/enemies_*`, `public/assets/enemies` | 25 MB |
| movement | `src/physics`, `src/player` | none |
| fx | `src/fx`, `tools/fx_*`, `public/assets/fx` | 10 MB |
| audio | `src/audio`, `tools/audio_*`, `public/assets/audio` | 12 MB |
| ui | `src/ui`, `src/game`, `public/assets/ui` | 3 MB |
| lead | everything else | |

## Asset sources already located (all reachable with git)

`/tmp/fetch.sh OWNER/REPO /tmp/dl/NAME '/pattern' ...` does a sparse fetch of single paths. List a repo first with
`git clone --filter=blob:none --no-checkout --depth 1` and `git ls-tree -r --name-only HEAD`.
- `github.com/zuujis-cc0/*`: CC0 mirrors of Poly Haven and ambientCG (models in 1k/2k glTF, PBR textures, HDRIs, decals)
  and OpenGameArt. Topic index with repo names: `/tmp/dl/cat/topics/*.md`. A listed repo sometimes has a numbered sibling.
- `/tmp/dl/fcw`: PBR gun GLBs (split body, bolt, magazine; origin at the grip, muzzle -Z), attachments, gun sounds. `CREDITS.md` there.
- `/tmp/dl/rb`: Microsoft Rocketbox (MIT) soldiers, and `Assets/Animations/**` motion capture for the same skeleton.
- `/tmp/dl/fak`: CC0 field recordings of real firearms and footsteps.
