# Credits: enemies

All files are in `public/assets/enemies`.

| Asset | Source | Author | Licence |
| --- | --- | --- | --- |
| `rifleman*` | "FSB Operator", https://sketchfab.com/3d-models/fsb-operator-43a561e941704eefb1ab0614be4f0049 | Mateusz Woliński (jeandiz), with parts by ErhanMatur, Bzovius, SrGeneroso, shedmon, Albin and Mayess | CC BY 4.0 |
| `heavy*` | "S.W.A.T. Operator - 4k Followers Special Remaster", https://sketchfab.com/3d-models/swat-operator-4k-followers-special-remaster-f6923917c8014578b1c1cb2b4c249268 | Mateusz Woliński (jeandiz), with parts by ErhanMatur, Bzovius, SrGeneroso, shedmon, Albin and Mayess | CC BY 4.0 |
| `assaulter*` | "Military tactical suit (LowPolyGameReady)", https://sketchfab.com/3d-models/military-tactical-suit-lowpolygameready-ef698ce36b1545a78ce592dd3db4c7ed | DanlyVostok (1799danly) | CC BY 4.0 |
| `marksman*` | "RIDGE", made with Meshy AI, https://github.com/Hamza189/SNIPER-1VS1 | Hamza | CC BY 4.0 |
| Gloves of all four soldiers | "FPS AK-74m animations", https://sketchfab.com/3d-models/fps-ak-74m-animations-94be8385c402474cacd39bc096c6ca14 | Cransh, arms by DJMaesen (bumstrum) | CC BY 4.0 |
| `motions.bin`: legs in walking, running and crouched movement | 100STYLE dataset, https://zenodo.org/records/8127870 | Ian Mason, Sebastian Starke, Taku Komura | CC BY 4.0 |
| `motions.bin`: all other movement; `tools/rest_pose.json`: rest pose | Rocketbox Avatar Library, https://github.com/microsoft/Microsoft-Rocketbox | Microsoft | MIT |
| `gun_rifle.glb` | "High poly AK-47", https://opengameart.org/content/high-poly-ak-47 | Lamoot | CC0 1.0 |
| `gun_smg.glb` | "MP5 Submachine Gun", https://sketchfab.com/3d-models/mp5-submachine-gun-a73b61932a0e4eecb5db5c63c158aa24 | Rotuma | CC BY 4.0 |
| `gun_battle_rifle.glb` | "HK G3 rifle, game ready", https://sketchfab.com/3d-models/hk-g3-rifle-game-ready-2cd63366353b4e8fbc9eff81b1fe922f | Ulrik Langvandsbråten | CC BY 4.0 |
| `gun_marksman.glb` | "FN SPR A3G", https://sketchfab.com/3d-models/fn-spr-a3g-9931c4b26dab4a878cdff7989731d25b | 8sianDude | CC BY 4.0 |
| `gun_pump_shotgun.glb` | "Remington 870 Police Magnum 12 Gauge Shotgun", https://sketchfab.com/3d-models/remington-870-police-magnum-12-gauge-shotgun-eea11de7e9d24b6683962b8388c319eb | 8sianDude | CC BY 4.0 |
| `gun_lmg.glb` | "M60, free, game ready", https://sketchfab.com/3d-models/m60-free-game-ready-3bd29c932abf42078d0f757d9553cadf | Matej Ondra | CC BY 4.0 |

**Changes.** The guns were split, scaled and re-centred by the fc-weapons project (https://github.com/zees-games/fc-weapons).
`tools/enemies_guns.py` merged their materials, darkened them and reduced the triangles. The soldiers were
taken from converted copies in https://github.com/Hamza189/SNIPER-1VS1. `tools/enemies_import.py` moved them to one skeleton
and rest pose, replaced their hands, shifted their colours, baked occlusion and made two reduced versions of each. The
100STYLE clips came from https://github.com/fen417/gpt-test. `tools/enemies_tactical.py` moved them to the skeleton and joined
them with the upper bodies of the Rocketbox clips.

**Licence of the Rocketbox files.** MIT License, Copyright (c) 2020 Microsoft. The full text is at the address above.

**Scripts.** `enemies_import.py` (bodies), `enemies_hands.py`, `enemies_grips.py` (fingers on the guns), `enemies_animations.py`,
`enemies_tactical.py` (movement), `enemies_guns.py`, `enemies_pack.py`, with `enemies_build.py` as shared helper, all in `tools/`.
