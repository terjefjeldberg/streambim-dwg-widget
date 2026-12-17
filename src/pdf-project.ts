import type { ProjectSource, Drawing } from "./streambim";
const ref = (type: string, id: string) => ({ data: { type, id } });
export async function upload(
  source: ProjectSource,
  blob: Blob,
  filename: string,
) {
  const ticket = await source.api("upload-tickets", "POST", {
    data: {
      id: "0",
      type: "attachments",
      attributes: { filename, "file-size": blob.size },
    },
  });
  const id = ticket?.data?.id,
    url = ticket?.data?.attributes?.s3presignedurl;
  if (!id || !url) throw new Error("StreamBIM ga ingen opplastingslenke.");
  const target = new URL(url);
  if (target.protocol !== "https:")
    throw new Error("Ugyldig opplastingsadresse.");
  let result: Response;
  try {
    result = await fetch(url, {
      method: "PUT",
      body: blob,
      headers: { "Content-Type": blob.type },
      credentials: "omit",
      signal: AbortSignal.timeout(120000),
    });
  } catch {
    throw new Error(
      "Opplastingen ble stoppet. Kontroller nettforbindelse og CORS for StreamBIMs fillager. Du kan laste ned filen i stedet.",
    );
  }
  if (!result.ok) throw new Error(`Opplasting feilet (${result.status}).`);
  return String(id);
}
export async function saveProjectPdf(
  source: ProjectSource,
  blob: Blob,
  filename: string,
  folderId: string,
) {
  const ticket = await upload(source, blob, filename);
  const result = await source.api("documents", "POST", {
    data: {
      type: "documents",
      id: "0",
      attributes: {
        filename,
        filesize: blob.size,
        description: "Annotert PDF fra tegningsverktøyet",
      },
      relationships: {
        labels: { data: [] },
        parent: ref("folders", folderId),
        "upload-ticket": ref("upload-tickets", ticket),
      },
    },
  });
  if (!result?.data?.id)
    throw new Error(
      "Filen er overført, men dokumentlagringen ble ikke bekreftet. Sjekk Documents før du prøver igjen.",
    );
  return String(result.data.id);
}
export type CapturePending = {
  topicId?: string;
  attached?: boolean;
  ticketId?: string;
};
export async function createCapture(
  source: ProjectSource,
  blob: Blob,
  drawing: Drawing,
  page: number,
  title: string,
  description: string,
  building: string,
  status: string,
  pending: CapturePending,
) {
  // Retain IDs across retries, so an attachment/publication failure does not create duplicate topics.
  pending.ticketId ??= await upload(source, blob, `Capture-side-${page}.png`);
  if (!pending.topicId) {
    const result = await source.api("topics", "POST", {
      data: {
        type: "topics",
        attributes: {
          title,
          description: `${description}\n\nKilde: ${drawing.name}, side ${page}. Dokument-ID: ${drawing.id}`,
          "is-draft": true,
          channel: "public",
        },
        relationships: {
          building: ref("buildings", building),
          status: ref("topic-statuses", status),
        },
      },
    });
    if (!result?.data?.id)
      throw new Error(
        "Capture-opprettelsen ble ikke bekreftet. Kontroller Capture i StreamBIM før nytt forsøk.",
      );
    pending.topicId = String(result.data.id);
  }
  if (!pending.attached) {
    await source.api("attachments", "POST", {
      data: {
        id: "0",
        type: "attachments",
        attributes: { category: "screenshot", url: "", metadata: {} },
        relationships: {
          "upload-ticket": ref("upload-tickets", pending.ticketId!),
          "parent-topic": ref("topics", pending.topicId!),
          "parent-topic-viewpoint": { data: null },
          "parent-topic-comment": { data: null },
        },
      },
    });
    pending.attached = true;
  }
  await source.api(`topics/${pending.topicId}`, "PATCH", {
    data: {
      type: "topics",
      id: pending.topicId,
      attributes: { "is-draft": false },
    },
  });
  return pending.topicId;
}
