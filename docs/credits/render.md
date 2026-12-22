# Credits: render

| Asset | Source | Author | Licence |
| --- | --- | --- | --- |
| `public/assets/sky/sky.webp`, `sky.json` | "Kloofendal 38d Partly Cloudy (Pure Sky)", https://polyhaven.com/a/kloofendal_38d_partly_cloudy_puresky, mirror `github.com/zuujis-cc0/polyhaven-hdris-pure-skies` | Greg Zaal, pure sky edit by Jarod Guest (Poly Haven) | CC0 |

`src/render/sky_build.py` rebuilds the sky files. SMAA comes from the three.js examples (MIT; Jimenez et al.).
The tone curve is Stephen Hill's fit of the ACES transform (MIT). Lens dirt is generated in a shader.
