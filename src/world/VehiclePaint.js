/** Lens fluting, registration plates and the interiors behind smoky automotive glass. */
import * as THREE from 'three';

/** Small shared atlas, generated once alongside the street props. */
export function vehiclePaint() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 512;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const tiles = {};
  const patch = (name, x, y, w, h, draw) => {
    tiles[name] = [(x + 1.25) / 1024, (512 - y - h + 1.25) / 512, (w - 2.5) / 1024, (h - 2.5) / 512];
    g.save(); g.translate(x, y); g.beginPath(); g.rect(0, 0, w, h); g.clip(); draw(); g.restore();
  };
  const rect = (ink, x, y, w, h, corner = 0) => {
    g.fillStyle = ink; g.beginPath(); g.roundRect(x, y, w, h, corner); g.fill();
  };
  const ring = (ink, x, y, radius, w) => {
    g.beginPath(); g.arc(x, y, radius, 0, 2 * Math.PI); g.strokeStyle = ink; g.lineWidth = w; g.stroke();
  };
  for (const [i, name] of ['front', 'back', 'left', 'right'].entries()) {
    patch(name, (i % 2) * 512, i < 2 ? 0 : 176, 512, 176, () => {
      const glass = g.createLinearGradient(0, 0, 0, 176);
      glass.addColorStop(0, '#111b20'); glass.addColorStop(0.54, '#697477'); glass.addColorStop(1, '#283035');
      rect(glass, 0, 0, 512, 176);
      rect('#45575d', 44, 26, 424, 119, 17);
      rect('#707675', 54, 40, 405, 89, 7);
      const shadow = '#1e2427';
      rect('#303839', 0, 107, 512, 102);
      rect(shadow, i < 2 ? 245 : 194, 22, i < 2 ? 4 : 24, 96);
      for (const x of i < 2 ? [137, 372] : [98, 308]) {
        rect(shadow, x - 20, 83, 5, 43); rect(shadow, x + 15, 83, 5, 43);
        rect(shadow, x - 39, 53, 78, 49, 13);
        rect(shadow, x - 81, 115, 162, 138, 31);
      }
      if (!i) {
        rect('#1a1e20', 215, 14, 85, 21, 6); ring('#222525', 371, 154, 49, 9);
        rect('#161c1e', 0, 143, 512, 34);
      }
      if (i === 1) for (let j = 24; j < 160; j += 10) rect('#97633595', 2, j, 508, 1);
      // Broken-up reflections of the row of tall buildings across the lane.
      g.save(); g.transform(1, -0.082, 0.24, 1, -52, 10);
      for (let j = 0; j < 8; j++) {
        const h = 56 + Math.sin(j * 17 + i) * 13;
        rect('#101d2499', j * 86, h, 84, 220);
        for (let k = 0; k < 3; k++) rect('#a5b4b11c', j * 86 + 10 + k * 23, h + 11, 11, 16);
      }
      g.restore(); rect('#67757932', 0, 0, 512, 176);
      g.strokeStyle = '#101315'; g.lineWidth = 11; g.strokeRect(0, 0, 512, 176);
    });
  }
  for (const [i, plate] of ['KS  82-417', 'KS  13-809', 'MH  67-244'].entries()) {
    patch('plate' + i, i * 256, 352, 256, 72, () => {
      rect('#1b2023', 0, 0, 256, 72); rect('#ede8d5', 5, 5, 246, 62, 7);
      rect('#385b75', 5, 5, 22, 62, 4);
      g.fillStyle = '#12161c'; g.font = 'bold 54px monospace'; g.fillText(plate, 33, 56, 209);
      for (const x of [64, 210]) rect('#4a4948', x, 8, 5, 5);
    });
  }
  for (const [i, shade] of ['#b4afa2', '#d88b29', '#b31d14'].entries()) {
    patch('light' + i, i * 256, 424, 256, 88, () => {
      rect(shade, 0, 0, 256, 88);
      for (const x of [65, 191]) {
        const lens = g.createRadialGradient(x, 40, 5, x, 40, 72);
        lens.addColorStop(0, '#ffffff73'); lens.addColorStop(0.32, '#fbf4db49'); lens.addColorStop(0.85, '#29040091');
        rect(lens, x - 62, 2, 123, 84);
      }
      for (let j = 0; j < 255; j += 6) {
        rect('#19171945', j, 0, 2, 88); rect('#ffefeb4a', j + 2, 0, 2, 88);
      }
      for (let y = 13; y < 81; y += 15) rect('#18090949', 0, y, 256, 2);
      rect('#ffeccd6e', 4, 9, 249, 4);
    });
  }
  patch('paint', 768, 352, 256, 160, () => rect('#ffffff', 0, 0, 256, 160));
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  return { map, tiles };
}
