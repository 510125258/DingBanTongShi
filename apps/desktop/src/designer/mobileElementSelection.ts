export interface MobileNode {
  key: string;
  text: string;
  resourceId: string;
  contentDesc: string;
  className: string;
  bounds: string;
  clickable?: boolean;
}

export interface MobileBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export function parseMobileBounds(bounds: string): MobileBounds | null {
  const match = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(bounds ?? '');
  if (!match) return null;
  return {
    left: Number(match[1]),
    top: Number(match[2]),
    right: Number(match[3]),
    bottom: Number(match[4]),
  };
}

/** Return the smallest UI node whose bounds contain the point. */
export function findMobileNodeAtPoint(
  nodes: MobileNode[],
  x: number,
  y: number,
): MobileNode | undefined {
  let best: MobileNode | undefined;
  let bestArea = Number.POSITIVE_INFINITY;
  for (const node of nodes) {
    const rect = parseMobileBounds(node.bounds);
    if (!rect) continue;
    if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
    const area = (rect.right - rect.left) * (rect.bottom - rect.top);
    if (area <= 0 || area >= bestArea) continue;
    best = node;
    bestArea = area;
  }
  return best;
}

export function mobileNodeStrategies(node: MobileNode): string {
  return [
    node.text ? `text=${node.text}` : '',
    node.resourceId ? `id=${node.resourceId}` : '',
    node.contentDesc ? `desc=${node.contentDesc}` : '',
    node.className ? `class=${node.className}` : '',
  ]
    .filter(Boolean)
    .join(' || ');
}
