// The selection is independent of the layer being painted. Feather weights are
// recomputed from the hard mask so adjusting the radius is non-destructive.
export function wand(
  data,
  w,
  h,
  p,
  { tolerance = 20, contiguous = true, feather = 0 },
  prior,
  op = 'replace',
) {
  const size = w * h,
    seed = p.y * w + p.x
  const hard = new Uint8Array(size)
  const close = (i) => {
    for (let k = 0; k < 4; k++)
      if (Math.abs(data[i * 4 + k] - data[seed * 4 + k]) > tolerance)
        return false
    return true
  }
  if (contiguous) {
    const todo = new Uint32Array(size)
    let n = 0
    function add(i) {
      if (!hard[i] && close(i)) {
        hard[i] = 255
        todo[n++] = i
      }
    }
    add(seed)
    while (n) {
      const i = todo[--n]
      if (i % w) add(i - 1)
      if (i % w < w - 1) add(i + 1)
      if (i >= w) add(i - w)
      if (i < size - w) add(i + w)
    }
  } else for (let i = 0; i < size; i++) if (close(i)) hard[i] = 255
  if (prior && op !== 'replace') {
    for (let i = 0; i < size; i++) {
      const x = i % w,
        y = Math.floor(i / w)
      const old = prior.hard
        ? prior.hard[i]
        : x >= prior.x &&
            x < prior.x + prior.w &&
            y >= prior.y &&
            y < prior.y + prior.h
          ? 255
          : 0
      hard[i] = op === 'add' ? Math.max(hard[i], old) : hard[i] ? 0 : old
    }
  }
  return soften(hard, w, h, feather)
}
export function soften(hard, w, h, r = 0) {
  let mask = hard
  if (r) {
    // Separable sliding box filter with replicated image borders.
    const tmp = new Uint8Array(w * h)
    mask = new Uint8Array(w * h)
    function pass(src, dest, stride, count, lines, step) {
      for (let line = 0; line < lines; line++) {
        const start = line * step
        const get = (x) =>
          src[start + Math.min(count - 1, Math.max(0, x)) * stride]
        let sum = 0
        for (let i = -r; i <= r; i++) sum += get(i)
        for (let x = 0; x < count; x++) {
          dest[start + x * stride] = Math.round(sum / (2 * r + 1))
          sum += get(x + r + 1) - get(x - r)
        }
      }
    }
    pass(hard, tmp, 1, w, h, w)
    pass(tmp, mask, w, h, w, 1)
  }
  let x = w,
    y = h,
    right = -1,
    bottom = -1
  for (let i = 0; i < mask.length; i++)
    if (mask[i]) {
      const u = i % w,
        v = Math.floor(i / w)
      x = Math.min(u, x)
      y = Math.min(v, y)
      right = Math.max(right, u)
      bottom = Math.max(bottom, v)
    }
  return right < 0
    ? null
    : { x, y, w: right - x + 1, h: bottom - y + 1, mask, hard, feather: r }
}
