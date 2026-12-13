import sharp from 'sharp';

export interface RedactionRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrTextBox {
  text: string;
  box: Array<[number, number]> | null;
}

export interface ImageRedactionResult {
  data: Buffer;
  redacted: boolean;
  regions: number;
}

const SENSITIVE_TEXT = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,
  /(?<!\d)1[3-9]\d{9}(?!\d)/,
  /(?<!\d)\d{17}[\dXx](?!\d)/,
  /Bearer\s+[A-Za-z0-9._~+/=-]{8,}/i,
  /(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S{8,}/i,
];

function sensitiveText(text: string): boolean {
  return SENSITIVE_TEXT.some((pattern) => pattern.test(text));
}

function boxToRegion(box: Array<[number, number]>): RedactionRegion | null {
  if (box.length === 0) return null;
  const xs = box.map((point) => Number(point[0])).filter(Number.isFinite);
  const ys = box.map((point) => Number(point[1])).filter(Number.isFinite);
  if (xs.length === 0 || ys.length === 0) return null;
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  if (maxX <= minX || maxY <= minY) return null;
  return {
    x: Math.floor(minX),
    y: Math.floor(minY),
    width: Math.ceil(maxX - minX),
    height: Math.ceil(maxY - minY),
  };
}

/** Convert OCR lines containing secrets into padded image regions. */
export function sensitiveRegionsFromOcr(lines: OcrTextBox[]): RedactionRegion[] {
  const regions: RedactionRegion[] = [];
  for (const line of lines) {
    if (!line.box || !sensitiveText(line.text)) continue;
    const region = boxToRegion(line.box);
    if (!region) continue;
    regions.push({
      x: Math.max(0, region.x - 4),
      y: Math.max(0, region.y - 4),
      width: region.width + 8,
      height: region.height + 8,
    });
  }
  return regions;
}

export async function redactImageRegions(
  data: Buffer,
  contentType: string,
  regions: RedactionRegion[],
): Promise<ImageRedactionResult> {
  if (regions.length === 0) return { data, redacted: false, regions: 0 };
  const image = sharp(data);
  const metadata = await image.metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  if (width <= 0 || height <= 0) return { data, redacted: false, regions: 0 };

  const overlays = regions
    .map((region) => {
      const left = Math.max(0, Math.min(width - 1, Math.floor(region.x)));
      const top = Math.max(0, Math.min(height - 1, Math.floor(region.y)));
      const regionWidth = Math.max(1, Math.min(width - left, Math.ceil(region.width)));
      const regionHeight = Math.max(1, Math.min(height - top, Math.ceil(region.height)));
      return {
        input: {
          create: {
            width: regionWidth,
            height: regionHeight,
            channels: 4 as const,
            background: { r: 0, g: 0, b: 0, alpha: 1 },
          },
        },
        left,
        top,
      };
    })
    .filter(Boolean);
  if (overlays.length === 0) return { data, redacted: false, regions: 0 };

  const composited = sharp(data).composite(overlays);
  let output: Buffer;
  if (contentType.includes('jpeg') || contentType.includes('jpg')) {
    output = await composited.jpeg({ quality: 90 }).toBuffer();
  } else if (contentType.includes('webp')) {
    output = await composited.webp({ quality: 90 }).toBuffer();
  } else {
    output = await composited.png().toBuffer();
  }
  return { data: output, redacted: true, regions: overlays.length };
}

/** OCR + redaction helper used by the upload route. */
export async function autoRedactImage(
  data: Buffer,
  contentType: string,
  recognize: (data: Buffer, contentType: string) => Promise<OcrTextBox[]>,
): Promise<ImageRedactionResult> {
  const lines = await recognize(data, contentType);
  const regions = sensitiveRegionsFromOcr(lines);
  return redactImageRegions(data, contentType, regions);
}
