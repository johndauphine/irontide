/**
 * Finger poses in degrees. Layout: thumb [bend, spread, roll, middle, tip], then index, middle, ring and
 * pinky [base, middle, tip, spread]. `open` is where solving starts and `closed` is the limit it closes to.
 */
const pose = (thumb, index, middle, ring, pinky) => Float32Array.from([...thumb, ...index, ...middle, ...ring, ...pinky]);

export const POSES = {
  relaxed: pose([10, 6, 0, 14, 12], [18, 22, 12, 2], [24, 28, 16, 0], [28, 32, 18, -2], [30, 34, 20, -5]),
  open: pose([-6, -8, 0, 6, 6], [6, 10, 6, 4], [8, 12, 8, 0], [10, 14, 8, -3], [12, 16, 10, -8]),
  gripOpen: pose([-14, 0, 0, 0, 0], [5, 5, 0, 0], [5, 5, 0, 0], [5, 5, 0, 0], [5, 5, 0, 0]),
  /** Firing hand: the thumb wraps over the left side and the index finger rests on the trigger. */
  grip: pose([20, 32, 0, 38, 30], [10, 46, 26, 2], [92, 100, 62, 0], [92, 100, 62, 0], [92, 100, 62, -2]),
  /**
   * Support hand under the handguard, close to how the animator of the arms posed it: the palm carries the gun, the thumb
   * lies up along the near side and the fingers curl up the far side. `cradle` is where closing starts.
   */
  guard: pose([-10, -15, 0, 15, 25], [60, 70, 50, -4], [70, 78, 56, -2], [78, 82, 56, 0], [82, 84, 56, 3]),
  cradle: pose([-10, -15, 0, 15, 25], [12, 7, 20, -4], [16, 22, 30, -2], [22, 30, 30, 0], [30, 40, 20, 3]),
  /** Support hand on a pistol: like `guard`, with the thumb pointing forward along the frame. */
  clasp: pose([22, 26, 0, 12, 8], [80, 90, 60, 3], [80, 90, 60, 1], [82, 90, 60, -1], [84, 90, 60, -4]),
  mag: pose([34, -12, 6, 36, 30], [74, 86, 54, 2], [76, 88, 54, 0], [78, 88, 54, -2], [80, 88, 54, -4]),
  pinch: pose([30, -6, 24, 30, 26], [52, 56, 30, 0], [54, 58, 32, 0], [58, 62, 34, -2], [62, 66, 36, -4]),
  palm: pose([4, 0, 0, 12, 10], [16, 20, 10, 3], [16, 22, 12, 0], [18, 24, 14, -2], [22, 28, 16, -6]),
  hook: pose([12, 0, 0, 20, 16], [40, 74, 40, 0], [44, 78, 42, 0], [50, 82, 44, -2], [56, 84, 46, -4]),
  ball: pose([34, -4, 16, 26, 24], [40, 44, 28, 5], [42, 46, 30, 1], [46, 50, 32, -3], [52, 54, 34, -8]),
  release: pose([0, -12, 0, 6, 6], [8, 12, 8, 6], [10, 14, 8, 1], [14, 18, 10, -4], [18, 22, 12, -10]),
  bolt: pose([26, -6, 14, 24, 20], [52, 62, 34, 2], [58, 66, 36, 0], [66, 72, 40, -2], [72, 76, 42, -4]),
};
