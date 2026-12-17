import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { PDFDocument, degrees } from "pdf-lib";
import {
  bounds,
  distance,
  measurement,
  validateState,
  historyStep,
} from "./pdf-model.mjs";
import {
  paint,
  overlayCanvas,
  type Point,
  type Mark,
  type State,
} from "./pdf-paint";
import { draftRead, draftWrite } from "./pdf-storage";
import {
  saveProjectPdf,
  createCapture,
  type CapturePending,
} from "./pdf-project";
import type { ProjectSource, Drawing } from "./streambim";
import "./pdf.css";
import { extractVectors, SnapIndex } from "./pdf-vectors.mjs";
type Geometry = {
  index: SnapIndex;
  segments: any[];
  vertices: any[];
  nativeCount: number;
  mode: string;
  limited: boolean;
  needsScan: boolean;
  scanning: boolean;
};
pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
const pdfAssets = new URL(
  `${import.meta.env.BASE_URL}pdf-assets/`,
  location.href,
).href;
const pdfOptions = {
  isEvalSupported: false,
  cMapUrl: pdfAssets + "cmaps/",
  cMapPacked: true,
  standardFontDataUrl: pdfAssets + "standard_fonts/",
  wasmUrl: pdfAssets + "wasm/",
};
const esc = (s: unknown) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const icons: Record<string, string> = {
  folder: '<path d="M3 7V5h6l2 2h10v13H3Z"/>',
  file: '<path d="M5 3h9l5 5v13H5Z M14 3v6h5 M8 14h8 M8 17h5"/>',
  hand: '<path d="M8 12V5a2 2 0 0 1 4 0v6-7a2 2 0 0 1 4 0v7-5a2 2 0 0 1 4 0v9c0 5-3 7-7 7-3 0-4-2-6-4l-4-5a2 2 0 0 1 3-3l2 2Z"/>',
  select: '<path d="m5 3 14 10-7 1-3 7Z"/>',
  length: '<path d="m3 17 14-14 4 4L7 21Z M7 13l3 3 M11 9l3 3 M15 5l3 3"/>',
  area: '<path d="m4 5 14-2 3 12-9 6-10-7Z M6 10l3 2m3-5 3 1m-4 7 2 2"/>',
  pen: '<path d="m3 21 2-7L17 2l5 5L10 19Z M5 14l5 5 M15 4l5 5"/>',
  highlight: '<path d="m5 17 9-13 6 4-9 13Z M3 21h15 M7 14l6 4"/>',
  rect: '<rect x="4" y="5" width="16" height="14" rx="1"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="9" ry="7"/>',
  arrow: '<path d="m4 20 16-16 M8 4h12v12"/>',
  text: '<path d="M4 4h16 M12 4v17 M8 21h8 M4 4v4 M20 4v4"/>',
  fill: '<path d="m3 13 9-9 9 9-9 9Z M3 13h18 M8 2l6 6"/>',
  capture:
    '<path d="M3 7h5l2-3h5l2 3h4v14H3Z"/><circle cx="12" cy="14" r="4"/>',
  save: '<path d="M4 3h14l3 3v15H3V3Z M7 3v6h10V3 M7 21v-8h10v8"/>',
  calibrate: '<path d="M4 5h16v14H4Z M8 5v5 M12 5v3 M16 5v5 M8 15h8"/>',
  undo: '<path d="M8 4 3 9l5 5 M3 9h10a7 7 0 0 1 0 14"/>',
  redo: '<path d="m16 4 5 5-5 5 M21 9H11a7 7 0 0 0 0 14"/>',
  trash: '<path d="M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7"/>',
  fit: '<path d="M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
  refresh: '<path d="M20 8a8 8 0 1 0 0 8M20 3v6h-6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
};
const ico = (name: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.file}</svg>`;
const tools = [
  ["hand", "Flytt", "H"],
  ["select", "Velg", "V"],
  ["length", "Lengde", "L"],
  ["area", "Areal", "A"],
  ["pen", "Frihånd", "P"],
  ["highlight", "Marker", "M"],
  ["arrow", "Pil", ""],
  ["rect", "Rektangel", ""],
  ["ellipse", "Ellipse", ""],
  ["text", "Tekst", "T"],
  ["fill", "Fargefelt", "F"],
];
const blank = (): State => ({ version: 1, annotations: [], scales: {} });
const msg = (e: unknown) =>
  e instanceof Error ? e.message : "Handlingen mislyktes. Prøv igjen.";
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
const bytesBlob = (bytes: Uint8Array, type: string) =>
  new Blob([new Uint8Array(bytes).buffer], { type });
export class PdfWorkspace {
  root: HTMLElement;
  private source: ProjectSource;
  private geometry = new Map<number, Geometry>();
  private snapped?: { x: number; y: number; kind: string; source: string };
  private scanVersion = 0;
  private scanWorker?: Worker;
  private scanTask?: pdfjs.RenderTask;
  private cancelScan?: () => void;
  private geometryLoading = new Map<number, Promise<Geometry>>();
  private connect: () => Promise<void>;
  private docs: Drawing[] = [];
  private folders: any[] = [];
  private active?: Drawing;
  private pdf?: pdfjs.PDFDocumentProxy;
  private original?: Uint8Array;
  private page = 1;
  private zoom = 1;
  private width = 1;
  private height = 1;
  private tool = "hand";
  private color = "#e64b4b";
  private lineWidth = 2;
  private state = blank();
  private stack: string[] = [];
  private index = -1;
  private selected?: string;
  private draft: Point[] = [];
  private cursor?: Point;
  private drawing = false;
  private drag?: { client: Point; scroll: Point };
  private crop?: Point[];
  private busy = false;
  private rendering = false;
  private moving?: { start: Point; points: Point[]; id: string };
  private generation = 0;
  private renderTask?: pdfjs.RenderTask;
  private renderSeq = 0;
  private saveSeq = 0;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private key = "";
  private captureBlob?: Blob;
  private capturePending: CapturePending = {};
  private openedFolders = new Set<string>(["0"]);
  private filter = "";
  private rowFolders = new Map<string, string>();
  private folderById = new Map<string, any>();
  private $ = <T extends HTMLElement = HTMLElement>(id: string) =>
    this.root.querySelector<T>(`#pdf-${id}`)!;
  constructor(source: ProjectSource, connect: () => Promise<void>) {
    this.source = source;
    this.connect = connect;
    this.root = document.createElement("section");
    this.root.className = "pdf-app";
    this.root.id = "pdf-app";
    this.root.innerHTML = `<aside class="pdf-library"><div class="pdf-library-title"><div><span class="pdf-eyebrow">PROSJEKTETS DOCUMENTS</span><h1>PDF-verktøy <span id="pdf-count">0</span></h1></div><button id="pdf-refresh" class="pdf-icon" title="Oppdater dokumenter" aria-label="Oppdater dokumenter">${ico("refresh")}</button></div><label class="pdf-search">${ico("search")}<input id="pdf-search" type="search" placeholder="Søk i filer og mapper" aria-label="Søk i PDF-filer og mapper"></label><div id="pdf-tree" class="pdf-tree"></div><div class="pdf-library-bottom"><button id="pdf-local" class="pdf-btn">${ico("plus")} Åpne lokal PDF</button><input id="pdf-file" type="file" accept="application/pdf,.pdf" hidden><small>Samme mapper. Ett klikk for å åpne.</small></div></aside>
 <div class="pdf-workspace"><header class="pdf-docbar"><button id="pdf-folders" class="pdf-icon" aria-label="Vis eller skjul dokumentmapper" title="Dokumentmapper">${ico("folder")}</button><div class="pdf-doc-title"><strong id="pdf-name">Plass til alle detaljene</strong><small id="pdf-path">Åpne en PDF fra prosjektet eller maskinen din</small></div><button id="pdf-capture" class="pdf-btn" disabled>${ico("capture")} <span>Capture</span></button><button id="pdf-save" class="pdf-btn pdf-primary" disabled>${ico("save")} <span>Lagre PDF</span></button></header>
 <div id="pdf-controls" class="pdf-controls" hidden><div class="pdf-tools" role="toolbar" aria-label="PDF-verktøy">${tools.map(([id, label, key]) => `<button class="pdf-tool" data-tool="${id}" title="${label}${key ? ` (${key})` : ""}" aria-label="${label}" aria-pressed="${id === "hand"}">${ico(id)}<span>${label}</span></button>`).join("")}</div><div class="pdf-properties"><label class="pdf-color" title="Velg farge"><input id="pdf-color" type="color" value="#e64b4b" aria-label="Markeringsfarge"><span>Farge</span></label><label>Strek <select id="pdf-width" aria-label="Strektykkelse"><option value="1">Tynn</option><option value="2" selected>Normal</option><option value="4">Tykk</option></select></label><button id="pdf-calibrate" class="pdf-btn">${ico("calibrate")} <span id="pdf-scale-label">Still målestokk</span></button><button id="pdf-finish" class="pdf-btn pdf-primary" hidden>Fullfør felt</button><div class="pdf-property-spacer"></div><button id="pdf-undo" class="pdf-icon" title="Angre (Ctrl+Z)" aria-label="Angre">${ico("undo")}</button><button id="pdf-redo" class="pdf-icon" title="Gjør om (Ctrl+Shift+Z)" aria-label="Gjør om">${ico("redo")}</button><button id="pdf-delete" class="pdf-icon" title="Slett valgt markering" aria-label="Slett valgt markering" disabled>${ico("trash")}</button><button id="pdf-list-toggle" class="pdf-icon" title="Markeringsliste" aria-label="Vis eller skjul markeringsliste">${ico("list")}</button></div></div>
 <div id="pdf-vectorbar" class="pdf-vectorbar" hidden><span id="pdf-vector-status" role="status" aria-live="polite">Analyserer tegningen…</span><div><label><input id="pdf-snap" type="checkbox" checked> Snapp til tegningen</label><label><input id="pdf-show-vectors" type="checkbox"> Vis linjer</label><small>Hold Alt for fri måling</small></div></div>
 <div class="pdf-content"><div id="pdf-stage" class="pdf-stage"><div id="pdf-paper" class="pdf-paper" hidden><canvas id="pdf-canvas"></canvas><canvas id="pdf-overlay" tabindex="0" aria-label="PDF-tegning. Velg et verktøy for å måle eller markere."></canvas></div><div id="pdf-empty" class="pdf-empty"><div class="pdf-empty-icon">${ico("file")}</div><span class="pdf-eyebrow">FRA TEGNING TIL AVKLARING</span><h2>Se. Mål. Marker.</h2><p>Hele tegningsgjennomgangen på ett sted.<br>Åpne en PDF og kom rett i gang.</p><button id="pdf-connect" class="pdf-btn pdf-primary">${ico("folder")} Hent prosjektets PDF-er</button><button id="pdf-empty-local" class="pdf-link">eller åpne en lokal fil</button><div class="pdf-empty-features"><span>${ico("length")} Presise mål</span><span>${ico("pen")} Tydelige markeringer</span><span>${ico("capture")} Del et utsnitt</span></div></div></div><aside id="pdf-marks" class="pdf-marks" hidden><div><strong>Markeringer</strong><span id="pdf-mark-count">0</span></div><div id="pdf-mark-list"></div></aside><div id="pdf-loading" class="pdf-loading" hidden><div class="spinner"></div><strong id="pdf-loading-label">Åpner PDF…</strong></div></div>
 <footer class="pdf-footer"><span id="pdf-hint" role="status">Velg en tegning fra mappene for å begynne</span><div id="pdf-pagination" hidden><button id="pdf-prev" class="pdf-icon" aria-label="Forrige side">‹</button><label>Side <input id="pdf-page" type="number" min="1" value="1" aria-label="Sidenummer"> / <span id="pdf-pages">1</span></label><button id="pdf-next" class="pdf-icon" aria-label="Neste side">›</button><i></i><button id="pdf-minus" class="pdf-icon" aria-label="Zoom ut">−</button><button id="pdf-zoom" class="pdf-zoom" title="Tilpass siden">100 %</button><button id="pdf-plus" class="pdf-icon" aria-label="Zoom inn">+</button><button id="pdf-fit" class="pdf-icon" title="Tilpass siden" aria-label="Tilpass siden">${ico("fit")}</button></div><span id="pdf-draft-status" aria-live="polite"></span></footer></div>
 <div id="pdf-toast" class="pdf-toast" role="status" hidden><span></span><button aria-label="Lukk melding">×</button></div>
 <dialog id="pdf-dialog" class="pdf-dialog"><form id="pdf-dialog-form"><div class="pdf-dialog-title"><h2 id="pdf-dialog-title"></h2><button type="button" id="pdf-dialog-close" class="pdf-icon" aria-label="Lukk">${ico("close")}</button></div><div id="pdf-dialog-body"></div><p id="pdf-dialog-error" role="alert" class="pdf-form-error" hidden></p><div id="pdf-dialog-actions" class="pdf-dialog-actions"></div></form></dialog>`;
    document.querySelector("#app")!.append(this.root);
    this.bind();
    this.tree();
    if (matchMedia("(max-width:600px)").matches)
      this.root.classList.add("pdf-hide-library");
  }
  private toast(text: string) {
    this.$("toast").hidden = false;
    this.$("toast").querySelector("span")!.textContent = text;
  }
  private hint(text: string) {
    this.$("hint").textContent = text;
  }
  private loading(on: boolean, text = "Åpner PDF…") {
    this.busy = on;
    this.$("loading").hidden = !on;
    this.$("loading-label").textContent = text;
    this.$<HTMLButtonElement>("save").disabled = on || !this.pdf;
    this.$<HTMLButtonElement>("capture").disabled = on || !this.pdf;
  }
  private bind() {
    this.$("snap").onchange = () => {
      this.snapped = undefined;
      this.draw();
    };
    this.$("show-vectors").onchange = () => this.draw();
    this.$("overlay").onpointerleave = () => {
      if (!this.drawing && !this.drag) {
        this.snapped = undefined;
        this.draw();
      }
    };
    this.$("refresh").onclick = () => void this.refresh();
    this.$("connect").onclick = async () => {
      await this.connect();
      await this.refresh();
    };
    this.$("folders").onclick = () =>
      this.root.classList.toggle("pdf-hide-library");
    this.$("local").onclick = this.$("empty-local").onclick = () =>
      this.$<HTMLInputElement>("file").click();
    this.$<HTMLInputElement>("file").onchange = () => {
      const f = this.$<HTMLInputElement>("file").files?.[0];
      if (f)
        void this.open({
          id: `local:${f.name}:${f.size}:${f.lastModified}`,
          name: f.name,
          folder: "Lokale filer",
          size: f.size,
          modified: new Date(f.lastModified).toISOString(),
          file: f,
        });
      this.$<HTMLInputElement>("file").value = "";
    };
    this.$<HTMLInputElement>("search").oninput = () => {
      this.filter =
        this.$<HTMLInputElement>("search").value.toLocaleLowerCase("nb");
      this.tree();
    };
    this.$("tree").onclick = (e) => {
      const t = (e.target as Element).closest<HTMLElement>(
        "[data-doc],[data-folder]",
      );
      if (t?.dataset.doc) {
        const d = this.docs.find((d) => d.id === t.dataset.doc);
        if (d) void this.open(d);
      } else if (t?.dataset.folder) {
        const id = t.dataset.folder;
        this.openedFolders.has(id)
          ? this.openedFolders.delete(id)
          : this.openedFolders.add(id);
        this.tree();
      }
    };
    this.root
      .querySelectorAll<HTMLButtonElement>("[data-tool]")
      .forEach((b) => (b.onclick = () => this.setTool(b.dataset.tool!)));
    this.$<HTMLInputElement>("color").oninput = () => {
      this.color = this.$<HTMLInputElement>("color").value;
      if (this.selected) {
        this.state.annotations
          .filter((a) => a.id === this.selected)
          .forEach((a) => (a.color = this.color));
        this.changed();
      }
    };
    this.$<HTMLSelectElement>("width").onchange = () => {
      this.lineWidth = Number(this.$<HTMLSelectElement>("width").value);
      if (this.selected) {
        this.state.annotations
          .filter((a) => a.id === this.selected)
          .forEach((a) => (a.width = this.lineWidth));
        this.changed();
      }
    };
    this.$("undo").onclick = () => this.history(-1);
    this.$("redo").onclick = () => this.history(1);
    this.$("delete").onclick = () => this.remove();
    this.$("list-toggle").onclick = () => {
      this.$("marks").hidden = !this.$("marks").hidden;
      this.markList();
    };
    this.$("mark-list").onclick = async (e) => {
      const b = (e.target as Element).closest<HTMLElement>("[data-mark]");
      const a = this.state.annotations.find((a) => a.id === b?.dataset.mark);
      if (a) {
        await this.goPage(a.page);
        this.selected = a.id;
        this.setTool("select");
        this.draw();
        this.markList();
      }
    };
    this.$("finish").onclick = () => this.finishPolygon();
    this.$("calibrate").onclick = () => this.setTool("calibrate");
    this.$("prev").onclick = () => void this.goPage(this.page - 1);
    this.$("next").onclick = () => void this.goPage(this.page + 1);
    this.$<HTMLInputElement>("page").onchange = () =>
      void this.goPage(Number(this.$<HTMLInputElement>("page").value));
    this.$("plus").onclick = () => void this.setZoom(this.zoom * 1.25);
    this.$("minus").onclick = () => void this.setZoom(this.zoom / 1.25);
    this.$("fit").onclick = this.$("zoom").onclick = () => void this.fit();
    this.$("save").onclick = () => this.saveDialog();
    this.$("capture").onclick = () => this.setTool("capture");
    this.$("toast").querySelector("button")!.onclick = () =>
      (this.$("toast").hidden = true);
    this.$("dialog-close").onclick = () =>
      this.$<HTMLDialogElement>("dialog").close();
    this.$<HTMLFormElement>("dialog-form").onsubmit = (e) => e.preventDefault();
    const canvas = this.$<HTMLCanvasElement>("overlay");
    canvas.onpointerdown = (e) => this.down(e);
    canvas.onpointermove = (e) => this.move(e);
    canvas.onpointerup = (e) => void this.up(e);
    canvas.onpointercancel = () => {
      this.drawing = false;
      this.drag = undefined;
      this.draft = [];
      this.draw();
    };
    canvas.ondblclick = (e) => {
      e.preventDefault();
      if (this.tool === "select" && this.selected) {
        const a = this.state.annotations.find((a) => a.id === this.selected);
        if (a?.kind === "text") {
          this.textDialog(a.points[0], a);
          return;
        }
      }
      this.finishPolygon();
    };
    canvas.oncontextmenu = (e) => {
      e.preventDefault();
      this.draft = [];
      this.draw();
    };
    this.$("stage").addEventListener(
      "wheel",
      (e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          void this.setZoom(this.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
        }
      },
      { passive: false },
    );
    window.addEventListener("keydown", (e) => {
      if (
        this.root.hidden ||
        (e.target as HTMLElement).closest("input,textarea,select,dialog")
      )
        return;
      if (e.key === "Escape") {
        this.draft = [];
        this.crop = undefined;
        this.drawing = false;
        this.setTool("hand");
      }
      if (e.key === "Enter") {
        this.finishPolygon();
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        this.remove();
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        this.history(e.shiftKey ? 1 : -1);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (this.pdf) this.saveDialog();
      } else if (!e.ctrlKey && !e.metaKey) {
        const t = tools.find(
          (t) => t[2]?.toLowerCase() === e.key.toLowerCase(),
        );
        if (t) this.setTool(t[0]);
      }
    });
  }
  async refresh() {
    if (!this.source.connected) {
      this.tree();
      return;
    }
    try {
      this.hint("Henter PDF-er og dokumentmapper…");
      const [docs, folders] = await Promise.all([
        this.source.list("pdf"),
        this.source.resources("folders"),
      ]);
      this.docs = docs;
      this.folders = folders;
      this.folderById = new Map(folders.map((f) => [String(f.id), f]));
      this.rowFolders = new Map(docs.map((d) => [d.id, d.folderId || "0"]));
      this.openedFolders.add("0");
      this.tree();
      this.hint(`${docs.length} PDF-er fra prosjekt ${this.source.projectId}`);
    } catch (e) {
      this.toast(msg(e));
      this.hint("Dokumentlisten kunne ikke oppdateres");
    }
  }
  private folderPath(id: string, seen = new Set<string>()): string {
    if (id === "0" || seen.has(id)) return "";
    seen.add(id);
    const f = this.folderById.get(id);
    if (!f) return "";
    const parent = this.folderPath(
      String(f.relationships?.parent?.data?.id || "0"),
      seen,
    );
    return [parent, String(f.attributes?.name || id)]
      .filter(Boolean)
      .join(" / ");
  }
  private tree() {
    this.$("count").textContent = String(this.docs.length);
    let html = "";
    const q = this.filter;
    const fileRow = (d: Drawing, depth: number) =>
      `<button class="pdf-file-row ${d.id === this.active?.id ? "pdf-active" : ""}" data-doc="${esc(d.id)}" style="--depth:${depth}" title="${esc(d.name)}">${ico("file")}<span><strong>${esc(d.name)}</strong><small>${q ? esc(this.folderPath(d.folderId || "0") || d.folder) : `${(d.size / 1048576).toLocaleString("nb", { maximumFractionDigits: 1 })} MB${d.revision ? ` · Rev. ${d.revision}` : ""}`}</small></span></button>`;
    if (q) {
      html = this.docs
        .filter((d) =>
          `${d.name} ${this.folderPath(d.folderId || "0")} ${d.folder}`
            .toLocaleLowerCase("nb")
            .includes(q),
        )
        .map((d) => fileRow(d, 0))
        .join("");
    } else {
      const visited = new Set<string>();
      const walk = (id: string, depth: number) => {
        if (visited.has(id)) return "";
        visited.add(id);
        let out = "";
        const children = this.folders
          .filter(
            (f) =>
              String(f.id) !== id &&
              String(f.relationships?.parent?.data?.id || "0") === id,
          )
          .sort((a, b) =>
            String(a.attributes?.name).localeCompare(
              String(b.attributes?.name),
              "nb",
              { numeric: true },
            ),
          );
        for (const f of children) {
          const fid = String(f.id),
            open = this.openedFolders.has(fid);
          out += `<button class="pdf-folder-row" data-folder="${esc(fid)}" aria-expanded="${open}" style="--depth:${depth}"><span class="pdf-chevron ${open ? "is-open" : ""}">›</span>${ico("folder")}<span>${esc(f.attributes?.name || fid)}</span></button>`;
          if (open) out += walk(fid, depth + 1);
        }
        out += this.docs
          .filter((d) => (d.folderId || "0") === id)
          .map((d) => fileRow(d, depth))
          .join("");
        return out;
      };
      html = `<button class="pdf-folder-row pdf-root-row" data-folder="0" aria-expanded="${this.openedFolders.has("0")}"><span class="pdf-chevron ${this.openedFolders.has("0") ? "is-open" : ""}">›</span>${ico("folder")}<span>Documents</span></button>`;
      if (this.openedFolders.has("0")) {
        html += walk("0", 0);
        html += this.docs
          .filter(
            (d) =>
              d.folderId &&
              d.folderId !== "0" &&
              !this.folderById.has(d.folderId),
          )
          .map((d) => fileRow(d, 0))
          .join("");
      }
    }
    this.$("tree").innerHTML = (
      q ? !!html : !!(this.docs.length || this.folders.length)
    )
      ? html
      : `<div class="pdf-tree-empty">${ico("folder")}<strong>${q ? "Ingen treff" : this.source.connected ? "Ingen PDF-er funnet" : "Dokumentene dine, rett her"}</strong><p>${q ? "Prøv et annet filnavn eller mappenavn." : this.source.connected ? "Du kan også åpne en lokal PDF." : "Koble til StreamBIM for å se prosjektets mapper og PDF-er."}</p></div>`;
  }
  private async flush() {
    clearTimeout(this.saveTimer);
    if (!this.key) return;
    const key = this.key,
      state = structuredClone(this.state),
      seq = ++this.saveSeq;
    try {
      await draftWrite(key, state);
      if (key === this.key && seq === this.saveSeq)
        this.$("draft-status").textContent = "Utkast lagret i nettleseren";
    } catch {
      if (key === this.key)
        this.$("draft-status").textContent =
          "Utkast ikke lagret – last ned PDF";
    }
  }
  private changed() {
    const h = historyStep(this.stack, this.index, this.state);
    this.stack = h.stack;
    this.index = h.index;
    this.$("draft-status").textContent = "Lagrer utkast…";
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.flush(), 350);
    this.draw();
    this.markList();
  }
  private history(delta: number) {
    const next = this.index + delta;
    if (next < 0 || next >= this.stack.length) return;
    this.index = next;
    this.state = JSON.parse(this.stack[next]);
    this.selected = undefined;
    this.draw();
    this.markList();
    void this.flush();
  }
  async open(d: Drawing) {
    if (this.busy) return;
    await this.flush();
    this.$("toast").hidden = true;
    const token = ++this.generation;
    this.loading(true);
    let candidate: pdfjs.PDFDocumentProxy | undefined;
    try {
      let bytes = new Uint8Array(await this.source.read(d));
      candidate = await pdfjs.getDocument({
        data: bytes.slice(),
        ...pdfOptions,
      }).promise;
      const attachments = await candidate.getAttachments();
      let embedded: State | undefined;
      if (
        attachments?.["streambim-marks.json"] &&
        attachments?.["streambim-source.pdf"]
      ) {
        try {
          embedded = validateState(
            JSON.parse(
              new TextDecoder().decode(
                attachments["streambim-marks.json"].content,
              ),
            ),
          );
          const original = attachments["streambim-source.pdf"].content;
          const base = await pdfjs.getDocument({
            data: original.slice(),
            ...pdfOptions,
          }).promise;
          await candidate.destroy();
          candidate = base;
          bytes = original.slice();
        } catch {
          embedded = undefined;
        }
      }
      if (token !== this.generation) {
        await candidate.destroy();
        return;
      }
      this.stopScan();
      this.geometry.clear();
      this.geometryLoading.clear();
      this.snapped = undefined;
      this.renderTask?.cancel();
      await this.pdf?.destroy();
      this.pdf = candidate;
      candidate = undefined;
      this.original = bytes;
      this.active = d;
      this.page = 1;
      this.selected = undefined;
      this.draft = [];
      this.state = embedded || blank();
      this.key = `${this.source.origin}|${this.source.projectId}|${d.id}|${d.revision || 0}|${this.pdf.fingerprints[0]}`;
      try {
        const saved = await draftRead(this.key);
        if (saved) {
          this.state = validateState(saved);
          this.toast("Dine lokale markeringer er gjenopprettet.");
        }
      } catch {
        this.toast(
          "Lokalt utkast kunne ikke leses. Eksporter PDF-en for å beholde nye markeringer.",
        );
      }
      this.stack = [JSON.stringify(this.state)];
      this.index = 0;
      this.$("name").textContent = d.name;
      this.$("path").textContent = d.file
        ? "Lokal PDF"
        : this.folderPath(d.folderId || "0") || d.folder;
      this.$("empty").hidden = true;
      this.$("paper").hidden = false;
      this.$("controls").hidden = false;
      this.$("vectorbar").hidden = false;
      this.$("pagination").hidden = false;
      this.$("pages").textContent = String(this.pdf.numPages);
      this.$<HTMLInputElement>("page").max = String(this.pdf.numPages);
      this.$("draft-status").textContent = "Lokalt utkast";
      this.tree();
      if (matchMedia("(max-width:600px)").matches)
        this.root.classList.add("pdf-hide-library");
      await this.fit();
      this.setTool("hand");
      this.markList();
    } catch (e) {
      await candidate?.destroy();
      this.toast(msg(e));
    } finally {
      if (token === this.generation) this.loading(false);
    }
  }
  private async goPage(page: number) {
    if (!this.pdf || this.busy) return;
    page = Math.max(1, Math.min(this.pdf.numPages, Math.round(page) || 1));
    this.stopScan();
    this.snapped = undefined;
    this.page = page;
    this.draft = [];
    this.selected = undefined;
    await this.render();
    this.markList();
  }
  private async fit() {
    if (!this.pdf) return;
    const page = await this.pdf.getPage(this.page),
      v = page.getViewport({ scale: 1 });
    const stage = this.$("stage");
    this.zoom = Math.max(
      0.08,
      Math.min(
        (stage.clientWidth - 64) / v.width,
        (stage.clientHeight - 64) / v.height,
        3,
      ),
    );
    await this.render();
  }
  private async setZoom(zoom: number) {
    if (!this.pdf || this.busy) return;
    const stage = this.$("stage"),
      x = (stage.scrollLeft + stage.clientWidth / 2) / this.zoom,
      y = (stage.scrollTop + stage.clientHeight / 2) / this.zoom;
    const old = this.zoom;
    this.zoom = Math.max(0.08, Math.min(zoom, 8));
    if (old === this.zoom) return;
    await this.render();
    stage.scrollLeft = x * this.zoom - stage.clientWidth / 2;
    stage.scrollTop = y * this.zoom - stage.clientHeight / 2;
  }
  private stopScan() {
    this.scanVersion++;
    this.scanTask?.cancel();
    this.cancelScan?.();
    this.scanWorker?.terminate();
    this.scanWorker = undefined;
    this.cancelScan = undefined;
    const record = this.geometry.get(this.page);
    if (record?.scanning) {
      record.scanning = false;
      record.mode = record.nativeCount ? "vector" : "pending";
    }
  }
  private async prepareGeometry(page: pdfjs.PDFPageProxy): Promise<Geometry> {
    const known = this.geometry.get(page.pageNumber);
    if (known) return known;
    const pending = this.geometryLoading.get(page.pageNumber);
    if (pending) return pending;
    const doc = this.pdf;
    const promise = (async () => {
      try {
        const [operators, config] = await Promise.all([
          page.getOperatorList(),
          doc!.getOptionalContentConfig(),
        ]);
        const native = extractVectors(
          operators,
          pdfjs.OPS,
          page.getViewport({ scale: 1 }),
          (group: any) => config.isVisible(group),
        );
        const record: Geometry = {
          index: new SnapIndex(native.segments, native.vertices),
          segments: native.segments,
          vertices: native.vertices,
          nativeCount: native.segments.length,
          mode: native.segments.length ? "vector" : "pending",
          limited: native.limited || native.skipped > 0,
          needsScan: !native.segments.length || native.imageCoverage > 0.45,
          scanning: false,
        };
        if (this.pdf === doc) this.geometry.set(page.pageNumber, record);
        return record;
      } catch {
        const record: Geometry = {
          index: new SnapIndex(),
          segments: [],
          vertices: [],
          nativeCount: 0,
          mode: "pending",
          limited: false,
          needsScan: true,
          scanning: false,
        };
        if (this.pdf === doc) this.geometry.set(page.pageNumber, record);
        return record;
      }
    })();
    this.geometryLoading.set(page.pageNumber, promise);
    return promise;
  }
  private vectorStatus() {
    const record = this.geometry.get(this.page),
      label = this.$("vector-status");
    if (!record) {
      label.textContent = "Analyserer tegningen…";
      label.dataset.mode = "pending";
      return;
    }
    const count = record.segments.length.toLocaleString("nb");
    const text = record.scanning
      ? `${record.nativeCount ? "Vektorer klare · " : ""}Gjenkjenner bildelinjer…`
      : record.mode === "raster"
        ? `${count} bildelinjer · omtrentlige mål`
        : record.mode === "mixed"
          ? `${count} linjer · bildelinjer er omtrentlige`
          : record.mode === "vector"
            ? `${count} vektorlinjer · klar for snapping`
            : record.mode === "empty"
              ? "Ingen sikre linjer funnet · mål fritt"
              : "Analyserer tegningen…";
    label.textContent = text + (record.limited ? " · begrenset analyse" : "");
    label.dataset.mode = record.mode;
    label.title =
      record.mode === "raster" || record.mode === "mixed"
        ? "Bildelinjer er beregnet fra piksler. Kontroller mål mot tegningens målsetting. Kalibrer siden før måling."
        : "Geometrien hentes automatisk fra PDF-en. Kalibrer siden før måling.";
  }
  private async scanRaster(page: pdfjs.PDFPageProxy, record: Geometry) {
    this.stopScan();
    const version = this.scanVersion,
      doc = this.pdf;
    record.scanning = true;
    record.mode = "pending";
    this.vectorStatus();
    try {
      const base = page.getViewport({ scale: 1 }),
        factor = Math.min(2, 1400 / Math.max(base.width, base.height)),
        viewport = page.getViewport({ scale: factor });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const task = page.render({
        canvas,
        canvasContext: canvas.getContext("2d")!,
        viewport,
      });
      this.scanTask = task;
      await task.promise;
      if (version !== this.scanVersion || doc !== this.pdf) return;
      const pixels = canvas
        .getContext("2d")!
        .getImageData(0, 0, canvas.width, canvas.height).data;
      const worker = new Worker(
        new URL("./pdf-raster-worker.ts", import.meta.url),
        { type: "module" },
      );
      this.scanWorker = worker;
      const result: any = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          worker.terminate();
          reject(new Error("Linjeanalysen tok for lang tid."));
        }, 18000);
        const done = () => {
          clearTimeout(timer);
          worker.terminate();
          if (this.scanWorker === worker) this.scanWorker = undefined;
        };
        this.cancelScan = () => {
          done();
          resolve(undefined);
        };
        worker.onmessage = (e) => {
          done();
          e.data.error
            ? reject(new Error(e.data.error))
            : resolve(e.data.result);
        };
        worker.onerror = () => {
          done();
          reject(new Error("Linjeanalysen feilet."));
        };
        worker.postMessage(
          {
            pixels: pixels.buffer,
            width: canvas.width,
            height: canvas.height,
            pageWidth: base.width,
            pageHeight: base.height,
          },
          [pixels.buffer],
        );
      });
      if (!result || version !== this.scanVersion || doc !== this.pdf) return;
      record.segments.push(...result.segments);
      record.vertices.push(...result.vertices);
      record.index = new SnapIndex(record.segments, record.vertices);
      record.limited ||= result.limited;
      record.mode = result.segments.length
        ? record.nativeCount
          ? "mixed"
          : "raster"
        : record.nativeCount
          ? "vector"
          : "empty";
      record.needsScan = false;
    } catch (e) {
      if (version !== this.scanVersion) return;
      record.mode = record.nativeCount ? "vector" : "empty";
      record.needsScan = false;
      record.limited = true;
    } finally {
      if (version === this.scanVersion) {
        record.scanning = false;
        this.cancelScan = undefined;
        this.vectorStatus();
        this.draw();
      }
    }
  }
  private async render() {
    if (!this.pdf) return;
    const seq = ++this.renderSeq;
    this.rendering = true;
    this.renderTask?.cancel();
    const page = await this.pdf.getPage(this.page);
    if (seq !== this.renderSeq) return;
    const base = page.getViewport({ scale: 1 });
    this.width = base.width;
    this.height = base.height;
    const geometry = await this.prepareGeometry(page);
    if (seq !== this.renderSeq) return;
    const viewport = page.getViewport({ scale: this.zoom });
    const paper = this.$("paper"),
      canvas = this.$<HTMLCanvasElement>("canvas");
    paper.style.width = `${viewport.width}px`;
    paper.style.height = `${viewport.height}px`;
    // Render offscreen, avoiding concurrent PDF.js tasks on a reused canvas.
    const temp = document.createElement("canvas"),
      factor = Math.min(
        devicePixelRatio || 1,
        2,
        Math.sqrt(20000000 / (viewport.width * viewport.height)),
      );
    temp.width = Math.ceil(viewport.width * factor);
    temp.height = Math.ceil(viewport.height * factor);
    const task = page.render({
      canvasContext: temp.getContext("2d")!,
      canvas: temp,
      viewport,
      transform: [factor, 0, 0, factor, 0, 0],
    });
    this.renderTask = task;
    try {
      await task.promise;
    } catch (e) {
      if ((e as Error).name === "RenderingCancelledException") return;
      if (seq === this.renderSeq) this.rendering = false;
      this.toast(msg(e));
      return;
    }
    if (seq !== this.renderSeq) return;
    this.rendering = false;
    canvas.width = temp.width;
    canvas.height = temp.height;
    canvas.getContext("2d")!.drawImage(temp, 0, 0);
    const overlay = this.$<HTMLCanvasElement>("overlay");
    overlay.width = canvas.width;
    overlay.height = canvas.height;
    this.$<HTMLInputElement>("page").value = String(this.page);
    this.$("zoom").textContent = `${Math.round(this.zoom * 100)} %`;
    this.$<HTMLButtonElement>("prev").disabled = this.page === 1;
    this.$<HTMLButtonElement>("next").disabled =
      this.page === this.pdf.numPages;
    this.draw();
    this.vectorStatus();
    if (geometry.needsScan && !geometry.scanning)
      void this.scanRaster(page, geometry);
  }
  private draw() {
    const canvas = this.$<HTMLCanvasElement>("overlay");
    if (!this.pdf || !canvas.width) return;
    const ctx = canvas.getContext("2d")!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(canvas.width / this.width, canvas.height / this.height);
    const geometry = this.geometry.get(this.page);
    if (this.$<HTMLInputElement>("show-vectors").checked && geometry) {
      ctx.save();
      ctx.lineWidth = 1 / this.zoom;
      ctx.globalAlpha = 0.65;
      for (const source of ["vector", "raster"]) {
        ctx.strokeStyle = source === "vector" ? "#008999" : "#c27d19";
        ctx.beginPath();
        for (const segment of geometry.segments) {
          if (segment.source !== source) continue;
          ctx.moveTo(segment.a.x, segment.a.y);
          ctx.lineTo(segment.b.x, segment.b.y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }
    const marks = this.state.annotations.filter((a) => a.page === this.page);
    paint(ctx, marks, this.state.scales[this.page], this.selected);
    if (this.draft.length) {
      const points = [...this.draft];
      if (["area", "fill"].includes(this.tool) && this.cursor)
        points.push(this.cursor);
      paint(
        ctx,
        [
          {
            id: "draft",
            kind:
              this.tool === "calibrate"
                ? "length"
                : this.tool === "capture"
                  ? "rect"
                  : this.tool,
            page: this.page,
            points,
            color: this.tool === "capture" ? "#187e82" : this.color,
            width: this.lineWidth,
          },
        ],
        this.state.scales[this.page],
      );
    }
    if (this.snapped) {
      const p = this.snapped,
        r = 6 / this.zoom;
      ctx.save();
      ctx.lineWidth = 2 / this.zoom;
      ctx.strokeStyle = p.source === "raster" ? "#b47812" : "#008b9c";
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      if (p.kind === "endpoint") {
        ctx.rect(p.x - r, p.y - r, r * 2, r * 2);
      } else if (p.kind === "midpoint") {
        ctx.moveTo(p.x, p.y - r);
        ctx.lineTo(p.x + r, p.y + r);
        ctx.lineTo(p.x - r, p.y + r);
        ctx.closePath();
      } else {
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      }
      ctx.fill();
      ctx.stroke();
      const label =
        p.source === "raster"
          ? "Bildelinje · omtrentlig"
          : (
              {
                endpoint: "Endepunkt",
                midpoint: "Midtpunkt",
                intersection: "Kryss",
                edge: "Linje",
                curve: "Kurve",
              } as Record<string, string>
            )[p.kind];
      ctx.font = `600 ${12 / this.zoom}px sans-serif`;
      const tw = ctx.measureText(label).width;
      let x = Math.min(p.x + r * 2, this.width - tw - 10 / this.zoom),
        y = p.y < 30 / this.zoom ? p.y + 25 / this.zoom : p.y - 12 / this.zoom;
      ctx.fillStyle = "#fff";
      ctx.globalAlpha = 0.95;
      ctx.fillRect(
        x - 4 / this.zoom,
        y - 14 / this.zoom,
        tw + 8 / this.zoom,
        20 / this.zoom,
      );
      ctx.fillStyle = p.source === "raster" ? "#9b650d" : "#006975";
      ctx.globalAlpha = 1;
      ctx.fillText(label, x, y);
      ctx.restore();
    }
    ctx.restore();
    this.$("finish").hidden = !(
      ["area", "fill"].includes(this.tool) && this.draft.length >= 3
    );
    this.$("scale-label").textContent = this.state.scales[this.page]
      ? `Målestokk satt · side ${this.page}`
      : "Still målestokk";
    this.$<HTMLButtonElement>("undo").disabled = this.index <= 0;
    this.$<HTMLButtonElement>("redo").disabled =
      this.index >= this.stack.length - 1;
    this.$<HTMLButtonElement>("delete").disabled = !this.selected;
  }
  private setTool(tool: string) {
    if (!this.pdf && tool !== "hand") return;
    if (["length", "area"].includes(tool) && !this.state.scales[this.page]) {
      this.toast("Sett målestokken først: klikk to punkter med kjent avstand.");
      tool = "calibrate";
    }
    this.tool = tool;
    this.snapped = undefined;
    this.draft = [];
    this.cursor = undefined;
    this.drawing = false;
    this.root
      .querySelectorAll<HTMLButtonElement>("[data-tool]")
      .forEach((b) =>
        b.setAttribute("aria-pressed", String(b.dataset.tool === tool)),
      );
    this.$("overlay").style.cursor =
      tool === "hand" ? "grab" : tool === "select" ? "default" : "crosshair";
    this.hint(
      (
        {
          hand: "Dra for å flytte · Ctrl + rull for å zoome",
          select:
            "Dra en markering for å flytte · Dobbeltklikk tekst for å redigere · Delete sletter",
          calibrate: "Klikk to punkter med kjent avstand",
          length: "Klikk startpunkt og sluttpunkt",
          area: "Klikk hjørnene · Enter eller dobbeltklikk for å fullføre · Esc avbryter",
          fill: "Klikk hjørnene i feltet · Enter eller dobbeltklikk fullfører",
          text: "Klikk der teksten skal stå",
          capture:
            "Dra en ramme rundt utsnittet du vil dele. Klikk for hele siden.",
        } as Record<string, string>
      )[tool] || "Dra for å tegne · Esc avbryter",
    );
    this.draw();
  }
  private point(e: PointerEvent): Point {
    const r = this.$("overlay").getBoundingClientRect();
    const point = {
      x: Math.max(
        0,
        Math.min(this.width, ((e.clientX - r.left) / r.width) * this.width),
      ),
      y: Math.max(
        0,
        Math.min(this.height, ((e.clientY - r.top) / r.height) * this.height),
      ),
    };
    this.snapped = undefined;
    if (
      this.$<HTMLInputElement>("snap").checked &&
      !e.altKey &&
      [
        "length",
        "area",
        "calibrate",
        "fill",
        "rect",
        "ellipse",
        "arrow",
      ].includes(this.tool)
    ) {
      this.snapped = this.geometry
        .get(this.page)
        ?.index.nearest(point, 10 / this.zoom);
      if (this.snapped) return { x: this.snapped.x, y: this.snapped.y };
    }
    return point;
  }
  private down(e: PointerEvent) {
    if (
      this.busy ||
      this.rendering ||
      !this.pdf ||
      (e.button !== 0 && e.button !== 1)
    )
      return;
    e.preventDefault();
    const c = this.$<HTMLCanvasElement>("overlay");
    c.focus();
    c.setPointerCapture(e.pointerId);
    const p = this.point(e);
    if (this.tool === "hand" || e.button === 1) {
      const s = this.$("stage");
      this.drag = {
        client: { x: e.clientX, y: e.clientY },
        scroll: { x: s.scrollLeft, y: s.scrollTop },
      };
      return;
    }
    if (this.tool === "select") {
      const hit = [...this.state.annotations].reverse().find((a) => {
        if (a.page !== this.page) return false;
        const b = bounds(a.points),
          pad = Math.max(6, 8 / this.zoom);
        return (
          p.x >= b.x - pad &&
          p.x <=
            b.x +
              Math.max(
                b.w,
                a.kind === "text" ? (a.text?.length || 1) * a.width * 3 : 0,
              ) +
              pad &&
          p.y >= b.y - pad - (a.kind === "text" ? a.width * 5 : 0) &&
          p.y <= b.y + b.h + pad
        );
      });
      this.selected = hit?.id;
      if (hit)
        this.moving = {
          start: p,
          points: structuredClone(hit.points),
          id: hit.id,
        };
      this.draw();
      this.markList();
      return;
    }
    if (this.tool === "text") {
      this.textDialog(p);
      return;
    }
    if (["length", "calibrate"].includes(this.tool)) {
      this.draft.push(p);
      if (this.draft.length === 2) {
        if (this.tool === "calibrate") this.scaleDialog();
        else this.commit();
      } else this.draw();
      return;
    }
    if (["area", "fill"].includes(this.tool)) {
      if (
        this.draft.length >= 3 &&
        distance(this.draft[0], p) < 10 / this.zoom
      ) {
        this.finishPolygon();
        return;
      }
      if (
        !this.draft.length ||
        distance(this.draft[this.draft.length - 1], p) > 1 / this.zoom
      )
        this.draft.push(p);
      this.draw();
      return;
    }
    this.drawing = true;
    this.draft = [p, p];
    this.draw();
  }
  private move(e: PointerEvent) {
    if (this.drag) {
      this.$("stage").scrollLeft =
        this.drag.scroll.x - (e.clientX - this.drag.client.x);
      this.$("stage").scrollTop =
        this.drag.scroll.y - (e.clientY - this.drag.client.y);
      return;
    }
    if (this.moving) {
      const p = this.point(e),
        m = this.moving,
        a = this.state.annotations.find((a) => a.id === m.id);
      if (a)
        a.points = m.points.map((q) => ({
          x: q.x + p.x - m.start.x,
          y: q.y + p.y - m.start.y,
        }));
      this.draw();
      return;
    }
    this.cursor = this.point(e);
    if (this.drawing) {
      if (this.tool === "pen") this.draft.push(this.cursor);
      else this.draft[1] = this.cursor;
    }
    if (this.draft.length || this.snapped || this.geometry.has(this.page))
      this.draw();
  }
  private async up(e: PointerEvent) {
    if (this.moving) {
      const m = this.moving,
        a = this.state.annotations.find((a) => a.id === m.id);
      this.moving = undefined;
      if (a && JSON.stringify(a.points) !== JSON.stringify(m.points))
        this.changed();
      return;
    }
    if (this.drag) {
      this.drag = undefined;
      return;
    }
    if (!this.drawing) return;
    this.drawing = false;
    if (this.tool === "capture") {
      const b = bounds(this.draft);
      const crop =
        b.w * this.zoom > 8 && b.h * this.zoom > 8
          ? b
          : { x: 0, y: 0, w: this.width, h: this.height };
      this.draft = [];
      this.draw();
      await this.capture(crop);
      return;
    }
    if (
      this.draft.length &&
      distance(this.draft[0], this.draft[this.draft.length - 1]) > 0.5
    )
      this.commit();
    else {
      this.draft = [];
      this.draw();
    }
  }
  private finishPolygon() {
    if (["area", "fill"].includes(this.tool) && this.draft.length >= 3)
      this.commit();
  }
  private commit(text?: string) {
    this.state.annotations.push({
      id: crypto.randomUUID(),
      kind: this.tool,
      approximate:
        ["length", "area"].includes(this.tool) &&
        this.geometry.get(this.page)?.mode !== "vector",
      page: this.page,
      points: structuredClone(this.draft),
      color: this.color,
      width: this.lineWidth,
      ...(text ? { text } : {}),
    });
    this.draft = [];
    this.changed();
  }
  private remove() {
    if (!this.selected) return;
    this.state.annotations = this.state.annotations.filter(
      (a) => a.id !== this.selected,
    );
    this.selected = undefined;
    this.changed();
  }
  private markList() {
    this.$("mark-count").textContent = String(this.state.annotations.length);
    this.$("mark-list").innerHTML =
      this.state.annotations
        .map(
          (a) =>
            `<button class="pdf-mark ${a.id === this.selected ? "pdf-active" : ""}" data-mark="${esc(a.id)}"><span style="background:${a.color}"></span><div><strong>${esc(a.kind === "text" ? a.text : tools.find((t) => t[0] === a.kind)?.[1] || a.kind)}</strong><small>Side ${a.page}${["length", "area"].includes(a.kind) ? ` · ${esc(measurement(a, this.state.scales[a.page]))}` : ""}</small></div></button>`,
        )
        .join("") ||
      '<p class="pdf-muted">Markeringene dine vises her. Klikk en markering for å finne den på tegningen.</p>';
    this.draw();
  }
  private dialog(title: string, body: string, actions: string) {
    this.$("dialog-title").textContent = title;
    this.$("dialog-body").innerHTML = body;
    this.$("dialog-actions").innerHTML = actions;
    this.$("dialog-error").hidden = true;
    this.$<HTMLDialogElement>("dialog").showModal();
  }
  private dialogError(e: unknown) {
    this.$("dialog-error").textContent = msg(e);
    this.$("dialog-error").hidden = false;
  }
  private async dialogAction(action: () => Promise<void>) {
    const buttons =
      this.$("dialog").querySelectorAll<HTMLButtonElement>("button");
    buttons.forEach((b) => (b.disabled = true));
    try {
      await action();
    } catch (e) {
      this.dialogError(e);
    } finally {
      buttons.forEach((b) => (b.disabled = false));
    }
  }
  private scaleDialog() {
    const points = structuredClone(this.draft),
      length = distance(points[0], points[1]);
    this.draft = [];
    this.draw();
    if (length < 1) {
      this.toast("Velg to forskjellige punkter.");
      return;
    }
    this.dialog(
      "Hvor langt er dette i virkeligheten?",
      `<p>Klikkede punkter setter målestokken for <strong>side ${this.page}</strong>. Bruk en kjent målsatt lengde på tegningen.</p><div class="pdf-input-row"><label>Kjent lengde<input id="pdf-known" inputmode="decimal" placeholder="For eksempel 5,4" required autofocus></label><label>Enhet<select id="pdf-unit"><option value="1">meter</option><option value="0.01">centimeter</option><option value="0.001">millimeter</option></select></label></div><p class="pdf-muted">Lengder og arealer på denne siden oppdateres til den nye målestokken.</p>`,
      `<button type="button" id="pdf-set-scale" class="pdf-btn pdf-primary">Bruk målestokken</button>`,
    );
    this.$("set-scale").onclick = () => {
      const value =
        Number(this.$<HTMLInputElement>("known").value.replace(",", ".")) *
        Number(this.$<HTMLSelectElement>("unit").value);
      if (!(value > 0 && Number.isFinite(value))) {
        this.dialogError(new Error("Skriv inn en gyldig lengde større enn 0."));
        return;
      }
      this.state.scales[this.page] = value / length;
      this.changed();
      this.$<HTMLDialogElement>("dialog").close();
      this.setTool("length");
    };
    this.$("known").focus();
  }
  private textDialog(p: Point, existing?: Mark) {
    this.dialog(
      "Legg til tekst",
      `<label>Tekst på tegningen<textarea id="pdf-text" rows="4" maxlength="3000" placeholder="Skriv en merknad…" autofocus>${existing ? esc(existing.text) : ""}</textarea></label>`,
      `<button type="button" id="pdf-add-text" class="pdf-btn pdf-primary">Legg til tekst</button>`,
    );
    this.$("add-text").onclick = () => {
      const text = this.$<HTMLTextAreaElement>("text").value.trim();
      if (!text) return;
      if (existing) {
        existing.text = text;
        this.changed();
      } else {
        this.draft = [p];
        this.commit(text);
      }
      this.$<HTMLDialogElement>("dialog").close();
    };
    this.$("text").focus();
  }
  private async exportPdf(): Promise<Blob> {
    if (!this.original || !this.pdf) throw new Error("Åpne en PDF først.");
    await this.flush();
    const doc = await PDFDocument.load(this.original);
    const pages = doc.getPages();
    for (let i = 0; i < pages.length; i++) {
      const marks = this.state.annotations.filter((a) => a.page === i + 1);
      if (!marks.length) continue;
      const page = await this.pdf.getPage(i + 1),
        v = page.getViewport({ scale: 1 }),
        overlay = overlayCanvas(
          v.width,
          v.height,
          marks,
          this.state.scales[i + 1],
          3,
        );
      const image = await doc.embedPng(overlay.toDataURL("image/png"));
      const crop = pages[i].getCropBox(),
        r = ((pages[i].getRotation().angle % 360) + 360) % 360;
      const placement =
        r === 90
          ? {
              x: crop.x + crop.width,
              y: crop.y,
              width: crop.height,
              height: crop.width,
              rotate: degrees(90),
            }
          : r === 180
            ? {
                x: crop.x + crop.width,
                y: crop.y + crop.height,
                width: crop.width,
                height: crop.height,
                rotate: degrees(180),
              }
            : r === 270
              ? {
                  x: crop.x,
                  y: crop.y + crop.height,
                  width: crop.height,
                  height: crop.width,
                  rotate: degrees(270),
                }
              : {
                  x: crop.x,
                  y: crop.y,
                  width: crop.width,
                  height: crop.height,
                };
      pages[i].drawImage(image, placement);
    }
    await doc.attach(
      new TextEncoder().encode(JSON.stringify(this.state)),
      "streambim-marks.json",
      {
        mimeType: "application/json",
        description: "Redigerbare markeringer fra StreamBIM PDF-verktøy",
      },
    );
    await doc.attach(this.original, "streambim-source.pdf", {
      mimeType: "application/pdf",
      description: "Originaltegning for videre redigering",
    });
    doc.setProducer("StreamBIM PDF-verktøy / pdf-lib");
    return bytesBlob(await doc.save(), "application/pdf");
  }
  private saveDialog() {
    if (!this.pdf || this.busy) return;
    const filename =
      this.active!.name.replace(/\.pdf$/i, "") +
      `-markert-${new Date().toISOString().replace(/[:.]/g, "-")}.pdf`;
    const opts = [
      { id: "0", path: "Documents / Prosjektrot" },
      ...this.folders.map((f) => ({
        id: String(f.id),
        path: this.folderPath(String(f.id)),
      })),
    ].sort((a, b) => a.path.localeCompare(b.path, "nb"));
    this.dialog(
      "Lagre tegningen med markeringer",
      `<label>Filnavn<input id="pdf-filename" value="${esc(filename)}" maxlength="220"></label><label>Lagre i prosjektmappe<select id="pdf-target-folder" ${this.source.connected ? "" : "disabled"}>${opts.map((f) => `<option value="${esc(f.id)}" ${f.id === (this.active?.folderId || "0") ? "selected" : ""}>${esc(f.path)}</option>`).join("")}</select></label><p class="pdf-muted">Lagres som en ny PDF. Originaltegningen beholdes. Markeringene følger med i PDF-en og kan redigeres videre når den åpnes i dette verktøyet.</p>`,
      `<button type="button" id="pdf-download" class="pdf-btn">Last ned PDF</button><button type="button" id="pdf-save-project" class="pdf-btn pdf-primary" ${this.source.connected ? "" : "disabled"}>Lagre i Documents</button>`,
    );
    const name = () => {
      const value = this.$<HTMLInputElement>("filename").value.trim();
      if (!value || /[\\/]/.test(value))
        throw new Error("Skriv inn et filnavn uten skråstrek.");
      return /\.pdf$/i.test(value) ? value : value + ".pdf";
    };
    this.$("download").onclick = () =>
      void this.dialogAction(async () => {
        const filename = name(),
          blob = await this.exportPdf();
        download(blob, filename);
        this.$<HTMLDialogElement>("dialog").close();
        this.toast("PDF-en med markeringer er klar til nedlasting.");
      });
    this.$("save-project").onclick = () =>
      void this.dialogAction(async () => {
        const filename = name();
        if (
          this.docs.some(
            (d) =>
              d.name === filename &&
              (d.folderId || "0") ===
                this.$<HTMLSelectElement>("target-folder").value,
          )
        )
          throw new Error(
            "En fil med dette navnet finnes i mappen. Velg et nytt navn.",
          );
        const blob = await this.exportPdf();
        await saveProjectPdf(
          this.source,
          blob,
          filename,
          this.$<HTMLSelectElement>("target-folder").value,
        );
        this.$<HTMLDialogElement>("dialog").close();
        this.toast("PDF-en er lagret i Documents.");
        await this.refresh();
      });
  }
  private async capture(crop: { x: number; y: number; w: number; h: number }) {
    if (!this.pdf) return;
    this.loading(true, "Lager utsnitt med markeringer…");
    try {
      const page = await this.pdf.getPage(this.page),
        factor = Math.min(3, Math.sqrt(16000000 / (crop.w * crop.h)));
      const viewport = page.getViewport({ scale: factor });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(crop.w * factor);
      canvas.height = Math.ceil(crop.h * factor);
      await page.render({
        canvas,
        canvasContext: canvas.getContext("2d")!,
        viewport,
        transform: [1, 0, 0, 1, -crop.x * factor, -crop.y * factor],
      }).promise;
      const ctx = canvas.getContext("2d")!;
      ctx.save();
      ctx.scale(factor, factor);
      ctx.translate(-crop.x, -crop.y);
      paint(
        ctx,
        this.state.annotations.filter((a) => a.page === this.page),
        this.state.scales[this.page],
      );
      ctx.restore();
      this.captureBlob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) =>
            b ? resolve(b) : reject(new Error("Kunne ikke lage utsnitt.")),
          "image/png",
        ),
      );
      this.capturePending = {};
      this.captureDialog(canvas.toDataURL());
    } catch (e) {
      this.toast(msg(e));
    } finally {
      this.loading(false);
      this.setTool("hand");
    }
  }
  private captureDialog(preview: string) {
    this.dialog(
      "Del akkurat det som betyr noe",
      `<img class="pdf-capture-preview" src="${preview}" alt="Valgt utsnitt med markeringer"><label>Tittel<input id="pdf-capture-title" value="${esc(this.active!.name.replace(/\.pdf$/i, ""))} · side ${this.page}" maxlength="200"></label><label>Beskrivelse<textarea id="pdf-capture-description" rows="2" placeholder="Hva skal avklares?"></textarea></label><div id="pdf-capture-fields" class="pdf-input-row"></div><p class="pdf-muted">Utsnittet inkluderer synlige markeringer og mål. Ny Capture opprettes i prosjektets offentlige kanal.</p>`,
      `<button type="button" id="pdf-download-capture" class="pdf-btn">Last ned bilde</button><button type="button" id="pdf-create-capture" class="pdf-btn pdf-primary" disabled>${this.source.connected ? "Henter Capture-valg…" : "Koble til for Capture"}</button>`,
    );
    this.$("download-capture").onclick = () =>
      download(
        this.captureBlob!,
        `${this.active!.name.replace(/\.pdf$/i, "")}-side-${this.page}.png`,
      );
    if (this.source.connected)
      void (async () => {
        try {
          const [buildings, statuses] = await Promise.all([
            this.source.resources("buildings"),
            this.source.resources("topic-statuses"),
          ]);
          this.$("capture-fields").innerHTML =
            `<label>Bygg / modell<select id="pdf-capture-building">${buildings.map((b) => `<option value="${esc(b.id)}">${esc(b.attributes?.name || b.id)}</option>`).join("")}</select></label><label>Status<select id="pdf-capture-status">${statuses.map((s) => `<option value="${esc(s.id)}">${esc(s.attributes?.name || s.id)}</option>`).join("")}</select></label>`;
          const button = this.$<HTMLButtonElement>("create-capture");
          button.textContent = "Opprett Capture";
          button.disabled = !buildings.length || !statuses.length;
          if (button.disabled)
            this.dialogError(
              new Error(
                "Prosjektet må ha et bygg og en Capture-status før Capture kan opprettes. Bildet kan lastes ned.",
              ),
            );
          button.onclick = () =>
            void this.dialogAction(async () => {
              const title =
                this.$<HTMLInputElement>("capture-title").value.trim();
              if (!title) throw new Error("Gi Capture en tittel.");
              try {
                const id = await createCapture(
                  this.source,
                  this.captureBlob!,
                  this.active!,
                  this.page,
                  title,
                  this.$<HTMLTextAreaElement>("capture-description").value,
                  this.$<HTMLSelectElement>("capture-building").value,
                  this.$<HTMLSelectElement>("capture-status").value,
                  this.capturePending,
                );
                this.$<HTMLDialogElement>("dialog").close();
                this.toast(`Capture er opprettet i StreamBIM (ID ${id}).`);
              } catch (e) {
                throw new Error(
                  `${msg(e)}${this.capturePending.topicId ? ` Capture-utkast ${this.capturePending.topicId} er opprettet. Prøv igjen for å fullføre samme Capture.` : ""}`,
                );
              }
            });
        } catch (e) {
          this.dialogError(e);
          this.$("create-capture").textContent = "Capture utilgjengelig";
        }
      })();
  }
}
