# Credits: weapons

All files are in `public/assets/weapons`. Names of the guns in the game are invented.

| Asset | Source | Author | Licence |
| --- | --- | --- | --- |
| `carbine*` | "Classic M4", https://sketchfab.com/3d-models/classic-m4-31a6d8c46eae4750bcf3458dee2d4b45 | SpatialNeglect | CC BY 4.0 |
| `smg*` | "MP5 Submachine Gun", https://sketchfab.com/3d-models/mp5-submachine-gun-a73b61932a0e4eecb5db5c63c158aa24 | Rotuma | CC BY 4.0 |
| `shotgun*` | "Remington 870 Police Magnum 12 Gauge Shotgun", https://sketchfab.com/3d-models/remington-870-police-magnum-12-gauge-shotgun-eea11de7e9d24b6683962b8388c319eb | 8sianDude | CC BY 4.0 |
| `marksman*` | "FN SPR A3G", https://sketchfab.com/3d-models/fn-spr-a3g-9931c4b26dab4a878cdff7989731d25b | 8sianDude | CC BY 4.0 |
| `frag*` | https://github.com/zees-games/fc-weapons | TMC | CC0 1.0 |
| Surface detail inside the four guns above | ambientCG Metal038 and Metal027, https://ambientcg.com | ambientCG | CC0 1.0 |
| `arm.glb`, `glove*`: arms, gloves and sleeves; gun movement in `src/weapons/takes.js` | "FPS AK-74m animations", https://sketchfab.com/3d-models/fps-ak-74m-animations-94be8385c402474cacd39bc096c6ca14 | Cransh (https://sketchfab.com/ccransh), arms by DJMaesen (bumstrum) | CC BY 4.0 |
| `tools/arm_rest.json`: rest pose of the hand | `generic-hand` of WebXR Input Profiles, https://github.com/immersive-web/webxr-input-profiles | Amazon and the WebXR Input Profiles contributors | MIT |
| `pistol*`, `red_dot*`, `scope*`, `polymag*`, `rail*`, `shell*` | Own work, built by the scripts below | IRONTIDE | same as the game |

**Changes.** The four CC BY guns were split, scaled and re-centred by the fc-weapons project (address above). For this
game `tools/weapons_guns.py` left out parts, removed stamped maker's marks, repainted colour, roughness and metal,
and added baked occlusion and edge wear. `tools/weapons_handarm.py` took the right arm out of the animated scene, scaled
it, moved it to the game's hand skeleton and rest pose, and reduced its maps to 2048 pixels. The game mirrors it for the
left arm. `tools/weapons_takes.py` changed the timing of the reload and draw movement. The file was taken from
https://github.com/Ayush-Mohanty/FPS-Arms-3D.

**Scripts.** `weapons_kit.py` (pistol, optics, magazine, rail, shell), `weapons_guns.py`,
`weapons_handarm.py`, `weapons_takes.py`, with `weapons_texlib.py` and `weapons_glb.py` as shared helpers, all in `tools/`.
