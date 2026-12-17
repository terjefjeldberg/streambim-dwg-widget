import { bounds, measurement } from "./pdf-model.mjs";
export type Point = { x: number; y: number };
export type Mark = {
  id: string;
  kind: string;
  page: number;
  points: Point[];
  color: string;
  width: number;
  text?: string;
  approximate?: boolean;
};
export type State = {
  version: 1;
  annotations: Mark[];
  scales: Record<string, number>;
};
export function paint(
  ctx: CanvasRenderingContext2D,
  marks: Mark[],
  scale: number | undefined,
  selected?: string,
) {
  for (const a of marks) {
    const p = a.points;
    if (!p.length) continue;
    const b = bounds(p);
    ctx.save();
    ctx.strokeStyle = a.color;
    ctx.fillStyle = a.color;
    ctx.lineWidth = a.width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(p[0].x, p[0].y);
    if (a.kind === "rect" || a.kind === "highlight") {
      ctx.rect(b.x, b.y, b.w, b.h);
      if (a.kind === "highlight") {
        ctx.globalAlpha = 0.25;
        ctx.fill();
      } else ctx.stroke();
    } else if (a.kind === "ellipse") {
      ctx.ellipse(
        b.x + b.w / 2,
        b.y + b.h / 2,
        Math.max(0.1, b.w / 2),
        Math.max(0.1, b.h / 2),
        0,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
    } else if (a.kind === "text") {
      ctx.font = `600 ${Math.max(10, a.width * 5)}px sans-serif`;
      a.text
        ?.split("\n")
        .forEach((line, i) =>
          ctx.fillText(line, p[0].x, p[0].y + i * Math.max(13, a.width * 6)),
        );
    } else {
      p.slice(1).forEach((q) => ctx.lineTo(q.x, q.y));
      if (["area", "fill"].includes(a.kind)) {
        ctx.closePath();
        ctx.save();
        ctx.globalAlpha = 0.18;
        ctx.fill();
        ctx.restore();
      }
      if (a.kind === "pen" && p.length === 1) {
        ctx.lineTo(p[0].x + 0.1, p[0].y + 0.1);
      }
      ctx.stroke();
      if (a.kind === "arrow" && p.length > 1) {
        const end = p[p.length - 1],
          prev = p[p.length - 2],
          angle = Math.atan2(end.y - prev.y, end.x - prev.x),
          len = Math.max(9, a.width * 4);
        ctx.beginPath();
        ctx.moveTo(
          end.x - len * Math.cos(angle - 0.45),
          end.y - len * Math.sin(angle - 0.45),
        );
        ctx.lineTo(end.x, end.y);
        ctx.lineTo(
          end.x - len * Math.cos(angle + 0.45),
          end.y - len * Math.sin(angle + 0.45),
        );
        ctx.stroke();
      }
      if (a.kind === "length" || a.kind === "area") {
        const label = measurement(a, scale) || "Målestokk mangler";
        const x =
          a.kind === "area" ? b.x + b.w / 2 : (p[0].x + p[p.length - 1].x) / 2;
        const y =
          a.kind === "area" ? b.y + b.h / 2 : (p[0].y + p[p.length - 1].y) / 2;
        ctx.font = "600 12px sans-serif";
        const w = ctx.measureText(label).width + 16;
        ctx.fillStyle = "#fff";
        ctx.globalAlpha = 0.95;
        ctx.fillRect(x - w / 2, y - 20, w, 23);
        ctx.globalAlpha = 1;
        ctx.fillStyle = a.color;
        ctx.textAlign = "center";
        ctx.fillText(label, x, y - 4);
      }
    }
    if (a.id === selected) {
      ctx.strokeStyle = "#0d777c";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(
        b.x - 5,
        b.y - 5,
        Math.max(10, b.w + 10),
        Math.max(10, b.h + 10),
      );
    }
    ctx.restore();
  }
}
export function overlayCanvas(
  w: number,
  h: number,
  marks: Mark[],
  scale: number | undefined,
  factor = 2,
) {
  const canvas = document.createElement("canvas");
  const ratio = Math.min(factor, Math.sqrt(24000000 / (w * h)));
  canvas.width = Math.ceil(w * ratio);
  canvas.height = Math.ceil(h * ratio);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(ratio, ratio);
  paint(ctx, marks, scale);
  return canvas;
}
