# Credits: enemies

All files are in `public/assets/enemies`.

| Asset | Source | Author | Licence |
| --- | --- | --- | --- |
| `rifleman`, `assaulter`, `heavy`, `marksman` (`.bin`, `_maps.glb`): bodies, heads, skeleton | Rocketbox Avatar Library, soldiers `Military_Male_01`, `_03`, `_05`, https://github.com/microsoft/Microsoft-Rocketbox | Microsoft | MIT |
| `motions.bin` | Motion capture of the same library | Microsoft | MIT |
| Helmets, jaw guard, hats, plate carriers, collars, pouches, packs, holsters, knee pads, scarves and all of their textures | Own work, built by the scripts below | IRONTIDE | same as the game |
| `gun_rifle.glb` | "High poly AK-47", https://opengameart.org/content/high-poly-ak-47 | Lamoot | CC0 1.0 |
| `gun_smg.glb` | "MP5 Submachine Gun", https://sketchfab.com/3d-models/mp5-submachine-gun-a73b61932a0e4eecb5db5c63c158aa24 | Rotuma | CC BY 4.0 |
| `gun_battle_rifle.glb` | "HK G3 rifle, game ready", https://sketchfab.com/3d-models/hk-g3-rifle-game-ready-2cd63366353b4e8fbc9eff81b1fe922f | Ulrik Langvandsbråten | CC BY 4.0 |
| `gun_marksman.glb` | "FN SPR A3G", https://sketchfab.com/3d-models/fn-spr-a3g-9931c4b26dab4a878cdff7989731d25b | 8sianDude | CC BY 4.0 |
| `gun_pump_shotgun.glb` | "Remington 870 Police Magnum 12 Gauge Shotgun", https://sketchfab.com/3d-models/remington-870-police-magnum-12-gauge-shotgun-eea11de7e9d24b6683962b8388c319eb | 8sianDude | CC BY 4.0 |
| `gun_lmg.glb` | "M60, free, game ready", https://sketchfab.com/3d-models/m60-free-game-ready-3bd29c932abf42078d0f757d9553cadf | Matej Ondra | CC BY 4.0 |

**Changes.** The guns were split, scaled and re-centred by the fc-weapons project (https://github.com/zees-games/fc-weapons).
`tools/enemies_guns.py` merged their materials, darkened them and reduced the triangles. The soldiers lost all of the original
load-bearing kit, badges and lettering, and every texture was repainted by `tools/enemies_bodytex.py` and
`tools/enemies_geartex.py`.

**Licence of the Rocketbox files.** MIT License, Copyright (c) 2020 Microsoft. The full text is at the address above.

**Scripts.** `enemies_build.py` (assembly, occlusion, levels of detail), `enemies_gear.py` (models of the kit),
`enemies_animations.py`, `enemies_guns.py`, `enemies_pack.py`, all in `tools/`.
