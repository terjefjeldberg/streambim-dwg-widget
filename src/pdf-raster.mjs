// Approximate image linework: threshold -> Zhang-Suen thinning -> skeleton graph
// -> simplified polylines. Runs in a worker; never treated as exact PDF geometry.
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function deviation(p, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    den = dx * dx + dy * dy,
    t = den
      ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / den))
      : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function simplify(points, tolerance) {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let max = tolerance,
      index = -1;
    for (let i = a + 1; i < b; i++) {
      const d = deviation(points[i], points[a], points[b]);
      if (d > max) {
        max = d;
        index = i;
      }
    }
    if (index !== -1) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}
export function traceRaster(rgba, width, height, pageWidth, pageHeight) {
  if (
    width < 3 ||
    height < 3 ||
    width * height > 2400000 ||
    rgba.length !== width * height * 4
  )
    throw Error("Ugyldig bilde for linjegjenkjenning.");
  const pixels = new Uint8Array(width * height),
    candidates = [];
  let dark = 0;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const n = y * width + x,
        i = n * 4;
      const luminance =
        0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
      if (luminance < 155 && rgba[i + 3] > 128) {
        pixels[n] = 1;
        candidates.push(n);
        dark++;
      }
    }
  // Photographs, filled maps and dark pages have no reliable drawing skeleton.
  if (dark / (width * height) > 0.38)
    return { segments: [], vertices: [], limited: false, rejected: true };
  const offsets = [
      -width,
      -width + 1,
      1,
      width + 1,
      width,
      width - 1,
      -1,
      -width - 1,
    ],
    remove = [];
  let changes = true,
    iterations = 0,
    active = candidates;
  while (changes && iterations++ < 64) {
    changes = false;
    for (let phase = 0; phase < 2; phase++) {
      remove.length = 0;
      for (const n of active) {
        if (!pixels[n]) continue;
        const v = offsets.map((o) => pixels[n + o]),
          count = v.reduce((s, a) => s + a, 0);
        if (count < 2 || count > 6) continue;
        let transitions = 0;
        for (let i = 0; i < 8; i++)
          if (v[i] === 0 && v[(i + 1) % 8] === 1) transitions++;
        if (transitions !== 1) continue;
        const [p2, , p4, , p6, , p8] = v;
        if (
          phase === 0
            ? p2 * p4 * p6 || p4 * p6 * p8
            : p2 * p4 * p8 || p2 * p6 * p8
        )
          continue;
        remove.push(n);
      }
      if (remove.length) {
        changes = true;
        for (const n of remove) pixels[n] = 0;
      }
    }
    if (iterations % 4 === 0) active = active.filter((n) => pixels[n]);
  }
  active = active.filter((n) => pixels[n]);
  const visited = new Uint8Array(pixels.length),
    segments = [],
    vertices = [];
  const sx = pageWidth / width,
    sy = pageHeight / height;
  const point = (n) => ({
    x: ((n % width) + 0.5) * sx,
    y: (Math.floor(n / width) + 0.5) * sy,
    source: "raster",
  });
  const neighbors = (n) => {
    const out = [];
    for (let i = 0; i < 8; i++) {
      const next = n + offsets[i];
      if (!pixels[next]) continue;
      // A diagonal between orthogonally connected pixels forms a spurious triangle.
      if (
        i % 2 &&
        pixels[n + offsets[(i + 7) % 8]] &&
        pixels[n + offsets[(i + 1) % 8]]
      )
        continue;
      out.push({ n: next, d: i });
    }
    return out;
  };
  const mark = (a, b, d) => {
    visited[a] |= 1 << d;
    visited[b] |= 1 << ((d + 4) % 8);
  };
  const walk = (start, first) => {
    let previous = start,
      current = first.n;
    const chain = [point(start)];
    mark(start, current, first.d);
    let length = 0;
    for (let limit = 0; limit < 100000; limit++) {
      const here = point(current);
      length += dist(chain.at(-1), here);
      chain.push(here);
      if (current === start) break;
      const next = neighbors(current);
      if (next.length !== 2) break;
      const step = next.find((s) => s.n !== previous);
      if (!step || visited[current] & (1 << step.d)) break;
      mark(current, step.n, step.d);
      previous = current;
      current = step.n;
    }
    if (length < 10 * Math.min(sx, sy)) return;
    const simple = simplify(chain, Math.max(sx, sy) * 0.85);
    for (let i = 1; i < simple.length; i++) {
      if (segments.length >= 24000) break;
      if (dist(simple[i - 1], simple[i]) < 2 * Math.min(sx, sy)) continue;
      segments.push({
        a: simple[i - 1],
        b: simple[i],
        curve: false,
        source: "raster",
      });
      vertices.push(simple[i - 1], simple[i]);
    }
  };
  for (const n of active) {
    const ns = neighbors(n);
    if (ns.length === 2) continue;
    for (const first of ns) if (!(visited[n] & (1 << first.d))) walk(n, first);
    if (segments.length >= 24000) break;
  }
  // Closed loops have no degree != 2 start node.
  if (segments.length < 24000)
    for (const n of active) {
      for (const first of neighbors(n))
        if (!(visited[n] & (1 << first.d))) walk(n, first);
      if (segments.length >= 24000) break;
    }
  return {
    segments,
    vertices,
    limited: segments.length >= 24000 || iterations > 64,
    rejected: false,
  };
}
