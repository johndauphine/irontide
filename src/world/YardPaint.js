/** One small atlas for the yard's enamel signs, safety tape and shipping paperwork. */
import * as THREE from 'three';

const INK = '#232323', PAPER = '#eee9d9', MUSTARD = '#e8b641', RED = '#b44627', GREEN = '#224245';

/** Draw at loading time so text and warning symbols can be revised without an asset bake. */
export function yardPaint() {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 512;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const tiles = {};
  let seed = 451;
  const random = () => ((seed = Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  const rect = (c, ...bounds) => { g.fillStyle = c; g.fillRect(...bounds); };
  const word = (s, size, x, y, w, color = INK) => {
    g.fillStyle = color;
    g.textBaseline = 'middle';
    g.font = 'bold ' + size + 'px Arial, sans-serif';
    g.fillText(s, x, y, w);
  };
  const tile = (name, x, y, w, h, color, paint) => {
    tiles[name] = [(x + 2) / 1024, (514 - y - h) / 512, (w - 4) / 1024, (h - 4) / 512];
    g.save(); g.translate(x, y);
    g.beginPath(); g.rect(0, 0, w, h); g.clip();
    rect(color, 0, 0, w, h); paint?.();
    // Old paint lifts around the rolled edge. The streaks run down from fasteners.
    if (name !== 'metal') {
      for (const a of [6, w - 6]) for (const b of [6, h - 6]) {
        rect('rgba(74,39,15,0.21)', a - 2, b, 4, random() * 36);
        rect(INK, a - 2, b - 2, 4, 4);
      }
      for (let i = 0; i < w * h * 0.003; i++) {
        const v = random() < 0.5;
        const u = random() < 0.75 ? random() ** 3 * 11 : random() * 60;
        rect(random() < 0.8 ? '#51321e88' : '#47352e', v ? random() * w : random() < 0.5 ? u : w - u,
          v ? random() < 0.5 ? u : h - u : random() * h, 1 + random() * (v ? 9 : 3), 1 + random() * (v ? 3 : 9));
      }
    }
    g.restore();
  };
  for (let i = 0; i < 2; i++) {
    const n = i + 1;
    tile('bay' + n, i * 256, 0, 256, 256, INK, () => {
      rect(PAPER, 4, 4, 248, 248); rect(GREEN, 8, 8, 240, 240);
      rect(MUSTARD, 8, 8, 240, 43);
      word('S A L T W O R K S', 29, 19, 32, 217);
      word('0' + n, 180, 23, 144, 211, PAPER);
      word('LOADING   BAY', 26, 27, 228, 204, PAPER);
    });
    tile('gate' + n, i * 256, 256, 256, 100, PAPER, () => {
      rect(RED, 4, 4, 248, 39);
      word('CLEARANCE   2.7 m', 26, 11, 26, 235, PAPER);
      word(i ? 'DISPATCH' : 'RECEIVING', 43, 11, 71, 233);
    });
  }
  tile('stripes', 512, 0, 96, 256, MUSTARD, () => {
    for (let i = -96; i < 256; i += 65) {
      g.beginPath(); g.moveTo(0, i); g.lineTo(96, i + 66); g.lineTo(96, i + 98); g.lineTo(0, i + 32);
      g.fillStyle = INK; g.fill();
    }
  });
  tile('conditions', 608, 0, 208, 256, GREEN, () => {
    word('BRNU  906 554  1', 25, 10, 23, 189, PAPER);
    word('22G1', 32, 10, 56, 180, PAPER); rect(PAPER, 10, 77, 188, 2);
    for (const [i, name, mass] of [[0, 'GROSS', '30 480 KG'], [1, 'TARE', '2 300 KG'], [2, 'NET', '28 180 KG'], [3, 'CU CAP', '33.2 M³']]) {
      word(name, 15, 9, 105 + i * 31, 65, PAPER);
      word(mass, 19, 85, 105 + i * 31, 115, PAPER);
    }
    word('TYPE APPROVED  •  2016', 14, 9, 236, 187, PAPER);
  });
  tile('caution', 816, 0, 208, 128, MUSTARD, () => {
    rect(INK, 4, 4, 200, 43); word('CAUTION', 37, 12, 29, 181, MUSTARD);
    word('OPEN DOORS', 25, 12, 72, 183); word('SLOWLY', 35, 14, 105, 181);
  });
  tile('lock', 816, 128, 208, 128, PAPER, () => {
    rect(RED, 4, 4, 200, 42); word('WARNING', 35, 11, 28, 186, PAPER);
    word('SECURE DOORS', 25, 11, 71, 185); word('BEFORE LOADING', 23, 11, 103, 186);
  });
  tile('freight', 0, 356, 512, 100, '#283f50', () => {
    for (let i = 0; i < 3; i++) {
      g.save(); g.translate(38 + 24 * i, 16); g.transform(1, 0, -0.34, 1, 0, 0);
      rect(PAPER, 0, 0, 17, 68); g.restore();
    }
    word('VANTIS', 74, 119, 52, 372, PAPER);
  });
  for (const [i, name, color] of [[0, 'burn', RED], [1, 'oxidizer', MUSTARD]]) {
    tile(name, 512 + i * 128, 256, 128, 128, PAPER, () => {
      rect(INK, 5, 5, 118, 118); rect(color, 8, 8, 112, 112);
      g.translate(64, 64); g.rotate(-Math.PI / 4);
      const ink = i ? INK : PAPER;
      const path = new Path2D('M -6 5 C -34 -7 -11 -20 -13 -30 Q -8 -29 -7 -19 C 0 -35 -5 -40 -9 -48 Q 11 -41 11 -22 Q 16 -25 16 -32 C 31 -6 9 4 5 4 Q 15 -5 0 -23 Q -8 -8 -6 5');
      g.fillStyle = ink;
      if (i) {
        g.save(); g.translate(0, -14); g.scale(0.72, 0.72); g.fill(path); g.restore();
        g.beginPath(); g.arc(0, -3, 9, 0, 2 * Math.PI);
        g.strokeStyle = ink; g.lineWidth = 4; g.stroke();
      } else g.fill(path);
      rect(ink, -26, 6, 52, 4);
      word(i ? 'OXIDIZER' : 'FLAMMABLE', 12, -36, 25, 73, ink);
      word(i ? '5.1' : '3', 19, i ? -12 : -6, 48, 30, ink);
    });
  }
  tile('manifest', 768, 256, 256, 160, '#e4d9b9', () => {
    word('KESTREL SOUND', 23, 7, 18, 239); word('CUSTOMS INSPECTION', 14, 7, 42, 240);
    for (let y = 51; y < 115; y += 9) rect('#726951', 9, y, 237, 1);
    for (let i = 10; i < 135; i += 3 + Math.floor(random() * 5)) rect(INK, i, 122, 1 + random() * 3, 27);
    g.translate(144, 89); g.rotate(-0.19);
    g.strokeStyle = RED; g.lineWidth = 3; g.strokeRect(-2, -18, 94, 33);
    word('CLEARED', 19, 2, 0, 84, RED);
  });
  tile('reflector', 768, 416, 256, 96, '#e3dcc8', () => {
    rect(RED, 0, 0, 88, 96); rect(RED, 169, 0, 87, 96);
  });
  tile('vent', 512, 384, 256, 128, '#59534b', () => {
    for (let y = 12; y < 117; y += 18) {
      rect('#211e1b', 18, y, 220, 13);
      rect('#9a9281', 19, y, 218, 4);
    }
  });
  tile('metal', 0, 456, 512, 56, '#f6f5ef');
  // Abrasion, dirt and uneven ink, baked once rather than sampled in every shader.
  const pixels = g.getImageData(0, 0, canvas.width, canvas.height), data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    const k = random() < 0.017 ? 0.46 : 0.78 + 0.30 * random();
    for (let c = 0; c < 3; c++) data[i + c] *= k;
  }
  g.putImageData(pixels, 0, 0);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4;
  return { map, tiles };
}
