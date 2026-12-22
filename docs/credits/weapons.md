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
| `arm.glb`: hand shape and skeleton | `generic-hand` of WebXR Input Profiles, https://github.com/immersive-web/webxr-input-profiles (npm `@webxr-input-profiles/assets` 1.0.20) | Amazon and the WebXR Input Profiles contributors | MIT |
| `glove*`, `sleeve*`, `pistol*`, `red_dot*`, `scope*`, `polymag*`, `rail*`, `shell*` | Own work, built by the scripts below | IRONTIDE | same as the game |

**Changes.** The four CC BY guns were split, scaled and re-centred by the fc-weapons project (address above). For this
game `tools/weapons_guns.py` left out parts, removed stamped maker's marks, repainted colour, roughness and metal,
and added baked occlusion and edge wear. `tools/weapons_arms.py` turned the bare hand into a glove, joined it to a
forearm and painted all of its textures.

**Scripts.** `weapons_kit.py` (pistol, optics, magazine, rail, shell), `weapons_guns.py`, `weapons_cloth.py` (sleeve
simulation), `weapons_arms.py`, with `weapons_texlib.py` and `weapons_glb.py` as shared helpers, all in `tools/`.
