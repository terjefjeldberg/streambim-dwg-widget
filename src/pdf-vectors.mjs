// PDF.js 5.4.x constructPath uses packed DrawOPS (0 move, 1 line, 2 cubic,
// 3 quadratic, 4 close). Extract BEFORE render(), which replaces it with Path2D.
const I = [1, 0, 0, 1, 0, 0];
export function multiply(a, b) {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}
export function transform(p, m) {
  return {
    x: m[0] * p.x + m[2] * p.y + m[4],
    y: m[1] * p.x + m[3] * p.y + m[5],
  };
}
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a, b, t = 0.5) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
const cross = (a, b) => a.x * b.y - a.y * b.x;
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export function projection(p, a, b) {
  const v = sub(b, a),
    den = v.x * v.x + v.y * v.y,
    t = den
      ? Math.max(0, Math.min(1, ((p.x - a.x) * v.x + (p.y - a.y) * v.y) / den))
      : 0;
  return { ...lerp(a, b, t), t };
}
export function intersection(a, b, c, d) {
  const r = sub(b, a),
    s = sub(d, c),
    den = cross(r, s);
  if (Math.abs(den) < 1e-10) return;
  const t = cross(sub(c, a), s) / den,
    u = cross(sub(c, a), r) / den;
  if (t < -1e-8 || t > 1 + 1e-8 || u < -1e-8 || u > 1 + 1e-8) return;
  return { ...lerp(a, b, t), t, u };
}
function inPolygon(p, loops, evenOdd) {
  let winding = 0,
    crossings = 0;
  for (const loop of loops)
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i],
        b = loop[(i + 1) % loop.length];
      if (distance(p, projection(p, a, b)) < 1e-7) return true;
      if (
        a.y > p.y !== b.y > p.y &&
        p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
      )
        crossings++;
      const side = cross(sub(b, a), sub(p, a));
      if (a.y <= p.y && b.y > p.y && side > 0) winding++;
      else if (a.y > p.y && b.y <= p.y && side < 0) winding--;
    }
  return evenOdd ? crossings % 2 === 1 : winding !== 0;
}
function clipLine(a, b, clips) {
  let pieces = [[a, b]];
  for (const { loops, evenOdd } of clips) {
    const next = [];
    for (const [start, end] of pieces) {
      const ts = [0, 1];
      for (const loop of loops)
        for (let i = 0; i < loop.length; i++) {
          const hit = intersection(
            start,
            end,
            loop[i],
            loop[(i + 1) % loop.length],
          );
          if (hit) ts.push(Math.max(0, Math.min(1, hit.t)));
        }
      ts.sort((x, y) => x - y);
      for (let i = 1; i < ts.length; i++) {
        if (ts[i] - ts[i - 1] < 1e-9) continue;
        if (
          inPolygon(lerp(start, end, (ts[i] + ts[i - 1]) / 2), loops, evenOdd)
        )
          next.push([lerp(start, end, ts[i - 1]), lerp(start, end, ts[i])]);
      }
    }
    pieces = next;
    if (!pieces.length) break;
  }
  return pieces;
}
function flattenCubic(a, b, c, d, output, depth = 0) {
  const flat = Math.max(
    distance(b, projection(b, a, d)),
    distance(c, projection(c, a, d)),
  );
  if (flat <= 0.15 || depth >= 12) {
    output.push(d);
    return;
  }
  const ab = lerp(a, b),
    bc = lerp(b, c),
    cd = lerp(c, d),
    abc = lerp(ab, bc),
    bcd = lerp(bc, cd),
    mid = lerp(abc, bcd);
  flattenCubic(a, ab, abc, mid, output, depth + 1);
  flattenCubic(mid, bcd, cd, d, output, depth + 1);
}
function decode(data, m) {
  const paths = [];
  let path, at, start;
  const point = (x, y) => transform({ x, y }, m);
  for (let i = 0; i < data.length;) {
    const op = data[i++];
    if (op === 0) {
      at = point(data[i++], data[i++]);
      start = at;
      path = { points: [at], curves: [] };
      paths.push(path);
    } else if (op === 1) {
      const end = point(data[i++], data[i++]);
      if (path && at) {
        path.points.push(end);
        path.curves.push(false);
      }
      at = end;
    } else if (op === 2 || op === 3) {
      const b = point(data[i++], data[i++]);
      let c, d;
      if (op === 2) {
        c = point(data[i++], data[i++]);
        d = point(data[i++], data[i++]);
      } else {
        d = point(data[i++], data[i++]);
        c = lerp(d, b, 2 / 3);
      }
      if (at && path) {
        const points = [];
        flattenCubic(at, op === 3 ? lerp(at, b, 2 / 3) : b, c, d, points);
        path.points.push(...points);
        path.curves.push(...points.map(() => true));
      }
      at = d;
    } else if (op === 4) {
      if (path && at && start) {
        path.points.push(start);
        path.curves.push(false);
        at = start;
      }
    } else break;
  }
  return paths;
}
export function extractVectors(operators, OPS, viewport, visibility) {
  const segments = [],
    vertices = [];
  const base = Array.from(viewport.transform);
  let state = {
      matrix: I,
      clips: [],
      strokeAlpha: 1,
      fillAlpha: 1,
      visible: true,
    },
    stack = [],
    pendingClip,
    markedVisibility = [],
    limited = false,
    imageCoverage = 0,
    skipped = 0;
  const maxSegments = 90000;
  const pageLoop = [
    { x: 0, y: 0 },
    { x: viewport.width, y: 0 },
    { x: viewport.width, y: viewport.height },
    { x: 0, y: viewport.height },
  ];
  state.clips = [{ loops: [pageLoop], evenOdd: false }];
  const save = () =>
    stack.push({
      ...state,
      matrix: [...state.matrix],
      clips: [...state.clips],
    });
  const restore = () => {
    if (stack.length) state = stack.pop();
    pendingClip = undefined;
  };
  const box = (bbox, m) =>
    [
      { x: bbox[0], y: bbox[1] },
      { x: bbox[2], y: bbox[1] },
      { x: bbox[2], y: bbox[3] },
      { x: bbox[0], y: bbox[3] },
    ].map((p) => transform(p, m));
  for (let i = 0; i < operators.fnArray.length; i++) {
    const op = operators.fnArray[i],
      args = operators.argsArray[i] || [];
    if (op === OPS.save) save();
    else if (op === OPS.restore) restore();
    else if (op === OPS.transform) state.matrix = multiply(state.matrix, args);
    else if (op === OPS.paintFormXObjectBegin || op === OPS.beginGroup) {
      save();
      const matrix = op === OPS.beginGroup ? args[0]?.matrix : args[0],
        bbox = op === OPS.beginGroup ? args[0]?.bbox : args[1];
      if (matrix) state.matrix = multiply(state.matrix, matrix);
      if (bbox)
        state.clips.push({
          loops: [box(bbox, multiply(base, state.matrix))],
          evenOdd: false,
        });
    } else if (op === OPS.paintFormXObjectEnd || op === OPS.endGroup) restore();
    else if (op === OPS.setGState) {
      for (const [key, v] of args[0] || []) {
        if (key === "CA") state.strokeAlpha = v;
        if (key === "ca") state.fillAlpha = v;
      }
    } else if (op === OPS.clip || op === OPS.eoClip)
      pendingClip = op === OPS.eoClip;
    else if (op === OPS.beginMarkedContentProps && args[0] === "OC") {
      markedVisibility.push(state.visible);
      state.visible = state.visible && (visibility?.(args[1]) ?? false);
    } else if (op === OPS.beginMarkedContent) {
      markedVisibility.push(state.visible);
    } else if (op === OPS.beginMarkedContentProps && args[0] !== "OC") {
      markedVisibility.push(state.visible);
    } else if (op === OPS.endMarkedContent && markedVisibility.length)
      state.visible = markedVisibility.pop();
    else if (
      [
        OPS.paintImageXObject,
        OPS.paintInlineImageXObject,
        OPS.paintImageMaskXObject,
      ].includes(op) &&
      state.visible
    ) {
      const pts = box([0, 0, 1, 1], multiply(base, state.matrix));
      const xs = pts.map((p) => p.x),
        ys = pts.map((p) => p.y);
      imageCoverage = Math.max(
        imageCoverage,
        (Math.max(
          0,
          Math.min(viewport.width, Math.max(...xs)) -
            Math.max(0, Math.min(...xs)),
        ) *
          Math.max(
            0,
            Math.min(viewport.height, Math.max(...ys)) -
              Math.max(0, Math.min(...ys)),
          )) /
          (viewport.width * viewport.height),
      );
    } else if (op === OPS.constructPath) {
      const [paint, packed] = args;
      const data = packed?.[0];
      if (!data || typeof data[0] !== "number") {
        if (pendingClip !== undefined) {
          state.clips.push({ loops: [], evenOdd: pendingClip });
          pendingClip = undefined;
        }
        skipped++;
        continue;
      }
      const paths = decode(data, multiply(base, state.matrix));
      const stroke = [
          OPS.stroke,
          OPS.closeStroke,
          OPS.fillStroke,
          OPS.eoFillStroke,
          OPS.closeFillStroke,
          OPS.closeEOFillStroke,
        ].includes(paint),
        fill = [
          OPS.fill,
          OPS.eoFill,
          OPS.fillStroke,
          OPS.eoFillStroke,
          OPS.closeFillStroke,
          OPS.closeEOFillStroke,
        ].includes(paint);
      if (
        state.visible &&
        ((stroke && state.strokeAlpha > 0.001) ||
          (fill && state.fillAlpha > 0.001))
      ) {
        for (const path of paths) {
          if (
            fill &&
            path.points.length > 2 &&
            distance(path.points[0], path.points.at(-1)) > 1e-8
          ) {
            path.points.push(path.points[0]);
            path.curves.push(false);
          }
          for (let j = 1; j < path.points.length; j++) {
            const a = path.points[j - 1],
              b = path.points[j];
            if (
              !Number.isFinite(a.x + a.y + b.x + b.y) ||
              distance(a, b) < 1e-6
            )
              continue;
            for (const [c, d] of clipLine(a, b, state.clips)) {
              if (segments.length >= maxSegments) {
                limited = true;
                break;
              }
              segments.push({
                a: c,
                b: d,
                curve: path.curves[j - 1],
                source: "vector",
              });
              if (!path.curves[j - 1]) {
                vertices.push(c, d);
              } else {
                if (j === 1 || !path.curves[j - 2]) vertices.push(c);
                if (j === path.points.length - 1 || !path.curves[j])
                  vertices.push(d);
              }
            }
            if (limited) break;
          }
          if (limited) break;
        }
      }
      if (pendingClip !== undefined) {
        const loops = paths.map((p) => p.points).filter((p) => p.length >= 3);
        state.clips.push({ loops, evenOdd: pendingClip });
        pendingClip = undefined;
      }
    }
    if (limited) break;
  }
  return { segments, vertices, imageCoverage, limited, skipped };
}
export class SnapIndex {
  constructor(segments = [], vertices = []) {
    this.segments = segments;
    this.vertices = vertices;
    this.cells = new Map();
    this.points = new Map();
    this.long = [];
    const seen = new Set();
    for (const p of vertices) {
      if (!Number.isFinite(p.x + p.y)) continue;
      const k = `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      this.addPoint(p, "endpoint");
    }
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      if (!s.curve) this.addPoint(lerp(s.a, s.b), "midpoint", s.source);
      const x0 = Math.floor(Math.min(s.a.x, s.b.x) / 32),
        x1 = Math.floor(Math.max(s.a.x, s.b.x) / 32),
        y0 = Math.floor(Math.min(s.a.y, s.b.y) / 32),
        y1 = Math.floor(Math.max(s.a.y, s.b.y) / 32);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 256) {
        this.long.push(i);
        continue;
      }
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const key = `${x},${y}`;
          if (!this.cells.has(key)) this.cells.set(key, []);
          this.cells.get(key).push(i);
        }
    }
  }
  addPoint(p, kind, source = p.source || "vector") {
    const k = `${Math.floor(p.x / 32)},${Math.floor(p.y / 32)}`;
    if (!this.points.has(k)) this.points.set(k, []);
    this.points.get(k).push({ ...p, kind, source });
  }
  candidates(p, r) {
    const ids = new Set(this.long),
      points = [];
    for (
      let x = Math.floor((p.x - r) / 32);
      x <= Math.floor((p.x + r) / 32);
      x++
    )
      for (
        let y = Math.floor((p.y - r) / 32);
        y <= Math.floor((p.y + r) / 32);
        y++
      ) {
        const k = `${x},${y}`;
        for (const id of this.cells.get(k) || []) ids.add(id);
        points.push(...(this.points.get(k) || []));
      }
    return { ids: [...ids], points };
  }
  nearest(p, r) {
    if (!(r > 0) || !Number.isFinite(p.x + p.y + r)) return;
    const { ids, points } = this.candidates(p, r);
    const hits = [];
    const add = (h) => {
      const d = distance(p, h);
      if (d <= r) hits.push({ ...h, d });
    };
    for (const point of points) add(point);
    const local = ids
      .map((i) => this.segments[i])
      .filter((s) => distance(p, projection(p, s.a, s.b)) <= r);
    for (const s of local)
      add({
        ...projection(p, s.a, s.b),
        kind: s.curve ? "curve" : "edge",
        source: s.source,
      });
    // Bounded local intersections avoid an O(n²) pass over an entire CAD sheet.
    if (local.length <= 80)
      for (let i = 0; i < local.length; i++)
        for (let j = i + 1; j < local.length; j++) {
          const a = local[i],
            b = local[j];
          if (a.curve || b.curve) continue;
          const hit = intersection(a.a, a.b, b.a, b.b);
          if (hit)
            add({
              ...hit,
              kind: "intersection",
              source:
                a.source === "raster" || b.source === "raster"
                  ? "raster"
                  : "vector",
            });
        }
    const priority = {
      endpoint: 0,
      intersection: 0,
      midpoint: 1,
      edge: 2,
      curve: 2,
    };
    hits.sort(
      (a, b) =>
        (a.source === "raster" ? 1 : 0) - (b.source === "raster" ? 1 : 0) ||
        priority[a.kind] - priority[b.kind] ||
        a.d - b.d,
    );
    return hits[0];
  }
}
