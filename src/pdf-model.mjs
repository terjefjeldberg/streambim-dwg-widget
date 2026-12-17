// Coordinates use the PDF.js scale=1 display viewport, independent of screen zoom.
export const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
export function polygonArea(points) {
  return (
    Math.abs(
      points.reduce((sum, p, i) => {
        const q = points[(i + 1) % points.length];
        return sum + p.x * q.y - q.x * p.y;
      }, 0),
    ) / 2
  );
}
export function bounds(points) {
  const xs = points.map((p) => p.x),
    ys = points.map((p) => p.y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    w: Math.max(...xs) - Math.min(...xs),
    h: Math.max(...ys) - Math.min(...ys),
  };
}
export function measurement(a, metersPerPoint) {
  if (!metersPerPoint) return "";
  const value =
    a.kind === "area"
      ? polygonArea(a.points) * metersPerPoint ** 2
      : a.points.slice(1).reduce((s, p, i) => s + distance(a.points[i], p), 0) *
        metersPerPoint;
  return `${a.approximate ? "≈ " : ""}${value.toLocaleString("nb-NO", { maximumFractionDigits: 2 })} ${a.kind === "area" ? "m²" : "m"}`;
}
export function validateState(value) {
  if (
    !value ||
    value.version !== 1 ||
    !Array.isArray(value.annotations) ||
    !value.scales ||
    typeof value.scales !== "object"
  )
    throw new Error("Ugyldig annotasjonsfil.");
  const kinds = new Set([
    "pen",
    "highlight",
    "rect",
    "ellipse",
    "arrow",
    "text",
    "length",
    "area",
    "fill",
  ]);
  if (value.annotations.length > 20000)
    throw new Error("For mange markeringer.");
  for (const a of value.annotations) {
    if (
      (a.approximate !== undefined && typeof a.approximate !== "boolean") ||
      !kinds.has(a.kind) ||
      !Number.isInteger(a.page) ||
      a.page < 1 ||
      !Array.isArray(a.points) ||
      a.points.length < 1 ||
      a.points.length > 100000 ||
      a.points.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y)) ||
      !/^#[0-9a-f]{6}$/i.test(a.color) ||
      !Number.isFinite(a.width) ||
      a.width < 0.1 ||
      a.width > 50 ||
      typeof a.id !== "string" ||
      (a.text !== undefined &&
        (typeof a.text !== "string" || a.text.length > 10000))
    )
      throw new Error("Ugyldig markering.");
  }
  for (const scale of Object.values(value.scales))
    if (typeof scale !== "number" || !Number.isFinite(scale) || scale <= 0)
      throw new Error("Ugyldig målestokk.");
  return value;
}
export function historyStep(stack, index, state) {
  const next = stack.slice(0, index + 1);
  next.push(JSON.stringify(state));
  if (next.length > 80) next.shift();
  return { stack: next, index: next.length - 1 };
}
