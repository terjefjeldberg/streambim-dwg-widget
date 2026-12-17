import test from "node:test";
import assert from "node:assert/strict";
import {
  distance,
  polygonArea,
  measurement,
  validateState,
  historyStep,
} from "../src/pdf-model.mjs";
import { normalizeDocuments, collectDocuments } from "../src/documents.mjs";
test("PDF list preserves document and parent folder identity and filters deleted files", () => {
  const rows = [
    {
      id: 1,
      attributes: { filename: "Plan.PDF", path: "A / B" },
      relationships: { parent: { data: { id: 9 } } },
    },
    { id: 2, attributes: { filename: "Plan.dwg" } },
    { id: 3, attributes: { filename: "Old.pdf", "is-deleted": true } },
  ];
  const pdfs = normalizeDocuments(rows, "pdf");
  assert.equal(pdfs.length, 1);
  assert.equal(pdfs[0].folderId, "9");
  assert.equal(pdfs[0].folder, "A / B");
  assert.equal(normalizeDocuments(rows).length, 1);
});
test("PDF pagination includes documents in later folders", async () => {
  let n = 0;
  const docs = await collectDocuments(
    async () => ({
      data:
        n++ === 0
          ? [{ id: 1, attributes: { filename: "x.dwg" } }]
          : n === 2
            ? [{ id: 2, attributes: { filename: "plan.pdf" } }]
            : [],
    }),
    "42",
    "pdf",
  );
  assert.equal(docs[0].id, "2");
});
test("calibration gives real world lengths and polygon areas independent of zoom", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 400, y: 0 },
    { x: 400, y: 240 },
    { x: 0, y: 240 },
  ];
  const scale = 10 / distance(points[0], points[1]);
  assert.equal(polygonArea(points) * scale ** 2, 60.000000000000014);
  assert.equal(measurement({ kind: "area", points }, scale), "60 m²");
  assert.equal(
    measurement({ kind: "length", points: points.slice(0, 2) }, scale),
    "10 m",
  );
  assert.equal(polygonArea([...points].reverse()), polygonArea(points));
});
test("invalid persisted state cannot introduce nonfinite geometry, unknown tools or bad scales", () => {
  const good = {
    version: 1,
    scales: { 1: 0.025 },
    annotations: [
      {
        id: "a",
        kind: "area",
        page: 1,
        color: "#aabbcc",
        width: 2,
        points: [
          { x: 1, y: 2 },
          { x: 5, y: 7 },
          { x: 0, y: 8 },
        ],
      },
    ],
  };
  assert.equal(validateState(good), good);
  for (const change of [
    { width: Infinity },
    { kind: "<script>" },
    { page: -1 },
    { color: "red" },
    { points: [{ x: NaN, y: 0 }] },
  ])
    assert.throws(() =>
      validateState({
        ...good,
        annotations: [{ ...good.annotations[0], ...change }],
      }),
    );
  assert.throws(() => validateState({ ...good, scales: { 1: -2 } }));
});
test("undo followed by a new edit discards the redo branch", () => {
  const a = { annotations: [] },
    b = { annotations: ["a"] },
    c = { annotations: ["b"] };
  let h = historyStep([], -1, a);
  h = historyStep(h.stack, h.index, b);
  h = historyStep(h.stack, 0, c);
  assert.equal(h.stack.length, 2);
  assert.deepEqual(JSON.parse(h.stack[1]), c);
});

test("approximate image-based measurements stay visibly approximate in saved markup labels", () => {
  const mark = {
    id: "m",
    kind: "length",
    page: 1,
    color: "#112233",
    width: 2,
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ],
    approximate: true,
  };
  assert.equal(measurement(mark, 0.1), "≈ 10 m");
  assert.equal(
    validateState({ version: 1, scales: { 1: 0.1 }, annotations: [mark] })
      .annotations[0].approximate,
    true,
  );
  assert.throws(() =>
    validateState({
      version: 1,
      scales: {},
      annotations: [{ ...mark, approximate: "yes" }],
    }),
  );
});
