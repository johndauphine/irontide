/*
 * Small 3D gas solver for the effect flipbooks. Compiled and driven by tools/fx_fluid.py.
 *
 * Staggered (MAC) velocities, MacCormack advection (keeps the curls that plain semi-Lagrangian
 * blurs away), vorticity confinement and a red-black SOR pressure solve. Grid spacing is 1 and
 * the index order is x + nx * (y + ny * z), Y up. All sides are open, except the optional floor.
 */
#include <math.h>
#include <stdlib.h>
#include <string.h>

typedef struct { int nx, ny, nz; } Dim;
#define ID(x, y, z) ((size_t)(x) + (size_t)d.nx * ((size_t)(y) + (size_t)d.ny * (size_t)(z)))
static inline float clampf(float v, float a, float b) { return v < a ? a : v > b ? b : v; }

/* Trilinear sample at grid coordinates. */
static inline float tri(const float *f, Dim d, float x, float y, float z) {
  x = clampf(x, 0, d.nx - 1.001f); y = clampf(y, 0, d.ny - 1.001f); z = clampf(z, 0, d.nz - 1.001f);
  int i = (int)x, j = (int)y, k = (int)z;
  float a = x - i, b = y - j, c = z - k;
  const float *p = f + ID(i, j, k);
  size_t sy = d.nx, sz = (size_t)d.nx * d.ny;
#define L(q) ((q)[0] + a * ((q)[1] - (q)[0]))
  float v0 = L(p) + b * (L(p + sy) - L(p)), v1 = L(p + sz) + b * (L(p + sz + sy) - L(p + sz));
#undef L
  return v0 + c * (v1 - v0);
}

/* Smallest and largest of the eight neighbours, used to limit the MacCormack correction. */
static inline void range(const float *f, Dim d, float x, float y, float z, float *lo, float *hi) {
  x = clampf(x, 0, d.nx - 1.001f); y = clampf(y, 0, d.ny - 1.001f); z = clampf(z, 0, d.nz - 1.001f);
  const float *p = f + ID((int)x, (int)y, (int)z);
  size_t sy = d.nx, sz = (size_t)d.nx * d.ny;
  float a = p[0], b = p[0];
  size_t o[7] = {1, sy, sy + 1, sz, sz + 1, sz + sy, sz + sy + 1};
  for (int i = 0; i < 7; i++) { float v = p[o[i]]; if (v < a) a = v; if (v > b) b = v; }
  *lo = a; *hi = b;
}

/* Velocity at a cell-centred coordinate. u lives on -x faces, v on -y faces, w on -z faces. */
static inline void vel(const float *u, const float *v, const float *w, Dim d, float x, float y, float z, float *o) {
  o[0] = tri(u, d, x + 0.5f, y, z); o[1] = tri(v, d, x, y + 0.5f, z); o[2] = tri(w, d, x, y, z + 0.5f);
}

/* Velocity half a step upstream of every sample at cell centre + (ox, oy, oz). m holds three fields. */
static void trace(float *m, const float *u, const float *v, const float *w, Dim d, float dt, float ox, float oy, float oz) {
  size_t n = (size_t)d.nx * d.ny * d.nz;
#pragma omp parallel for schedule(static)
  for (int k = 0; k < d.nz; k++) for (int j = 0; j < d.ny; j++) for (int i = 0; i < d.nx; i++) {
    float x = i + ox, y = j + oy, z = k + oz, a[3], b[3];
    size_t q = ID(i, j, k);
    vel(u, v, w, d, x, y, z, a);
    if (a[0] * a[0] + a[1] * a[1] + a[2] * a[2] > 1e-4f) vel(u, v, w, d, x - .5f * dt * a[0], y - .5f * dt * a[1], z - .5f * dt * a[2], b);
    else memcpy(b, a, sizeof b);
    m[q] = dt * b[0]; m[q + n] = dt * b[1]; m[q + 2 * n] = dt * b[2];
  }
}

/* MacCormack step of f along the displacement m: go back, come forward again, and correct by half the error. */
static void advect(const float *f, float *out, float *tmp, const float *m, Dim d) {
  size_t n = (size_t)d.nx * d.ny * d.nz;
#pragma omp parallel for schedule(static)
  for (int k = 0; k < d.nz; k++) for (int j = 0; j < d.ny; j++) for (int i = 0; i < d.nx; i++) {
    size_t q = ID(i, j, k);
    tmp[q] = tri(f, d, i - m[q], j - m[q + n], k - m[q + 2 * n]);
  }
#pragma omp parallel for schedule(static)
  for (int k = 0; k < d.nz; k++) for (int j = 0; j < d.ny; j++) for (int i = 0; i < d.nx; i++) {
    size_t q = ID(i, j, k);
    float lo, hi, back = tri(tmp, d, i + m[q], j + m[q + n], k + m[q + 2 * n]);
    range(f, d, i - m[q], j - m[q + n], k - m[q + 2 * n], &lo, &hi);
    out[q] = clampf(tmp[q] + .5f * (f[q] - back), lo, hi);
  }
}

/*
 * One time step. s holds ns scalar fields one after another. force is an acceleration on v
 * (buoyancy), div a divergence source (expansion), p the pressure kept between steps.
 */
void fluid_step(int nx, int ny, int nz, float *u, float *v, float *w, float *s, int ns, const float *force,
                const float *div, float *p, float dt, float confinement, float drag, int iterations, int floor_on) {
  Dim d = {nx, ny, nz};
  size_t n = (size_t)nx * ny * nz, sy = nx, sz = (size_t)nx * ny;
  float *a = malloc(4 * n), *b = malloc(4 * n), *c = malloc(4 * n), *t = malloc(4 * n), *m = malloc(12 * n);

  /* Vorticity confinement: push velocity around the ridges of |curl|. a, b, c hold the curl, t its length. */
#pragma omp parallel for schedule(static)
  for (int k = 0; k < nz; k++) for (int j = 0; j < ny; j++) for (int i = 0; i < nx; i++) {
    size_t q = ID(i, j, k);
    if (i < 1 || j < 1 || k < 1 || i > nx - 2 || j > ny - 2 || k > nz - 2) { a[q] = b[q] = c[q] = t[q] = 0; continue; }
    a[q] = .5f * ((w[q + sy] - w[q - sy]) - (v[q + sz] - v[q - sz]));
    b[q] = .5f * ((u[q + sz] - u[q - sz]) - (w[q + 1] - w[q - 1]));
    c[q] = .5f * ((v[q + 1] - v[q - 1]) - (u[q + sy] - u[q - sy]));
    t[q] = sqrtf(a[q] * a[q] + b[q] * b[q] + c[q] * c[q]);
  }
#pragma omp parallel for schedule(static)
  for (int k = 1; k < nz - 1; k++) for (int j = 1; j < ny - 1; j++) for (int i = 1; i < nx - 1; i++) {
    size_t q = ID(i, j, k);
    float gx = t[q + 1] - t[q - 1], gy = t[q + sy] - t[q - sy], gz = t[q + sz] - t[q - sz];
    float l = confinement * dt / (sqrtf(gx * gx + gy * gy + gz * gz) + 1e-5f);
    u[q] += l * (gy * c[q] - gz * b[q]);
    v[q] += l * (gz * a[q] - gx * c[q]) + dt * force[q];
    w[q] += l * (gx * b[q] - gy * a[q]);
  }

  trace(m, u, v, w, d, dt, -.5f, 0, 0); advect(u, a, t, m, d);
  trace(m, u, v, w, d, dt, 0, -.5f, 0); advect(v, b, t, m, d);
  trace(m, u, v, w, d, dt, 0, 0, -.5f); advect(w, c, t, m, d);
  float keep = expf(-drag * dt);
#pragma omp parallel for schedule(static)
  for (size_t q = 0; q < n; q++) { u[q] = a[q] * keep; v[q] = b[q] * keep; w[q] = c[q] * keep; }
  if (floor_on) for (int k = 0; k < nz; k++) for (int i = 0; i < nx; i++) v[ID(i, 0, k)] = 0;

  /* Pressure. The outermost cells stay at zero pressure, which makes the sides open. */
#pragma omp parallel for schedule(static)
  for (int k = 1; k < nz - 1; k++) for (int j = 0; j < ny - 1; j++) for (int i = 1; i < nx - 1; i++) {
    size_t q = ID(i, j, k);
    t[q] = (u[q + 1] - u[q] + v[q + sy] - v[q] + w[q + sz] - w[q]) - div[q];
  }
  const float omega = 1.85f;
  int j0 = floor_on ? 0 : 1;
  for (int it = 0; it < iterations * 2; it++) {
#pragma omp parallel for schedule(static)
    for (int k = 1; k < nz - 1; k++) for (int j = j0; j < ny - 1; j++) {
      int solid = floor_on && j == 0;
      float inv = solid ? 1.f / 5.f : 1.f / 6.f;
      for (int i = 1 + ((k + j + 1 + it) & 1); i < nx - 1; i += 2) {
        size_t q = ID(i, j, k);
        float sum = p[q - 1] + p[q + 1] + p[q + sy] + p[q - sz] + p[q + sz] + (solid ? 0 : p[q - sy]);
        p[q] += omega * ((sum - t[q]) * inv - p[q]);
      }
    }
  }
#pragma omp parallel for schedule(static)
  for (int k = 1; k < nz; k++) for (int j = 0; j < ny; j++) for (int i = 1; i < nx; i++) {
    size_t q = ID(i, j, k);
    u[q] -= p[q] - p[q - 1];
    if (j > 0) v[q] -= p[q] - p[q - sy];
    w[q] -= p[q] - p[q - sz];
  }
  trace(m, u, v, w, d, dt, 0, 0, 0);
  for (int f = 0; f < ns; f++) {
    float *g = s + n * f;
    advect(g, a, t, m, d);
    memcpy(g, a, 4 * n);
  }
  free(a); free(b); free(c); free(t); free(m);
}
