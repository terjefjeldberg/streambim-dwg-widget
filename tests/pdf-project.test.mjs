import test from "node:test";
import assert from "node:assert/strict";
import { saveProjectPdf, createCapture } from "../src/pdf-project.ts";
test("project PDF upload uses a signed PUT without cookies and creates a new document in the selected folder", async () => {
  const original = global.fetch,
    calls = [];
  global.fetch = async (url, opts) => {
    assert.equal(url, "https://storage.example/file?signed=1");
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.method, "PUT");
    assert.equal(opts.body.size, 3);
    return new Response("", { status: 200 });
  };
  const source = {
    api: async (resource, method, body) => {
      calls.push({ resource, method, body });
      return resource === "upload-tickets"
        ? {
            data: {
              id: "ticket",
              attributes: {
                s3presignedurl: "https://storage.example/file?signed=1",
              },
            },
          }
        : { data: { id: "new-document" } };
    },
  };
  try {
    const id = await saveProjectPdf(
      source,
      new Blob(["pdf"], { type: "application/pdf" }),
      "new.pdf",
      "folder-4",
    );
    assert.equal(id, "new-document");
    const document = calls[1];
    assert.equal(document.method, "POST");
    assert.equal(document.body.data.relationships.parent.data.id, "folder-4");
    assert.equal(
      document.body.data.relationships["upload-ticket"].data.id,
      "ticket",
    );
  } finally {
    global.fetch = original;
  }
});
test("failed binary upload never creates a document", async () => {
  const original = global.fetch,
    calls = [];
  global.fetch = async () => new Response("", { status: 403 });
  try {
    await assert.rejects(
      () =>
        saveProjectPdf(
          {
            api: async (resource) => {
              calls.push(resource);
              return {
                data: {
                  id: "ticket",
                  attributes: { s3presignedurl: "https://storage.example/f" },
                },
              };
            },
          },
          new Blob(["x"]),
          "x.pdf",
          "0",
        ),
      /403/,
    );
    assert.deepEqual(calls, ["upload-tickets"]);
  } finally {
    global.fetch = original;
  }
});
test("Capture publication retry reuses the existing draft and attachment", async () => {
  const original = global.fetch;
  global.fetch = async () => new Response("", { status: 200 });
  const calls = [];
  let fail = true;
  const source = {
    api: async (resource, method, body) => {
      calls.push({ resource, method, body });
      if (resource === "upload-tickets")
        return {
          data: {
            id: "ticket",
            attributes: { s3presignedurl: "https://storage.example/f" },
          },
        };
      if (resource === "topics") return { data: { id: "topic-1" } };
      if (resource === "topics/topic-1" && fail) {
        fail = false;
        throw Error("Temporary failure");
      }
      return { data: { id: "a" } };
    },
  };
  const pending = {};
  const args = [
    source,
    new Blob(["png"], { type: "image/png" }),
    { id: "document-1", name: "plan.pdf" },
    2,
    "Avklaring",
    "Kontroller",
    "building-1",
    "open",
    pending,
  ];
  try {
    await assert.rejects(() => createCapture(...args), /Temporary/);
    assert.equal(pending.topicId, "topic-1");
    assert.equal(pending.attached, true);
    await createCapture(...args);
    assert.equal(calls.filter((c) => c.resource === "topics").length, 1);
    assert.equal(calls.filter((c) => c.resource === "attachments").length, 1);
    const attachment = calls.find((c) => c.resource === "attachments").body
      .data;
    assert.equal(attachment.attributes.category, "screenshot");
    assert.equal(calls.at(-1).method, "PATCH");
    assert.equal(calls.at(-1).body.data.attributes["is-draft"], false);
  } finally {
    global.fetch = original;
  }
});
