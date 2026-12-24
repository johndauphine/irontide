# Irontide for Windows ARM64

[Play in the browser](https://johndauphine.github.io/irontide/) for the primary version. Cold Harbour also runs locally in Godot 4.8 with keyboard and mouse. The desktop build needs neither a server nor an editor.

## Play

After building from source (see [Rebuild](#rebuild)), double-click **Play.cmd** or **build\Irontide.exe**, choose Afternoon or Dusk, then **Deploy**. Keep the executable, matching `Irontide.pck` and `credits` together. The game remembers settings and best scores in Godot's per-user storage.

- **Quality +** uses Forward+ at full resolution, 4× MSAA, filtered sun shadows, ambient occlusion, indirect light, screen-space reflections and bloom. It is the first-run choice on dedicated GPUs and RTX devices. Press **F3** to check the renderer and FPS.
- **Balanced** uses 85% resolution, 2× MSAA, nearer shadows and fewer effects. **Performance** uses 67% resolution, smaller texture mips and fewer particles. It disables shadow maps and the extra screen effects.
- Run `build\Irontide.exe --rendering-method forward_plus --rendering-driver vulkan -- --quality-plus` to start in Quality + even when a different preset is saved. Opening the game leaves saved preferences intact.
- **Play-Compatibility.cmd** starts the same build with OpenGL 3.3 and S3TC instead of the default Vulkan path. Try this with Performance on a lower-power GPU. The top OpenGL preset is called Quality.
- **F5** switches between first-person and over-the-shoulder cameras. **F11** toggles fullscreen. Esc or P pauses. Settings include field of view, sensitivity and head bob.
- WASD moves. Shift sprints, double-tap Shift for tactical sprint. Space jumps or mantles. C or Ctrl crouches or slides. Move into a ladder to climb.
- Fire and aim with the mouse buttons. R reloads. Q or the wheel swaps weapons. 1–3 select slots. B changes fire mode and T inspects.
- G throws a frag, H throws smoke, V strikes. Hold E or F at a crate or the relay. A stocked player can requisition a third gun after the yard.

## Rebuild

Run `./desktop/Build.ps1 -Check` from the repository root in PowerShell 7 after the initial setup below. Use `-Stage` to export to `desktop/build-next` while a game from `build` is running. Use `-SkipBake` for Godot-only edits. No web build or system installation is needed to play.

For a fresh checkout, install Node 24 and the project's existing dependencies at the repository root. The desktop bake uses a private Playwright Core install and local Microsoft Edge to draw the web game's painted hardware and signs. Download the [official Godot 4.8 Windows ARM64 editor and matching templates](https://godotengine.org/download/archive/4.8-stable/), then extract the editor and `templates/windows_release_arm64.exe`.

```powershell
npm ci
npm install --prefix desktop/.tools --ignore-scripts --no-audit --no-fund playwright-core@1.66.1
./desktop/Build.ps1 -Check -Godot 'C:\tools\Godot_v4.8-stable_windows_arm64_console.exe' -Template 'C:\tools\templates\windows_release_arm64.exe'
```

The optional `-Node` switch selects a portable Node executable. The build reads shared mission, tuning, weapon, AI and art sources. It creates a private Vite reference under `desktop/.tools`, decodes Saltworks, adapts the web material shader blocks and samples the actual animation and physics code. Repeat the bake after changing browser sources. The generated data, captures, build folders and tools cache stay out of Git and the web distribution. Open `desktop/project.godot` in Godot after the first bake.

## Verify

`-Check` compares the camera, hand and weapon transforms, soldier poses, hit capsules and directional falls against the JavaScript reference. It tests props and smoke, checks camera transitions, and runs the mission with accelerated travel between objectives. `./desktop/Play.cmd --check` repeats the mission test on the exported game. See `desktop/captures/Launch.log`.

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

`./desktop/Play.cmd --capture` records afternoon and dusk stills. Run `./desktop/build/Irontide.exe --resolution 1440x810 --disable-vsync --log-file desktop/captures/benchmark.log -- --benchmark` for short uncapped runs. Each pass warms up for 80 frames and times 360. Three passes use a fixed five-soldier scene, followed by Balanced and Quality with active AI. The camera stays at the yard spawn.

## Differences to expect

The web version retains gamepad support. AI decisions, incidental particles, the sound mix and surface shading can differ. Native falls blend into 280 trajectories sampled from the browser's Rapier simulation. Steep ground, obstructions and unsupported velocities use Godot joints, so the landing pose can differ. Props wake on hits and blasts. Ambient emission patterns repeat every 48 seconds. Screen-space lighting and reflections depend on what is visible to the camera. The desktop copy uses existing effects and ambience without music.
