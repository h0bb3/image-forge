// Image Forge: the image work, free of the page (see test.html).
// Pixels are RGBA bytes, row by row, as in ImageData.

export const LABELS = ['front', 'back', 'left', 'right', 'top', 'bottom'];
const clamp01 = v => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The share of pixels that are not opaque. */
export function alphaShare(d) {
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) n++;
  return n / (d.length / 4);
}

/** The commonest colour along the border: the background of a sheet. */
export function borderColor(d, w, h) {
  const bins = new Map();
  const add = (x, y) => {
    const p = (y * w + x) * 4;
    if (d[p + 3] < 128) return;
    const k = ((d[p] >> 3) << 10) | ((d[p + 1] >> 3) << 5) | (d[p + 2] >> 3);
    let b = bins.get(k);
    if (!b) bins.set(k, (b = [0, 0, 0, 0]));
    b[0]++; b[1] += d[p]; b[2] += d[p + 1]; b[3] += d[p + 2];
  };
  for (let x = 0; x < w; x++) { add(x, 0); add(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { add(0, y); add(w - 1, y); }
  let best = null;
  for (const b of bins.values()) if (!best || b[0] > best[0]) best = b;
  return best ? [1, 2, 3].map(i => Math.round(best[i] / best[0])) : [255, 255, 255];
}

/**
 * Makes the background transparent. A pixel is background when its colour is
 * within `tolerance` (0-255) of `color`; over the next `soft` it fades, and
 * the background's share of its colour is taken out. Unless `holes`, only
 * what is reached from the border goes: a white eye stays in a white sheet.
 * `defringe` gives the smoothed pixels of an edge, which are part thing and
 * part background, their share as alpha and the colour of the thing.
 * `choke` shrinks what is left by that many pixels. `mask` is the work by
 * hand, a byte a pixel: 1 is erased whatever its colour, 2 is kept.
 */
export function removeBackground(src, w, h, { color, tolerance, soft = 0, holes = false, defringe = false, choke = 0, mask = null }) {
  const out = new Uint8ClampedArray(src);
  const n = w * h, [br, bg, bb] = color, lim = tolerance + soft;
  const dist = i => {
    const p = i * 4, r = src[p] - br, g = src[p + 1] - bg, b = src[p + 2] - bb;
    return Math.sqrt((r * r + g * g + b * b) / 3);
  };
  const pass = i => !(mask && mask[i] === 2) && (src[i * 4 + 3] < 8 || dist(i) <= lim);
  const mark = new Uint8Array(n);
  if (holes) {
    for (let i = 0; i < n; i++) if (pass(i)) mark[i] = 1;
  } else {
    const stack = new Int32Array(n);
    let sp = 0;
    const push = i => { if (!mark[i] && pass(i)) { mark[i] = 1; stack[sp++] = i; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp) {
      const i = stack[--sp], x = i % w;
      if (x > 0) push(i - 1);
      if (x < w - 1) push(i + 1);
      if (i >= w) push(i - w);
      if (i < n - w) push(i + w);
    }
  }
  if (mask) for (let i = 0; i < n; i++) if (mask[i] === 1) mark[i] = 1;
  for (let i = 0; i < n; i++) {
    if (!mark[i]) continue;
    if (mask && mask[i] === 1) { out[i * 4 + 3] = 0; continue; }
    const p = i * 4, d = dist(i);
    const a = d <= tolerance || soft <= 0 ? 0 : (d - tolerance) / soft;
    if (a <= 0) { out[p + 3] = 0; continue; }
    if (a >= 1) continue;
    out[p] = br + (src[p] - br) / a;
    out[p + 1] = bg + (src[p + 1] - bg) / a;
    out[p + 2] = bb + (src[p + 2] - bb) / a;
    out[p + 3] = src[p + 3] * a;
  }
  if (defringe) {
    // The two rings of kept pixels along the background. One of them is a
    // mix when it lies on the line from the background colour to the colour
    // of a pixel further in; how far along that line is its alpha.
    const ring = new Uint8Array(n), list = [];
    for (let depth = 1; depth <= 2; depth++) {
      const from = list.length;
      for (let y = 0, i = 0; y < h; y++) {
        for (let x = 0; x < w; x++, i++) {
          if (mark[i] || ring[i]) continue;
          let near = false;
          for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1) && !near; yy++)
            for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1) && !near; xx++)
              near = depth === 1 ? mark[yy * w + xx] === 1 : ring[yy * w + xx] === 1;
          if (near) list.push(i);
        }
      }
      for (let k = from; k < list.length; k++) ring[list[k]] = depth;
    }
    for (const i of list) {
      const p = i * 4, x = i % w, y = (i - x) / w;
      const pr = src[p] - br, pg = src[p + 1] - bg, pb = src[p + 2] - bb;
      let best = 300, alpha = 1, from = -1;
      for (let yy = Math.max(0, y - 3); yy <= Math.min(h - 1, y + 3); yy++) {
        for (let xx = Math.max(0, x - 3); xx <= Math.min(w - 1, x + 3); xx++) {
          const j = yy * w + xx;
          if (mark[j] || ring[j]) continue;
          const q = j * 4, fr = src[q] - br, fg = src[q + 1] - bg, fb = src[q + 2] - bb;
          const ff = fr * fr + fg * fg + fb * fb;
          if (ff < 300) continue;
          const a = clamp01((pr * fr + pg * fg + pb * fb) / ff);
          const res = (pr - a * fr) ** 2 + (pg - a * fg) ** 2 + (pb - a * fb) ** 2;
          if (res < best) { best = res; alpha = a; from = q; }
        }
      }
      if (from < 0 || alpha > 0.97) continue;
      out[p] = src[from]; out[p + 1] = src[from + 1]; out[p + 2] = src[from + 2];
      out[p + 3] = src[p + 3] * alpha;
    }
  }
  chokeAlpha(out, w, h, choke);
  return out;
}

/** Shrinks what is visible by `times` pixels all round, in place. */
export function chokeAlpha(out, w, h, times) {
  const n = w * h;
  for (let k = 0; k < times; k++) {
    const a = new Uint8Array(n);
    for (let i = 0; i < n; i++) a[i] = out[i * 4 + 3];
    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i++) {
        let m = a[i];
        if (!m) continue;
        if (x > 0 && a[i - 1] < m) m = a[i - 1];
        if (x < w - 1 && a[i + 1] < m) m = a[i + 1];
        if (y > 0 && a[i - w] < m) m = a[i - w];
        if (y < h - 1 && a[i + w] < m) m = a[i + w];
        out[i * 4 + 3] = m;
      }
    }
  }
}

/**
 * Applies a matte (the share of the thing in each pixel, 0-255, as a model
 * gives it) to a picture, in place: its alpha is multiplied by it. Pixels
 * kept by hand (`mask` 2) are left. With `color`, the background colour,
 * the part-transparent pixels lose the background's share of their colour.
 */
export function applyMatte(out, w, h, matte, { mask = null, color = null, choke = 0 } = {}) {
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    if (mask && mask[i] === 2) continue;
    const m = matte[i];
    if (m >= 255) continue;
    if (color && m > 0 && out[p + 3] === 255) {
      const a = m / 255;
      out[p] = color[0] + (out[p] - color[0]) / a;
      out[p + 1] = color[1] + (out[p + 1] - color[1]) / a;
      out[p + 2] = color[2] + (out[p + 2] - color[2]) / a;
    }
    out[p + 3] = out[p + 3] * m / 255;
  }
  chokeAlpha(out, w, h, choke);
  return out;
}

/**
 * Sets `mask` to `value` over the area around (x, y) that is one colour:
 * all that is reached from there through pixels within `tolerance` of the
 * colour at that point. Returns how many pixels that was.
 */
export function floodMask(src, w, h, x, y, tolerance, mask, value) {
  const n = w * h, s = (y * w + x) * 4, r0 = src[s], g0 = src[s + 1], b0 = src[s + 2];
  const lim = tolerance * tolerance * 3;
  const seen = new Uint8Array(n), stack = new Int32Array(n);
  let sp = 0, count = 0;
  const push = i => {
    if (seen[i]) return;
    const p = i * 4, r = src[p] - r0, g = src[p + 1] - g0, b = src[p + 2] - b0;
    if (r * r + g * g + b * b <= lim) { seen[i] = 1; stack[sp++] = i; }
  };
  push(y * w + x);
  while (sp) {
    const i = stack[--sp], px = i % w;
    mask[i] = value; count++;
    if (px > 0) push(i - 1);
    if (px < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < n - w) push(i + w);
  }
  return count;
}

/** Sets `mask` to `value` along a brush stroke from (x0, y0) to (x1, y1) of radius `r`. */
export function paintMask(mask, w, h, x0, y0, x1, y1, r, value) {
  const ax = Math.max(0, Math.floor(Math.min(x0, x1) - r)), bx = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + r));
  const ay = Math.max(0, Math.floor(Math.min(y0, y1) - r)), by = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + r));
  const dx = x1 - x0, dy = y1 - y0, len = dx * dx + dy * dy;
  for (let y = ay; y <= by; y++) {
    for (let x = ax; x <= bx; x++) {
      const px = x + .5 - x0, py = y + .5 - y0;
      const t = len ? clamp01((px * dx + py * dy) / len) : 0;
      const ex = px - t * dx, ey = py - t * dy;
      if (ex * ex + ey * ey <= r * r) mask[y * w + x] = value;
    }
  }
}

/** The tight box of what is visible inside `box`, or null if nothing is. */
export function contentBounds(d, w, h, box, threshold = 16) {
  const bx0 = Math.max(0, Math.floor(box.x)), by0 = Math.max(0, Math.floor(box.y));
  const bx1 = Math.min(w, Math.ceil(box.x + box.w)), by1 = Math.min(h, Math.ceil(box.y + box.h));
  let x0 = bx1, y0 = by1, x1 = -1, y1 = -1;
  for (let y = by0; y < by1; y++) {
    let p = (y * w + bx0) * 4 + 3;
    for (let x = bx0; x < bx1; x++, p += 4) {
      if (d[p] > threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * The pieces of a picture: what is visible (alpha above `threshold`), in
 * pieces whose pixels touch, corner to corner too. Returns {label: the piece
 * of each pixel, -1 where nothing is visible; size: the pixels of each piece}.
 */
export function pieces(d, w, h, threshold = 16) {
  const n = w * h, label = new Int32Array(n).fill(-1), size = [], stack = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (label[s] !== -1 || d[s * 4 + 3] <= threshold) continue;
    const k = size.length;
    let sp = 0, count = 0;
    label[s] = k; stack[sp++] = s;
    while (sp) {
      const i = stack[--sp], x = i % w, y = (i - x) / w;
      count++;
      const ax = x > 0 ? -1 : 0, bx = x < w - 1 ? 1 : 0, ay = y > 0 ? -1 : 0, by = y < h - 1 ? 1 : 0;
      for (let dy = ay; dy <= by; dy++) {
        for (let dx = ax; dx <= bx; dx++) {
          const j = i + dy * w + dx;
          if (label[j] === -1 && d[j * 4 + 3] > threshold) { label[j] = k; stack[sp++] = j; }
        }
      }
    }
    size.push(count);
  }
  return { label, size };
}

/** A box as whole pixels inside the picture: [x0, x1) by [y0, y1). */
function pixelRect(b, w, h) {
  const x0 = Math.max(0, Math.min(w, Math.floor(b.x))), x1 = Math.max(x0, Math.min(w, Math.ceil(b.x + b.w)));
  const y0 = Math.max(0, Math.min(h, Math.floor(b.y))), y1 = Math.max(y0, Math.min(h, Math.ceil(b.y + b.h)));
  return { x0, y0, x1, y1, area: (x1 - x0) * (y1 - y0) };
}

/**
 * Which part each pixel belongs to, when the parts are boxes that may
 * overlap. Returns an Int16Array: the index of the box, or -1; when any
 * boxes overlap, transparent pixels are left at -1. A pixel only belongs to
 * a box it lies in; where boxes do not overlap, that is all there is to it.
 * Where they do:
 * - A piece (see `pieces`) that lies wholly within one box goes to it: an
 *   arm of one view that reaches into the box of another stays with its view.
 * - One that lies wholly within several goes to the innermost, if they lie
 *   one inside the other; else to one of them that has nothing else, and
 *   else to the one whose pixels are nearest.
 * - One that lies wholly within none (two views that touch, or a box drawn
 *   across a figure) is divided: a pixel in more than one box goes to the
 *   innermost, or else to the box that is nearest through the piece.
 * - What is faint (alpha up to `threshold`) goes with the part nearest to
 *   it, if one is a few pixels away.
 * - A box that would get nothing visible takes all that lies inside it.
 * `claim` is the work by hand, a byte a pixel: 1 + the index of a box, which
 * then gets that pixel, if it lies in it. `parts` is what `pieces` gives for
 * this picture, or a function that gives it (only called if boxes overlap).
 */
export function owners(d, w, h, boxes, { claim = null, parts = null, threshold = 16 } = {}) {
  const n = w * h, owner = new Int16Array(n).fill(-1), R = boxes.map(b => pixelRect(b, w, h)), nb = R.length;
  const meets = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
  let overlap = false;
  for (let a = 0; a < nb && !overlap; a++) for (let b = a + 1; b < nb && !overlap; b++) overlap = meets(R[a], R[b]);
  if (!overlap) {
    R.forEach((r, b) => { for (let y = r.y0; y < r.y1; y++) owner.fill(b, y * w + r.x0, y * w + r.x1); });
    return owner;
  }
  const { label, size } = typeof parts === 'function' ? parts() : parts || pieces(d, w, h, threshold);
  const within = (a, b) => a.x0 >= b.x0 && a.y0 >= b.y0 && a.x1 <= b.x1 && a.y1 <= b.y1;
  // The box of a set that lies inside all the others, or -1.
  const innermost = set => set.find(a => set.every(b => within(R[a], R[b]))) ?? -1;
  const smallest = set => set.reduce((a, b) => (R[b].area < R[a].area ? b : a));
  const boxesAt = (x, y) => {
    const out = [];
    for (let b = 0; b < nb; b++) { const r = R[b]; if (x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1) out.push(b); }
    return out;
  };
  // Whether box b owns a visible pixel.
  const hasOwn = b => {
    const r = R[b];
    for (let y = r.y0; y < r.y1; y++) for (let i = y * w + r.x0, e = y * w + r.x1; i < e; i++) if (owner[i] === b && label[i] >= 0) return true;
    return false;
  };

  // Which boxes hold which pieces wholly.
  const np = size.length, count = new Int32Array(np), holders = new Map(), touched = new Uint8Array(np);
  const seesSomething = new Uint8Array(nb);
  for (let b = 0; b < nb; b++) {
    const r = R[b], list = [];
    for (let y = r.y0; y < r.y1; y++) {
      for (let i = y * w + r.x0, e = y * w + r.x1; i < e; i++) { const p = label[i]; if (p >= 0 && count[p]++ === 0) list.push(p); }
    }
    for (const p of list) {
      touched[p] = 1;
      if (count[p] === size[p]) { if (!holders.has(p)) holders.set(p, []); holders.get(p).push(b); }
      count[p] = 0;
    }
    seesSomething[b] = list.length > 0 ? 1 : 0;
  }
  const SHARED = -2, OPEN = -3;
  const fate = new Int32Array(np).fill(-1);
  for (let p = 0; p < np; p++) {
    if (!touched[p]) continue;
    const hs = holders.get(p);
    fate[p] = !hs ? SHARED : hs.length === 1 ? hs[0] : innermost(hs) >= 0 ? innermost(hs) : OPEN;
  }

  // Each pixel in a box: decided (1), or waiting to be reached through its
  // piece (2), or from the nearest part (3); or transparent (4), nobody's.
  const state = new Uint8Array(n), open = new Map(), through = [];
  let waiting = 0;
  for (const r of R) {
    for (let y = r.y0; y < r.y1; y++) {
      for (let x = r.x0, i = y * w + x; x < r.x1; x++, i++) {
        if (state[i]) continue;
        const p = label[i], f = p >= 0 ? fate[p] : -1;
        if (f >= 0) { owner[i] = f; state[i] = 1; continue; }
        if (f === OPEN) {
          if (!open.has(p)) open.set(p, []);
          open.get(p).push(i);
          state[i] = 3; waiting++;
          continue;
        }
        if (p < 0 && !d[i * 4 + 3]) { state[i] = 4; continue; }
        let only = -1, many = false;
        for (let b = 0; b < nb && !many; b++) {
          const q = R[b];
          if (x >= q.x0 && x < q.x1 && y >= q.y0 && y < q.y1) { if (only < 0) only = b; else many = true; }
        }
        if (!many) { owner[i] = only; state[i] = 1; continue; }
        const inner = f === SHARED ? innermost(boxesAt(x, y)) : -1;
        if (inner >= 0) { owner[i] = inner; state[i] = 1; continue; }
        state[i] = f === SHARED ? 2 : 3;
        if (f === SHARED) through.push(i);
        waiting++;
      }
    }
  }
  const queue = new Int32Array(n);
  if (through.length) {
    // Grow through the shared pieces, from the pixels of each that are
    // decided, corner to corner as the pieces hang together.
    const mark = new Uint8Array(n);
    let head = 0, tail = 0;
    for (const i of through) {
      const x = i % w, y = (i - x) / w, bx = Math.min(w - 1, x + 1), by = Math.min(h - 1, y + 1);
      for (let yy = Math.max(0, y - 1); yy <= by; yy++) {
        for (let xx = Math.max(0, x - 1), j = yy * w + xx; xx <= bx; xx++, j++) {
          if (state[j] === 1 && label[j] >= 0 && !mark[j]) { mark[j] = 1; queue[tail++] = j; }
        }
      }
    }
    while (head < tail) {
      const i = queue[head++], b = owner[i], r = R[b], x = i % w, y = (i - x) / w;
      const ax = Math.max(r.x0, x - 1), bx = Math.min(r.x1 - 1, x + 1), by = Math.min(r.y1 - 1, y + 1);
      for (let yy = Math.max(r.y0, y - 1); yy <= by; yy++) {
        for (let xx = ax, j = yy * w + ax; xx <= bx; xx++, j++) {
          if (state[j] === 2) { owner[j] = b; state[j] = 1; waiting--; queue[tail++] = j; }
        }
      }
    }
    for (const i of through) if (state[i] === 2) state[i] = 3;
  }
  if (open.size) {
    // A piece that several boxes hold, the largest first: to one of them
    // that has nothing yet, if there is one, else to the one whose visible
    // pixels are nearest, sought outward from the piece within those boxes.
    const got = R.map((_, b) => hasOwn(b)), seen = new Int32Array(n);
    let stamp = 0;
    const nearest = (list, hs) => {
      const s = ++stamp;
      let head = 0, tail = 0;
      for (const k of list) { seen[k] = s; queue[tail++] = k; }
      while (head < tail && tail < 400000) {
        const i = queue[head++], x = i % w, y = (i - x) / w;
        for (let k = 0; k < 4; k++) {
          const xx = k === 0 ? x - 1 : k === 1 ? x + 1 : x, yy = k === 2 ? y - 1 : k === 3 ? y + 1 : y;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (seen[j] === s) continue;
          seen[j] = s;
          if (state[j] === 1 && label[j] >= 0 && hs.includes(owner[j])) return owner[j];
          if (hs.some(b => xx >= R[b].x0 && xx < R[b].x1 && yy >= R[b].y0 && yy < R[b].y1)) queue[tail++] = j;
        }
      }
      return smallest(hs);
    };
    for (const p of [...open.keys()].sort((a, b) => size[b] - size[a])) {
      const hs = holders.get(p), list = open.get(p), bare = hs.filter(b => !got[b]);
      const b = bare.length ? smallest(bare) : nearest(list, hs);
      fate[p] = b; got[b] = true;
      for (const k of list) { owner[k] = b; state[k] = 1; }
    }
  }
  if (through.length || waiting) {
    // What is faint, and what of a shared piece the growing did not reach:
    // with the nearest decided visible pixel a few pixels away whose box it
    // lies in; failing that, with the smallest box it lies in.
    const near = (x, y) => {
      // The box of the decided visible pixel at (xx, yy), if (x, y) lies in it.
      const at = (xx, yy) => {
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) return -1;
        const j = yy * w + xx, b = owner[j];
        return b >= 0 && state[j] === 1 && label[j] >= 0 && x >= R[b].x0 && x < R[b].x1 && y >= R[b].y0 && y < R[b].y1 ? b : -1;
      };
      for (let r = 1; r <= 4; r++) {
        for (let k = -r; k <= r; k++) {
          let b;
          if ((b = at(x + k, y - r)) >= 0 || (b = at(x + k, y + r)) >= 0 || (b = at(x - r, y + k)) >= 0 || (b = at(x + r, y + k)) >= 0) return b;
        }
      }
      return smallest(boxesAt(x, y));
    };
    for (const r of R) {
      for (let y = r.y0; y < r.y1; y++) {
        for (let x = r.x0, i = y * w + x; x < r.x1; x++, i++) if (state[i] === 3) { owner[i] = near(x, y); state[i] = 1; }
      }
    }
  }

  // A box with nothing visible of its own takes what lies inside it.
  const empty = R.map((_, b) => b).filter(b => seesSomething[b] && !hasOwn(b)).sort((a, b) => R[a].area - R[b].area || a - b);
  if (empty.length) {
    const taken = new Uint8Array(n);
    for (const b of empty) {
      const r = R[b];
      for (let y = r.y0; y < r.y1; y++) for (let i = y * w + r.x0, e = y * w + r.x1; i < e; i++) if (!taken[i]) { owner[i] = b; taken[i] = 1; }
    }
  }

  if (claim) {
    R.forEach((r, b) => {
      for (let y = r.y0; y < r.y1; y++) for (let i = y * w + r.x0, e = y * w + r.x1; i < e; i++) if (claim[i] === b + 1) owner[i] = b;
    });
  }
  return owner;
}

/**
 * The picture of part `k`: its pixels (as `owners` gives them) inside its
 * box, all else transparent; with `trim`, cut down to what is visible of it
 * (unless nothing is). Returns {x, y, w, h, data: RGBA of that rectangle}.
 */
export function cutOut(d, w, h, owner, k, box, { trim = true, threshold = 16 } = {}) {
  const R = pixelRect(box, w, h);
  let x0 = R.x0, y0 = R.y0, x1 = R.x1 - 1, y1 = R.y1 - 1;
  if (trim) {
    let ax = R.x1, ay = R.y1, bx = -1, by = -1;
    for (let y = R.y0; y < R.y1; y++) {
      for (let x = R.x0, i = y * w + x; x < R.x1; x++, i++) {
        if (owner[i] !== k || d[i * 4 + 3] <= threshold) continue;
        if (x < ax) ax = x;
        if (x > bx) bx = x;
        if (y < ay) ay = y;
        by = y;
      }
    }
    if (bx >= 0) { x0 = ax; y0 = ay; x1 = bx; y1 = by; }
  }
  const cw = Math.max(1, x1 - x0 + 1), ch = Math.max(1, y1 - y0 + 1), data = new Uint8ClampedArray(cw * ch * 4);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0, i = y * w + x, o = (y - y0) * cw * 4; x <= x1; x++, i++, o += 4) {
      if (owner[i] !== k) continue;
      data[o] = d[i * 4]; data[o + 1] = d[i * 4 + 1]; data[o + 2] = d[i * 4 + 2]; data[o + 3] = d[i * 4 + 3];
    }
  }
  return { x: x0, y: y0, w: cw, h: ch, data };
}

/** Boxes as one reads them: rows from the top, each from the left. */
export function readingOrder(boxes) {
  const rest = [...boxes].sort((a, b) => a.y - b.y), out = [];
  while (rest.length) {
    const bottom = rest[0].y + rest[0].h;
    const row = rest.filter(b => b.y + b.h / 2 < bottom);
    row.sort((a, b) => a.x - b.x);
    out.push(...row);
    for (const b of row) rest.splice(rest.indexOf(b), 1);
  }
  return out;
}

/**
 * The separate things in a picture with a transparent background, as boxes
 * in reading order. Pieces nearer each other than `gap` (a share of the
 * longer side) are one thing; things smaller than `minArea` (a share of the
 * picture) are dropped.
 */
export function detectParts(d, w, h, { gap = 0.012, minArea = 0.0015, grid = 400 } = {}) {
  const s = Math.min(1, grid / Math.max(w, h));
  const gw = Math.max(1, Math.ceil(w * s)), gh = Math.max(1, Math.ceil(h * s));
  const m = new Uint8Array(gw * gh);
  for (let y = 0; y < h; y++) {
    const row = Math.min(gh - 1, Math.floor(y * s)) * gw;
    let p = y * w * 4 + 3;
    for (let x = 0; x < w; x++, p += 4) if (d[p] > 32) m[row + Math.min(gw - 1, Math.floor(x * s))] = 1;
  }
  // Grow by half the gap, so that pieces a gap apart meet.
  const r = Math.round(gap * Math.max(gw, gh) / 2);
  let dm = m;
  if (r > 0) {
    const t = new Uint8Array(gw * gh);
    dm = new Uint8Array(gw * gh);
    for (let y = 0; y < gh; y++)
      for (let x = 0; x < gw; x++)
        if (m[y * gw + x]) for (let k = Math.max(0, x - r); k <= Math.min(gw - 1, x + r); k++) t[y * gw + k] = 1;
    for (let y = 0; y < gh; y++)
      for (let x = 0; x < gw; x++)
        if (t[y * gw + x]) for (let k = Math.max(0, y - r); k <= Math.min(gh - 1, y + r); k++) dm[k * gw + x] = 1;
  }
  const seen = new Uint8Array(gw * gh), stack = new Int32Array(gw * gh), boxes = [];
  for (let start = 0; start < gw * gh; start++) {
    if (!dm[start] || seen[start]) continue;
    let sp = 0, x0 = gw, y0 = gh, x1 = -1, y1 = -1, area = 0;
    seen[start] = 1; stack[sp++] = start;
    while (sp) {
      const i = stack[--sp], x = i % gw, y = (i - x) / gw;
      if (m[i]) {
        area++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
          const j = ny * gw + nx;
          if (dm[j] && !seen[j]) { seen[j] = 1; stack[sp++] = j; }
        }
      }
    }
    if (area < Math.max(1, minArea * gw * gh)) continue;
    const bx = Math.floor(x0 / s), by = Math.floor(y0 / s);
    const rough = { x: bx, y: by, w: Math.min(w, Math.ceil((x1 + 1) / s)) - bx, h: Math.min(h, Math.ceil((y1 + 1) / s)) - by };
    boxes.push(contentBounds(d, w, h, rough, 32) || rough);
  }
  return readingOrder(boxes);
}

/**
 * Where each cut-out goes in its exported picture. `items` are sizes {w, h};
 * `padding` is a percentage of the longer side, `square` makes each picture
 * square, `same` gives all of them one size (so the views keep their scale
 * to each other), `size` scales the longer side to that many pixels (0: as
 * it is). Returns the picture size W, H and the rectangle x, y, w, h in it.
 */
export function layoutViews(items, { padding = 0, square = false, same = false, size = 0 }) {
  const frames = items.map(it => {
    const pad = Math.round(Math.max(it.w, it.h) * padding / 100);
    let W = it.w + 2 * pad, H = it.h + 2 * pad;
    if (square) W = H = Math.max(W, H);
    return { W, H };
  });
  if (same && frames.length) {
    const W = Math.max(...frames.map(f => f.W)), H = Math.max(...frames.map(f => f.H));
    for (const f of frames) { f.W = W; f.H = H; }
  }
  return items.map((it, i) => {
    const { W, H } = frames[i];
    const k = size > 0 ? size / Math.max(W, H) : 1;
    const ow = Math.max(1, Math.round(W * k)), oh = Math.max(1, Math.round(H * k));
    return { W: ow, H: oh, x: (ow - it.w * k) / 2, y: (oh - it.h * k) / 2, w: it.w * k, h: it.h * k };
  });
}

let crcTable;
export function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A zip archive of `files` ({name, data: Uint8Array}), stored as they are. */
export function zip(files, date = new Date()) {
  const enc = new TextEncoder();
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const day = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.data), len = f.data.length;
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(6, 0x0800, true);
    head.setUint16(10, time, true); head.setUint16(12, day, true); head.setUint32(14, crc, true);
    head.setUint32(18, len, true); head.setUint32(22, len, true); head.setUint16(26, name.length, true);
    parts.push(new Uint8Array(head.buffer), name, f.data);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true); dir.setUint16(4, 20, true); dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true); dir.setUint16(12, time, true); dir.setUint16(14, day, true);
    dir.setUint32(16, crc, true); dir.setUint32(20, len, true); dir.setUint32(24, len, true);
    dir.setUint16(28, name.length, true); dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), name);
    offset += 30 + name.length + len;
  }
  const size = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of all) { out.set(c, at); at += c.length; }
  return out;
}

/** The files of an archive made by `zip` (stored ones only), as {name, data}. */
export function unzip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), dec = new TextDecoder(), out = [];
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip archive');
  let p = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0; i--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('broken zip archive');
    if (v.getUint16(p + 10, true) !== 0) throw new Error('compressed zip archive');
    const size = v.getUint32(p + 20, true), nameLen = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true);
    const start = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true);
    out.push({ name: dec.decode(bytes.subarray(p + 46, p + 46 + nameLen)), data: bytes.slice(start, start + size) });
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return out;
}

/**
 * The views as flat quads in space. `sizes` gives the size {w, h} in pixels
 * of the picture of each view there is. The thing stands on y = 0, is 1 high
 * (its front, back and sides share that height scale), looks along +z, and
 * is centred on the y axis. A view is named by where it is seen from, as in
 * a drawing: the right view from +x, the top view from above with the front
 * at its lower edge. `box`: each quad on its side of the box around the
 * thing; otherwise front and back, and left and right, cross in the middle.
 * `swap` exchanges left and right (for sheets that name the sides by the
 * thing's own left and right). Returns, for each view, {label, positions:
 * its corners as the picture has them (top left, top right, bottom right,
 * bottom left; 12 numbers), doubleSided: nothing covers its other side}.
 */
export function quads(sizes, { box = false, swap = false } = {}) {
  const size = l => sizes[l];
  const most = (labels, key) => Math.max(0, ...labels.filter(size).map(l => size(l)[key]));
  const H = most(['front', 'back', 'left', 'right'], 'h');
  let W = most(['front', 'back'], 'w') || most(['top', 'bottom'], 'w');
  let D = most(['left', 'right'], 'w') || most(['top', 'bottom'], 'h');
  W ||= D; D ||= W;
  const s = 1 / (H || Math.max(W, D) || 1);
  const out = [];
  for (const label of LABELS) {
    if (!size(label)) continue;
    const { w, h } = size(label), side = swap ? { left: 'right', right: 'left' }[label] || label : label;
    const a = w / 2;
    let p;
    if (side === 'front' || side === 'back') {
      const z = (box ? D / 2 : 0) * (side === 'front' ? 1 : -1), x = side === 'front' ? a : -a;
      p = [-x, h, z, x, h, z, x, 0, z, -x, 0, z];
    } else if (side === 'left' || side === 'right') {
      const x = (box ? W / 2 : 0) * (side === 'right' ? 1 : -1), z = side === 'right' ? a : -a;
      p = [x, h, z, x, h, -z, x, 0, -z, x, 0, z];
    } else {
      const y = box ? (side === 'top' ? H : 0) : H / 2, z = side === 'top' ? h / 2 : -h / 2;
      p = [-a, y, -z, a, y, -z, a, y, z, -a, y, z];
    }
    const other = { front: 'back', back: 'front', left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[label];
    out.push({ label, positions: p.map(v => v * s), doubleSided: !size(other) });
  }
  return out;
}

/**
 * A binary glTF (.glb) of textured quads: `meshes` are {name, positions (as
 * from `quads`), doubleSided, png: the picture as PNG bytes}. Unlit, with
 * the transparency of the pictures cut at half.
 */
export function glb(meshes) {
  const chunks = [], views = [];
  let length = 0;
  const add = (bytes, target) => {
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, ...(target ? { target } : {}) });
    chunks.push(bytes);
    length += bytes.length;
    const pad = (4 - length % 4) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); length += pad; }
    return views.length - 1;
  };
  const bytes = a => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const uv = add(bytes(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1])), 34962);
  const index = add(bytes(new Uint16Array([0, 3, 2, 0, 2, 1])), 34963);
  const json = {
    asset: { version: '2.0', generator: 'Image Forge' },
    extensionsUsed: ['KHR_materials_unlit'],
    scene: 0, scenes: [{ nodes: meshes.map((_, i) => i) }],
    nodes: [], meshes: [], materials: [], textures: [], images: [],
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    accessors: [
      { bufferView: uv, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: index, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    bufferViews: views, buffers: [],
  };
  meshes.forEach((m, i) => {
    const p = Float32Array.from(m.positions), axis = k => [0, 1, 2, 3].map(c => p[c * 3 + k]);
    json.accessors.push({
      bufferView: add(bytes(p), 34962), componentType: 5126, count: 4, type: 'VEC3',
      min: [0, 1, 2].map(k => Math.min(...axis(k))), max: [0, 1, 2].map(k => Math.max(...axis(k))),
    });
    json.images.push({ bufferView: add(m.png), mimeType: 'image/png', name: m.name });
    json.textures.push({ sampler: 0, source: i });
    json.materials.push({
      name: m.name, alphaMode: 'MASK', alphaCutoff: 0.5, doubleSided: !!m.doubleSided,
      pbrMetallicRoughness: { baseColorTexture: { index: i }, metallicFactor: 0, roughnessFactor: 1 },
      extensions: { KHR_materials_unlit: {} },
    });
    json.meshes.push({ name: m.name, primitives: [{ attributes: { POSITION: 2 + i, TEXCOORD_0: 0 }, indices: 1, material: i }] });
    json.nodes.push({ name: m.name, mesh: i });
  });
  json.buffers.push({ byteLength: length });
  let text = new TextEncoder().encode(JSON.stringify(json));
  if (text.length % 4) { const t = new Uint8Array(text.length + 4 - text.length % 4).fill(32); t.set(text); text = t; }
  const out = new Uint8Array(12 + 8 + text.length + 8 + length), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, text.length, true); dv.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  let at = 20 + text.length;
  dv.setUint32(at, length, true); dv.setUint32(at + 4, 0x004e4942, true);
  at += 8;
  for (const ch of chunks) { out.set(ch, at); at += ch.length; }
  return out;
}
