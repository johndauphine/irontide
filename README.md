# IRONTIDE

An original first-person shooter that runs in the browser, built with Three.js. You hold Saltworks, an abandoned
harbour depot, against waves of soldiers. IRONTIDE is a working title, and the game is in development.

**Play:** https://johndauphine.github.io/irontide/ (desktop browser, keyboard and mouse or gamepad, about 125 MB)

## Controls

| Action | Key |
| --- | --- |
| Move, look | W A S D, mouse |
| Fire, aim | Left button, right button |
| Sprint, jump or climb, crouch or slide | Shift, Space, C |
| Reload, swap, weapon 1 to 3 | R, Q, 1 to 3 |
| Grenade, melee, use | G, V, E |
| Fire mode, inspect, pause | B, T, P |

## Run it on your computer

Needs Node 22.

```bash
npm install
npm run dev      # http://127.0.0.1:5173
npm run build    # static site in dist/
npm test         # movement, physics and level walk-through checks
```

Useful URL parameters: `?quality=low|medium|high|ultra`, `?log=debug`, `?autostart=1`.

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
