# Irontide for Windows ARM64

[Play in the browser](https://johndauphine.github.io/irontide/) for the primary version. Cold Harbour also runs locally in Godot 4.8 with keyboard and mouse. The desktop build needs neither a server nor an editor.

## Play

After building from source (see [Rebuild](#rebuild)), double-click **Play.cmd** or **build\Irontide.exe**, choose Afternoon or Dusk, then **Deploy**. `Irontide.exe` holds the whole game. Pass `credits` along with every copy, because it holds the licences. The game remembers settings and best scores in Godot's per-user storage.

- **Ultra** (Forward+ only) uses the largest shadow maps, reflections of everything in puddles, close-up relief in brick and concrete, and the densest effects. Automatic picks it on dedicated GPUs and RTX devices. **High** uses full resolution, filtered sun shadows, ambient occlusion, screen-space reflections and bloom. Both use 4× MSAA, or 2× above 1600 lines. Press **F3** to check the renderer and FPS.
- On High and Ultra the 3D picture drops to as little as 60% of the window's resolution when needed to hold 60 frames a second, and is then sharpened. Menus and text always keep every pixel. `world/pace.gd` does this.
- **Medium** uses 85% resolution, 2× MSAA, nearer shadows and fewer effects. **Low** uses 67% resolution, smaller texture mips and fewer particles. It disables shadow maps and the extra screen effects.
- Run `build\Irontide.exe --rendering-method forward_plus --rendering-driver vulkan -- --quality-plus` to start in the highest preset even when a different preset is saved. Opening the game leaves saved preferences intact.
- High and Ultra load walls, ground, props, fences and plants at twice the browser's texture size when the build has them (see [Rebuild](#rebuild)). They take 0.9 GB of disk and 0.7 GB more graphics memory, and cost no measurable frame rate on an RTX Spark N1X. Medium and Low keep the browser's textures. Add `--web-textures` after the `--` to compare.
- At dusk on Ultra the lamps are real lights, and the three nearest cast shadows. Add `--no-live-light` after the `--` to compare without them. They cost 3 to 5 ms a frame at 2880 x 1800 on an RTX Spark N1X, and the resolution above drops further to make up for it. The afternoon does not change. `world/live_light.gd` lists what else was tried.
- **Play-Compatibility.cmd** starts the same build with OpenGL 3.3 and S3TC instead of the default Vulkan path. Try this with Low on a lower-power GPU.
- **F5** switches between first-person and over-the-shoulder cameras. **F11** toggles fullscreen. Esc or P pauses. Hold Tab for mission statistics.
- The menus, the display and their settings are the browser's own. `tools/interface.mjs` reads the icons, texts, key bindings, map and fonts from `src/ui`, and `desktop/ui` draws them. The desktop adds a Display setting and Quit game. **Quality preset** starts at Automatic, which picks a preset for this computer's graphics.
- WASD moves. Shift sprints, double-tap Shift for tactical sprint. Space jumps or mantles. C or Ctrl crouches or slides. Move into a ladder to climb.
- Fire and aim with the mouse buttons. R reloads. Q or the wheel swaps weapons. 1–3 select slots. B changes fire mode and T inspects.
- G throws a frag, H throws smoke, V strikes. Hold E or F at a crate or the relay. A stocked player can requisition a third gun after the yard.

## Xbox controller

Connect a controller recognized by Windows, then use the left stick or D-pad to move through menus. Press **A** to choose, **B** to go back, and **Menu** to pause or resume. **LB** and **RB** switch tabs in Settings. Holding a direction repeats after 0.4 seconds.

| Control | Action |
| --- | --- |
| Left stick / right stick | Move at analog speed / look |
| Click left stick (L3) | Sprint while moving forward. Double-click for tactical sprint |
| A / B | Jump, mantle or leave a ladder / crouch or slide |
| LT / RT | Aim down sights / fire |
| X | Reload straight away, or tap to reload and hold to interact at a crate or relay |
| Y / D-pad right | Swap to the last weapon / cycle all slots |
| LB / RB | Throw smoke / throw a frag. Hold to prime, release to throw |
| Click right stick (R3) | Melee |
| D-pad up / left / down | Inspect / change fire mode / switch first and third person |
| View | Hold for mission stats |

In **Settings → Controller**, adjust stick sensitivity, the radial dead zone (12% by default), aiming sensitivity, vertical inversion, hold or toggle for aiming and crouch, aim assist and vibration. Aim assist slows the stick near a visible target and follows part of its lateral movement while you move or aim. Mouse aim receives no assist. Vibration uses the two grip motors when supported by the device and driver. Godot 4.8 has no separate trigger motor control.

Hints follow the last device used. Unplugging the active controller pauses play. Reconnect and press **A** to resume, or continue with keyboard and mouse. Release any buttons held across the menu before using them again.

## Rebuild

Run `./desktop/Build.ps1 -Check` from the repository root in PowerShell 7 after the initial setup below. Use `-Stage` to export to `desktop/build-next` while a game from `build` is running. Use `-SkipBake` for Godot-only edits. Add `-Share` to make the downloads `desktop/share/Irontide-Windows-ARM64.zip` and `Irontide-Windows-x64.zip`, the second for Intel and AMD computers. It needs `templates/windows_release_x86_64.exe` too, given with `-TemplateX64` or placed in `desktop/.tools`. No web build or system installation is needed to play.

For a fresh checkout, install Node 24 and the project's existing dependencies at the repository root. The desktop bake uses a private Playwright Core install and local Microsoft Edge to draw the web game's painted hardware and signs. Download the [official Godot 4.8 Windows ARM64 editor and matching templates](https://godotengine.org/download/archive/4.8-stable/), then extract the editor and `templates/windows_release_arm64.exe`.

```powershell
npm ci
npm install --prefix desktop/.tools --ignore-scripts --no-audit --no-fund playwright-core@1.66.1
./desktop/Build.ps1 -Check -Godot 'C:\tools\Godot_v4.8-stable_windows_arm64_console.exe' -Template 'C:\tools\templates\windows_release_arm64.exe'
```

For the sharper textures of High and Ultra, run `node desktop/tools/originals.mjs` once before building. It fetches about 1.5 GB of CC0 originals from Poly Haven, the library the browser's textures came from, into `desktop/.tools/originals`. The build then packs them with `tools/sharpen.gd`. A `-SkipBake` build packs them only if there is no pack yet. Without the originals the game uses the browser's textures on every preset.

The optional `-Node` switch selects a portable Node executable. The build reads shared mission, tuning, weapon, AI and art sources. It creates a private Vite reference under `desktop/.tools`, decodes Saltworks, adapts the web material shader blocks and samples the actual animation and physics code. Repeat the bake after changing browser sources. The generated data, captures, build folders and tools cache stay out of Git and the web distribution. Open `desktop/project.godot` in Godot after the first bake.

## Verify

`-Check` compares the camera, hand and weapon transforms, soldier poses, hit capsules and directional falls against the JavaScript reference. It tests props and smoke, checks camera transitions, and runs the mission with accelerated travel between objectives. `./desktop/Play.cmd --check` repeats the mission test on the exported game. See `desktop/captures/Launch.log`.

The same checks compare controller readings, vibration requests and aim assist against the web modules. Run `./desktop/build/Irontide.exe --fixed-fps 60 -- --gamepad` for a separate controller test in the exported game. It injects Godot input events, uses simulated connections and skips travel between mission objectives. It leaves preferences and physical motors alone. Add `--screens` after `--gamepad` to save controller UI examples under `desktop/captures`.

To compare the running web and native games, use the repository root. Each diagnostic exits automatically. Start one at a time.

```powershell
npm run build
node desktop/tools/compare-web.mjs
node desktop/tools/compare-web.mjs --death
Start-Process ./desktop/build/Irontide.exe -Wait -ArgumentList '--no-focus --audio-driver Dummy --resolution 1280x720 --fixed-fps 60 -- --paired'
Start-Process ./desktop/build/Irontide.exe -Wait -ArgumentList '--no-focus --audio-driver Dummy --resolution 1280x720 --fixed-fps 60 -- --death'
node desktop/tools/proof.mjs
```

Open `desktop/captures/paired/Compare.html` and `desktop/captures/death/Rifleman.html` alongside their PNGs. The comparison uses two 1280 × 720 views, 60 Hz simulation, a fixed afternoon and real reload, firing, swap and fatal-hit events. The other weapon poses use each game's scrub controls. The rifleman starts from the same neutral aim with random posture and grip variation fixed. The observer uses a fixed camera with motion blur off. The optional lighting comparison also needs earlier desktop captures named `baseline-<pose>.png` and their matching `baseline.json` in `desktop/captures/paired`. Historical captures are local to the machine that made them.

The build checks also run a combat regression. To repeat it in the exported game, run `./desktop/build/Irontide.exe --fixed-fps 60 -- --combat` from the repository root. It exercises 24 live carbine kills spaced far enough apart for bodies to expire. It verifies kill credit and cleanup without saving settings or scores.

`Irontide.exe --resolution 1600x900 --fixed-fps 60 -- --look` photographs every menu page, the display in a fight and nine places into `desktop/captures/look`. Add `pages`, `play` or `places` for one set, or `soldiers` for close views of each kind of soldier.

`./desktop/Play.cmd --capture` records afternoon and dusk stills. Run `./desktop/build/Irontide.exe --resolution 1440x810 --disable-vsync --log-file desktop/captures/benchmark.log -- --benchmark` for short uncapped runs. Each pass warms up for 80 frames and times 360. Benchmarks keep the resolution fixed. Add `--adapt` to let it follow the load as in play. `--ultra` measures that preset only, and `--dusk` measures at dusk. Three passes use a fixed five-soldier scene, followed by Medium and High with active AI. The camera stays at the yard spawn.

## Differences to expect

AI decisions, incidental particles, the sound mix (reverb and distance filtering) and surface shading can differ. Native falls blend into 280 trajectories sampled from the browser's Rapier simulation. Steep ground, obstructions and unsupported velocities use Godot joints, so the landing pose can differ. Props wake on hits and blasts. Ambient emission patterns repeat every 48 seconds. Screen-space lighting and reflections depend on what is visible to the camera. The music is the browser's five layers, mixed by the same curves. Soldiers cry out when they fall, but do not shout to each other.
