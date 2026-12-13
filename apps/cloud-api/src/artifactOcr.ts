import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { OcrWorkerClient, type OcrLine } from '@dingbantongshi/python-worker-client';

let clientPromise: Promise<OcrWorkerClient> | undefined;

function extensionFor(contentType: string): string {
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return '.jpg';
  if (contentType.includes('webp')) return '.webp';
  return '.png';
}

async function client(): Promise<OcrWorkerClient> {
  clientPromise ??= OcrWorkerClient.launch();
  return clientPromise;
}

/**
 * OCR is opt-in because the cloud API may run without the OCR sidecar. When it
 * is enabled and the worker is unavailable, the caller leaves evidence for
 * manual redaction rather than dropping the artifact.
 */
export async function recognizeArtifactImage(
  data: Buffer,
  contentType: string,
): Promise<OcrLine[]> {
  if (process.env.DINGBANTONGSHI_ARTIFACT_OCR !== '1') return [];
  const directory = await mkdtemp(join(tmpdir(), 'dingbantongshi-ocr-redaction-'));
  const path = join(directory, `evidence${extensionFor(contentType)}`);
  try {
    await writeFile(path, data);
    return await (await client()).recognize(path);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
