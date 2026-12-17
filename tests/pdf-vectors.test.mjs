import test from "node:test";
import assert from "node:assert/strict";
import {
  PDFDocument,
  rgb,
  degrees,
  rectangle,
  clip,
  endPath,
  moveTo,
  lineTo,
  stroke,
  pushGraphicsState,
  popGraphicsState,
  concatTransformationMatrix,
} from "pdf-lib";
import { extractVectors, SnapIndex } from "../src/pdf-vectors.mjs";
import { traceRaster } from "../src/pdf-raster.mjs";
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
async function readVectors(doc, pageNumber = 1) {
  const loaded = await pdfjs.getDocument({ data: await doc.save() }).promise;
  try {
    const p = await loaded.getPage(pageNumber);
    return extractVectors(
      await p.getOperatorList(),
      pdfjs.OPS,
      p.getViewport({ scale: 1 }),
    );
  } finally {
    await loaded.destroy();
  }
}
const near = (actual, expected, epsilon = 0.002) =>
  assert.ok(Math.abs(actual - expected) < epsilon, `${actual} != ${expected}`);
test("extracts real painted PDF paths with transform, rotation and crop coordinates", async () => {
  const doc = await PDFDocument.create();
  for (const r of [0, 90, 180, 270]) {
    const p = doc.addPage([600, 400]);
    p.setCropBox(50, 30, 500, 300);
    p.setRotation(degrees(r));
    p.drawRectangle({
      x: 100,
      y: 100,
      width: 200,
      height: 100,
      borderWidth: 1,
      borderColor: rgb(0, 0, 0),
    });
  }
  for (let i = 1; i <= 4; i++) {
    const result = await readVectors(doc, i);
    assert.equal(result.segments.length, 4);
    const expected = i % 2 === 1 ? { w: 200, h: 100 } : { w: 100, h: 200 };
    const xs = result.vertices.map((p) => p.x),
      ys = result.vertices.map((p) => p.y);
    near(Math.max(...xs) - Math.min(...xs), expected.w);
    near(Math.max(...ys) - Math.min(...ys), expected.h);
    const index = new SnapIndex(result.segments, result.vertices),
      v = result.vertices[0],
      hit = index.nearest({ x: v.x + 2, y: v.y - 2 }, 8);
    assert.equal(hit.kind, "endpoint");
    near(hit.x, v.x);
    near(hit.y, v.y);
  }
});
test("clips invisible line extensions and restores nested transform state", async () => {
  const doc = await PDFDocument.create(),
    p = doc.addPage([200, 200]);
  p.pushOperators(
    pushGraphicsState(),
    rectangle(10, 10, 100, 100),
    clip(),
    endPath(),
    moveTo(0, 50),
    lineTo(150, 50),
    stroke(),
    popGraphicsState(),
    pushGraphicsState(),
    concatTransformationMatrix(2, 0, 0, 2, 10, 10),
    moveTo(0, 0),
    lineTo(20, 0),
    stroke(),
    popGraphicsState(),
  );
  const r = await readVectors(doc);
  assert.equal(r.segments.length, 2);
  near(r.segments[0].a.x, 10);
  near(r.segments[0].b.x, 110);
  near(r.segments[0].a.y, 150);
  near(r.segments[1].a.x, 10);
  near(r.segments[1].b.x, 50);
});
test("snaps to endpoints, midpoints, crossings and line projections while respecting tolerance", () => {
  const segments = [
    { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, source: "vector" },
    { a: { x: 30, y: -20 }, b: { x: 30, y: 20 }, source: "vector" },
  ];
  const index = new SnapIndex(
    segments,
    segments.flatMap((s) => [s.a, s.b]),
  );
  assert.equal(index.nearest({ x: 2, y: 1 }, 5).kind, "endpoint");
  assert.equal(index.nearest({ x: 49, y: 1 }, 5).kind, "midpoint");
  assert.equal(index.nearest({ x: 31, y: 1 }, 5).kind, "intersection");
  assert.equal(index.nearest({ x: 77, y: 2 }, 5).kind, "edge");
  assert.equal(index.nearest({ x: 77, y: 8 }, 5), undefined);
});
test("exact PDF geometry wins over approximate raster points at the same location", () => {
  const index = new SnapIndex(
    [
      { a: { x: 0, y: 0 }, b: { x: 100, y: 0 }, source: "vector" },
      { a: { x: 0, y: 1 }, b: { x: 100, y: 1 }, source: "raster" },
    ],
    [{ x: 50, y: 1, source: "raster" }],
  );
  assert.equal(index.nearest({ x: 50, y: 1 }, 5).source, "vector");
});
test("curves are subdivided with correct endpoints and not advertised as line midpoints", async () => {
  const doc = await PDFDocument.create(),
    p = doc.addPage([300, 300]);
  p.drawEllipse({
    x: 150,
    y: 150,
    xScale: 80,
    yScale: 50,
    borderWidth: 1,
    borderColor: rgb(0, 0, 0),
  });
  const r = await readVectors(doc);
  assert.ok(r.segments.length > 20);
  assert.ok(r.segments.some((s) => s.curve));
  const index = new SnapIndex(r.segments, r.vertices);
  const hit = index.nearest({ x: 230, y: 150 }, 3);
  assert.ok(hit);
  near(hit.x, 230, 1);
});
function scanFixture() {
  const w = 240,
    h = 180,
    rgba = new Uint8ClampedArray(w * h * 4).fill(255);
  const black = (x, y) => {
    const n = (y * w + x) * 4;
    rgba[n] = rgba[n + 1] = rgba[n + 2] = 0;
  };
  for (let t = -1; t <= 1; t++) {
    for (let x = 30; x <= 210; x++) {
      black(x, 30 + t);
      black(x, 150 + t);
    }
    for (let y = 30; y <= 150; y++) {
      black(30 + t, y);
      black(210 + t, y);
      black(120 + t, y);
    }
  }
  return { rgba, w, h };
}
test("scan linework is traced approximately without claiming exact vector geometry", () => {
  const { rgba, w, h } = scanFixture(),
    r = traceRaster(rgba, w, h, w, h);
  assert.ok(r.segments.length >= 5);
  assert.ok(r.segments.every((s) => s.source === "raster"));
  const index = new SnapIndex(r.segments, r.vertices);
  const hit = index.nearest({ x: 120, y: 90 }, 6);
  assert.ok(hit);
  assert.equal(hit.source, "raster");
  near(hit.x, 120.5, 2);
  assert.equal(
    traceRaster(new Uint8ClampedArray(w * h * 4).fill(255), w, h, w, h).segments
      .length,
    0,
  );
});
test("dense raster images are rejected instead of making confident geometry", () => {
  const w = 60,
    h = 60,
    data = new Uint8ClampedArray(w * h * 4);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  assert.equal(traceRaster(data, w, h, w, h).rejected, true);
});

test('embedded PDF form geometry retains its own matrix and bounding-box clip',async()=>{const source=await PDFDocument.create(),sp=source.addPage([300,200]);sp.drawRectangle({x:10,y:20,width:40,height:30,borderWidth:1,borderColor:rgb(0,0,0)});const dest=await PDFDocument.create(),form=await dest.embedPage(sp),p=dest.addPage([800,600]);p.drawPage(form,{x:300,y:200,xScale:2,yScale:3,rotate:degrees(90)});const r=await readVectors(dest);assert.equal(r.segments.length,4);const xs=r.vertices.map(p=>p.x),ys=r.vertices.map(p=>p.y);near(Math.min(...xs),150);near(Math.max(...xs),240);near(Math.min(...ys),300);near(Math.max(...ys),380);});
