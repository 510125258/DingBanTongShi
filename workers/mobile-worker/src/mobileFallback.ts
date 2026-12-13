export type MobileFallbackCandidate =
  { kind: 'ocr'; text: string } | { kind: 'image'; template: string; threshold: number };

/** Extracts OCR/image fallbacks from the strategies that the UI hierarchy did not match. */
export function mobileFallbackCandidates(target: string): MobileFallbackCandidate[] {
  const candidates: MobileFallbackCandidate[] = [];
  for (const part of target
    .split(' || ')
    .map((item) => item.trim())
    .filter(Boolean)) {
    if (part.startsWith('ocr=')) {
      const text = part.slice('ocr='.length).trim();
      if (text) candidates.push({ kind: 'ocr', text });
      continue;
    }
    if (part.startsWith('text=')) {
      const text = part.slice('text='.length).trim();
      if (text) candidates.push({ kind: 'ocr', text });
      continue;
    }
    const image = /^image(?:@([0-9]*.?[0-9]+))?=(.*)$/s.exec(part);
    if (image) {
      const threshold = Number(image[1]);
      candidates.push({
        kind: 'image',
        template: image[2] ?? '',
        threshold: Number.isFinite(threshold) && threshold > 0 ? threshold : 0.85,
      });
      continue;
    }
    if (!part.includes('=')) {
      candidates.push({ kind: 'ocr', text: part });
    }
  }
  return candidates;
}
