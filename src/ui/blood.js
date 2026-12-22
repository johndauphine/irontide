/** Paints the low-health vignette once: dark red edges with fine droplets, seeded so every run looks the same. */
export function paintBlood(canvas) {
  const w = canvas.width = 960; const h = canvas.height = 540;
  const g = canvas.getContext('2d');
  let seed = 7321;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const image = g.createImageData(w, h);
  // Value noise in three octaves breaks up the edge of the vignette.
  const grid = Array.from({ length: 64 * 64 }, random);
  const noise = (x, y) => {
    const xi = Math.floor(x); const yi = Math.floor(y); const fx = x - xi; const fy = y - yi;
    const at = (a, b) => grid[((b & 63) << 6) | (a & 63)];
    const sx = fx * fx * (3 - 2 * fx); const sy = fy * fy * (3 - 2 * fy);
    return (at(xi, yi) * (1 - sx) + at(xi + 1, yi) * sx) * (1 - sy) + (at(xi, yi + 1) * (1 - sx) + at(xi + 1, yi + 1) * sx) * sy;
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const u = (x / w) * 2 - 1; const v = (y / h) * 2 - 1;
      const edge = (Math.abs(u) ** 3.2 + Math.abs(v) ** 3.6) ** 0.5;
      // Stretching the noise outward from the centre gives flung streaks instead of clouds.
      const angle = Math.atan2(v, u) * 14 + 100; const out = Math.hypot(u, v);
      const n = noise(angle, out * 5) * 0.5 + noise(angle * 2.7, out * 9 + 20) * 0.32 + noise(x / 5, y / 5) * 0.18;
      const soft = Math.max(0, edge - 0.4) ** 1.35 * 0.95;
      const t = Math.max(0, Math.min(1, (edge * 0.62 + (n - 0.5) * 1.25 - 0.86) * 5));
      const wet = t * t * (3 - 2 * t);
      const alpha = Math.min(0.92, soft + wet * 0.42);
      const i = (y * w + x) * 4;
      image.data[i] = 46 + 34 * wet * n; image.data[i + 1] = 4; image.data[i + 2] = 4; image.data[i + 3] = alpha * 255;
    }
  }
  g.putImageData(image, 0, 0);
  for (let i = 0; i < 420; i += 1) {
    // Droplets gather near the border and get smaller toward the centre.
    const angle = random() * Math.PI * 2; const reach = 0.72 + random() * 0.5;
    const x = w / 2 + Math.cos(angle) * reach * w * 0.55; const y = h / 2 + Math.sin(angle) * reach * h * 0.58;
    const r = (0.4 + random() ** 7 * 4.5) * Math.max(0.35, reach - 0.4);
    g.fillStyle = `rgba(${58 + random() * 34},4,3,${0.35 + random() * 0.4})`;
    g.beginPath(); g.ellipse(x, y, r * (1 + random() * 0.6), r, angle, 0, Math.PI * 2); g.fill();
  }
}
