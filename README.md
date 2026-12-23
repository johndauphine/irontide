# IRONTIDE

An original first-person shooter that runs in the browser, built with Three.js. You hold Saltworks, an abandoned
harbour depot, against waves of soldiers. IRONTIDE is a working title, and the game is in development.

Choose **Afternoon** or **Dusk** under **Time of day** before deploying. The six-stage Cold Harbour mission
takes you through the yard, cargo terminal, crane controls, relay cabinet, market and quay. Hold E or F to use
the supply crates or arm the relay charge. After the yard, a stocked operator can take a third weapon at a crate.

**Play:** https://johndauphine.github.io/irontide/ (desktop browser, keyboard and mouse or gamepad, about 125 MB)

## Controls

| Action | Keyboard and mouse | Xbox controller |
| --- | --- | --- |
| Move, look | W A S D, mouse | Left stick, right stick |
| Fire, aim | Left button, right button | RT, LT |
| Sprint, jump or climb, crouch or slide | Shift, Space, C | L3, A, B |
| Reload, swap, select weapon | R, Q, 1 to 3 or mouse wheel | X, Y, D-pad right |
| Frag, smoke | G, H | RB, LB |
| Melee, use | V, hold E or F | R3, hold X |
| Fire mode, inspect, pause | B, T, P | D-pad left, D-pad up, Menu |
| First or third person | Settings | D-pad down |

The controller follows the default button layout of Call of Duty.

Connect the controller by cable or Bluetooth and press any button, since browsers hide a controller until then. The
menus work with it too. Stick sensitivity, dead zone, aim assist and vibration are under **Settings > Controller**.

The game starts in first person. For an over-the-shoulder view, choose **Third person** under **Settings > Graphics >
Camera view**, also in the middle of a mission. Aiming through a magnifying scope still goes to the eye. When the
crosshair turns into a red X, something close to your operator blocks the shot.

## Run it on your computer

Needs Node 22.12+ or Node 24 and npm.

```bash
npm ci
npm run dev      # http://127.0.0.1:5173
npm run build    # static site in dist/
npm run preview  # local preview of dist/
npm test         # movement, level traversal, combat, controller, mission and rendering checks
```

Use `?view=third` or `?view=first` to choose the camera view, and `?lighting=dusk` or `?lighting=afternoon` to open a particular lighting setup. Other useful URL
parameters include `?quality=low|medium|high|ultra`, `?log=debug` and `?autostart=1`. Reload after changing
the quality preset to apply its texture sizes.

For a browser progression test on a machine set up for the Python capture tool, run
`python tools/capture.py --script tools/smoke_mission.js --params "menu=1&lighting=dusk"`.
It runs all six phases, including the defense timers, extraction and replay. It teleports between objectives
and applies damage automatically to test progression independently of aiming and difficulty.
`--script tools/smoke_gamepad.js --params "menu=1"` plays with a simulated Xbox controller in the same way.

## How it is organised

| Path | Contents |
| --- | --- |
| `src/core` | Engine loop, input, settings, assets, events, logging |
| `src/render` | HDR pipeline, sun shadows, sky, fog, post-processing |
| `src/world`, `src/physics`, `src/player` | Level, collision, movement and camera |
| `src/weapons`, `src/enemies`, `src/fx`, `src/audio` | Guns and hands, soldiers and AI, effects, sound |
| `src/ui`, `src/game` | HUD, menus and the mission |
| `tools` | Python and Blender scripts that build the assets, and the capture tool |
| `docs/CONTRACT.md` | Interfaces and rules shared by all systems |

## Credits

The assets come from Poly Haven, ambientCG, OpenGameArt, Freesound, Sketchfab authors and Microsoft Rocketbox, under
CC0, CC BY 4.0 and MIT licences. Authors, links and changes are listed in [docs/credits](docs/credits).
