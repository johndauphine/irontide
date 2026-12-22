# Effects

Everything in `public/assets/fx` was made for this game and contains no third-party material.

- Smoke, dust, fire, explosion and muzzle gas: simulated with our own solver (`tools/fx_fluid.c`, `tools/fx_sims.py`).
- Sprays of grit, water and blood: particle simulation in `tools/fx_sprites.py`.
- Bullet holes, scorch marks and stains: procedural, `tools/fx_decals.py`.
- Glow and spark sprites, and packing: `tools/fx_pack.py`.
