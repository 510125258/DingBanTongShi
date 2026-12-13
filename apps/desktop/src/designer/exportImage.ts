import {
  isLoopStep,
  isTryStep,
  loopFrame,
  stepAction,
  stepDescription,
  stepNodeHeight,
  tryRegionFrames,
  type DesignerStep,
  type DraftEdge,
  type WorkflowDraft,
} from './model';
import { t, tData } from '../i18n';

const NODE_WIDTH = 300;
const HEADER_HEIGHT = 76;
const MARGIN = 56;

export interface FlowImage {
  svg: string;
  width: number;
  height: number;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

const ANNOTATION_COLORS: Record<string, { fill: string; stroke: string }> = {
  yellow: { fill: '#fef9c3', stroke: '#fde047' },
  green: { fill: '#dcfce7', stroke: '#86efac' },
  blue: { fill: '#dbeafe', stroke: '#93c5fd' },
  pink: { fill: '#fce7f3', stroke: '#f9a8d4' },
  gray: { fill: '#f1f5f9', stroke: '#cbd5e1' },
};

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncate(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function wrapText(value: string, maxChars: number, maxLines: number): string[] {
  const lines: string[] = [];
  let rest = value.replace(/\s+/g, ' ').trim();
  while (rest && lines.length < maxLines) {
    if (rest.length <= maxChars) {
      lines.push(rest);
      break;
    }
    let cut = maxChars;
    const space = rest.lastIndexOf(' ', maxChars);
    if (space > maxChars * 0.6) {
      cut = space;
    }
    lines.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  return lines;
}

function stepPosition(draft: WorkflowDraft, step: DesignerStep, index: number): Point {
  return draft.positions?.[step.id] ?? { x: 0, y: index * 180 };
}

function stepBox(draft: WorkflowDraft, step: DesignerStep, index: number): Box {
  const position = stepPosition(draft, step, index);
  return {
    x: position.x,
    y: position.y,
    width: NODE_WIDTH,
    height: stepNodeHeight(step),
  };
}

function annotationBox(text: string, position: Point): Box {
  const lines = Math.max(1, Math.ceil(text.length / 28));
  return {
    x: position.x,
    y: position.y,
    width: 220,
    height: 46 + Math.min(6, lines) * 18,
  };
}

function buildBounds(draft: WorkflowDraft): Box {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const add = (x: number, y: number, width: number, height: number): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + width);
    maxY = Math.max(maxY, y + height);
  };

  draft.steps.forEach((step, index) => {
    const box = stepBox(draft, step, index);
    add(box.x, box.y, box.width, box.height);
  });
  (draft.groups ?? []).forEach((group) =>
    add(group.position.x, group.position.y, group.width, group.height),
  );
  draft.steps.filter(isLoopStep).forEach((step) => {
    const frame = loopFrame(draft, step.id);
    add(frame.x, frame.y, frame.width, frame.height);
  });
  draft.steps.filter(isTryStep).forEach((step) => {
    for (const frame of tryRegionFrames(draft, step.id)) {
      add(frame.x, frame.y, frame.width, frame.height);
    }
  });
  (draft.annotations ?? []).forEach((annotation) => {
    const box = annotationBox(annotation.text, annotation.position);
    add(box.x, box.y, box.width, box.height);
  });

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = NODE_WIDTH;
    maxY = 160;
  }

  return {
    x: minX - MARGIN,
    y: minY - MARGIN,
    width: maxX - minX + MARGIN * 2,
    height: maxY - minY + MARGIN * 2,
  };
}

function edgeLabel(edge: DraftEdge): string {
  if (!edge.condition) {
    return '';
  }
  if (edge.condition.includes('__switchCase')) {
    const match = /__switchCase\s*\}\}?\s*==\s*(-?\d+)/.exec(edge.condition);
    return match
      ? t('ui.designer.exportImageTs.case', { value: match[1] })
      : t('ui.designer.exportImageTs.others');
  }
  if (edge.condition.includes('true')) {
    return t('ui.designer.exportImageTs.yes');
  }
  if (edge.condition.includes('false')) {
    return t('ui.designer.exportImageTs.no');
  }
  return truncate(edge.condition, 20);
}

function edgePath(source: Box, target: Box): string {
  const vertical = target.y >= source.y + source.height;
  if (vertical) {
    const startX = source.x + source.width / 2;
    const startY = source.y + source.height;
    const endX = target.x + target.width / 2;
    const endY = target.y;
    const offset = Math.max(36, (endY - startY) / 2);
    return `M ${startX} ${startY} C ${startX} ${startY + offset}, ${endX} ${endY - offset}, ${endX} ${endY}`;
  }
  const right = target.x >= source.x;
  const startX = right ? source.x + source.width : source.x;
  const startY = source.y + source.height / 2;
  const endX = right ? target.x : target.x + target.width;
  const endY = target.y + target.height / 2;
  const offset = Math.max(50, Math.abs(endX - startX) / 2);
  const direction = right ? 1 : -1;
  return `M ${startX} ${startY} C ${startX + offset * direction} ${startY}, ${endX - offset * direction} ${endY}, ${endX} ${endY}`;
}

function edgeMidpoint(source: Box, target: Box): Point {
  if (target.y >= source.y + source.height) {
    return {
      x: (source.x + source.width / 2 + target.x + target.width / 2) / 2,
      y: (source.y + source.height + target.y) / 2,
    };
  }
  return {
    x: (source.x + target.x + target.width) / 2,
    y: (source.y + source.height / 2 + target.y + target.height / 2) / 2,
  };
}

function renderStep(draft: WorkflowDraft, step: DesignerStep, index: number): string {
  const box = stepBox(draft, step, index);
  const action = stepAction(step);
  const description = stepDescription(step);
  const title = truncate(step.title || tData(action.titleKey), 20);
  const actionTitle = truncate(tData(action.titleKey), 24);
  const lines = step.collapsed ? [] : wrapText(truncate(description, 60), 26, 2);
  const accent = action.risk === 'high' ? '#f59e0b' : '#2563eb';

  return `<g transform="translate(${box.x}, ${box.y})">
  <rect width="${box.width}" height="${box.height}" rx="13" fill="#ffffff" stroke="#dbe3ef"/>
  <rect width="5" height="${box.height}" rx="2.5" fill="${accent}"/>
  <circle cx="26" cy="25" r="12" fill="#eff6ff"/>
  <text x="26" y="29" text-anchor="middle" font-size="11" font-weight="700" fill="#2563eb">${index + 1}</text>
  <text x="48" y="30" font-size="16">${escapeXml(action.icon)}</text>
  <text x="72" y="24" font-size="13" font-weight="700" fill="#0f172a">${escapeXml(title)}</text>
  <text x="72" y="42" font-size="10" fill="#64748b">${escapeXml(actionTitle)}</text>
  ${action.risk === 'high' ? t('ui.designer.exportImageTs.textXY24TextAnchorEndFont', { value: box.width - 14 }) : ''}
  ${lines
    .map(
      (line, lineIndex) =>
        `<text x="20" y="${78 + lineIndex * 18}" font-size="11" fill="#475569">${escapeXml(line)}</text>`,
    )
    .join('\n  ')}
</g>`;
}

function renderContainers(draft: WorkflowDraft): string {
  const groups = (draft.groups ?? [])
    .map(
      (group) => `<g>
  <rect x="${group.position.x}" y="${group.position.y}" width="${group.width}" height="${group.height}" rx="18" fill="#dbeafe" fill-opacity="0.28" stroke="#bfdbfe" stroke-width="2" stroke-dasharray="8 6"/>
  <text x="${group.position.x + 14}" y="${group.position.y + 24}" font-size="12" font-weight="700" fill="#1e40af">${escapeXml(truncate(group.title, 30))}</text>
</g>`,
    )
    .join('\n');

  const loops = draft.steps
    .filter(isLoopStep)
    .map((step) => {
      const frame = loopFrame(draft, step.id);
      return `<g>
  <rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="16" fill="#eff6ff" fill-opacity="0.7" stroke="#bfdbfe" stroke-width="2"/>
  <text x="${frame.x + 16}" y="${frame.y + 24}" font-size="12" font-weight="700" fill="#1d4ed8">🔁 ${escapeXml(truncate(step.title || t('ui.designer.exportImageTs.loop'), 24))}</text>
</g>`;
    })
    .join('\n');

  const tries = draft.steps
    .filter(isTryStep)
    .flatMap((step) =>
      tryRegionFrames(draft, step.id).map((frame) => {
        const color =
          frame.region === 'try'
            ? {
                fill: '#f0fdf4',
                stroke: '#bbf7d0',
                text: '#15803d',
                label: t('ui.designer.exportImageTs.tryToExecute'),
              }
            : frame.region === 'catch'
              ? {
                  fill: '#fff7ed',
                  stroke: '#fed7aa',
                  text: '#c2410c',
                  label: t('ui.designer.exportImageTs.executeOnError'),
                }
              : {
                  fill: '#f8fafc',
                  stroke: '#cbd5e1',
                  text: '#475569',
                  label: t('ui.designer.exportImageTs.mustBeExecutedInTheEnd'),
                };
        return `<g>
  <rect x="${frame.x}" y="${frame.y}" width="${frame.width}" height="${frame.height}" rx="16" fill="${color.fill}" fill-opacity="0.8" stroke="${color.stroke}" stroke-width="2"/>
  <text x="${frame.x + 16}" y="${frame.y + 24}" font-size="12" font-weight="700" fill="${color.text}">${color.label}</text>
</g>`;
      }),
    )
    .join('\n');

  return `${groups}\n${loops}\n${tries}`;
}

function renderAnnotation(text: string, position: Point, color?: string): string {
  const box = annotationBox(text, position);
  const palette = ANNOTATION_COLORS[color ?? 'yellow'] ?? { fill: '#fef9c3', stroke: '#fde047' };
  const lines = wrapText(text, 24, 6);
  return t('ui.designer.exportImageTs.gTransformTranslateRectWidthHeightRx10', {
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
    fill: palette.fill,
    stroke: palette.stroke,
    value: lines
      .map(
        (line, index) =>
          `<text x="12" y="${42 + index * 18}" font-size="11" fill="#44403c">${escapeXml(line)}</text>`,
      )
      .join('\n  '),
  });
}

function renderEdges(draft: WorkflowDraft): string {
  const source: DraftEdge[] =
    draft.edges ??
    draft.steps.slice(1).map((step, index) => ({
      id: `legacy-edge-${index}`,
      from: draft.steps[index]!.id,
      to: step.id,
    }));
  const boxes = new Map(draft.steps.map((step, index) => [step.id, stepBox(draft, step, index)]));

  return source
    .map((edge) => {
      const from = boxes.get(edge.from);
      const to = boxes.get(edge.to);
      if (!from || !to) {
        return '';
      }
      const label = edgeLabel(edge);
      const middle = edgeMidpoint(from, to);
      const labelWidth = label.length * 7 + 12;
      return `<g>
  <path d="${edgePath(from, to)}" fill="none" stroke="#94a3b8" stroke-width="1.8" marker-end="url(#arrow)"/>
  ${
    label
      ? `<rect x="${middle.x - labelWidth / 2}" y="${middle.y - 11}" width="${labelWidth}" height="20" rx="6" fill="#ffffff" fill-opacity="0.92" stroke="#e2e8f0"/>
  <text x="${middle.x}" y="${middle.y + 3}" text-anchor="middle" font-size="10" fill="#475569">${escapeXml(label)}</text>`
      : ''
  }
</g>`;
    })
    .join('\n');
}

export function flowSvg(draft: WorkflowDraft): FlowImage {
  const bounds = buildBounds(draft);
  const width = Math.ceil(Math.max(480, bounds.width));
  const height = Math.ceil(Math.max(320, bounds.height + HEADER_HEIGHT));
  const content = [
    renderContainers(draft),
    renderEdges(draft),
    (draft.annotations ?? [])
      .map((annotation) => renderAnnotation(annotation.text, annotation.position, annotation.color))
      .join('\n'),
    draft.steps.map((step, index) => renderStep(draft, step, index)).join('\n'),
  ]
    .filter(Boolean)
    .join('\n');

  const svg = t('ui.designer.exportImageTs.svgXmlnsHttpWwwW3Org2000Svg', {
    width: width,
    height: height,
    width2: width,
    height2: height,
    width3: width,
    height3: height,
    width4: width,
    height4: height,
    value: escapeXml(truncate(draft.name, 48)),
    length: draft.steps.length,
    value2: new Date().toLocaleString('zh-CN'),
    value3: -bounds.x,
    value4: -bounds.y + HEADER_HEIGHT,
    content: content,
  });
  return { svg, width, height };
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new Error(t('ui.designer.exportImageTs.unableToRenderCanvasIntoImage')));
    image.src = src;
  });
}

export async function flowPng(
  draft: WorkflowDraft,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const image = flowSvg(draft);
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(image.svg)}`;
  const source = await loadImage(url);
  const scale = Math.min(2, 8192 / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error(t('ui.designer.exportImageTs.theBrowserDoesNotSupportCanvasExport'));
  }
  context.fillStyle = '#f8fafc';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { dataUrl: canvas.toDataURL('image/png'), width: image.width, height: image.height };
}

export function downloadDataUrl(dataUrl: string, fileName: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
}
