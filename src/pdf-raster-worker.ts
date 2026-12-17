import { traceRaster } from "./pdf-raster.mjs";
self.onmessage = (event: MessageEvent) => {
  try {
    const { pixels, width, height, pageWidth, pageHeight } = event.data;
    const result = traceRaster(
      new Uint8ClampedArray(pixels),
      width,
      height,
      pageWidth,
      pageHeight,
    );
    self.postMessage({ result });
  } catch {
    self.postMessage({ error: "Kunne ikke gjenkjenne sikre linjer i bildet." });
  }
};
