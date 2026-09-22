import { CONSTANTS } from "./constants";

export type StackGeometry = {
  widths: number[];
  offsets: number[];
  foldOffsets: number[];
  totalWidth: number;
};

export function getStackGeometry(ids: string[], collapsed: Set<string>, pageWidth: number): StackGeometry {
  let offset = 0;
  const widths: number[] = [];
  const offsets: number[] = [];
  const foldOffsets: number[] = [];
  ids.forEach((id, index) => {
    const width = collapsed.has(id) ? CONSTANTS.SPINE_WIDTH : pageWidth;
    widths.push(width);
    offsets.push(offset);
    foldOffsets.push(offset - index * CONSTANTS.SPINE_WIDTH);
    offset += width;
  });
  return { widths, offsets, foldOffsets, totalWidth: offset };
}

// A sticky spine is visible even when its page is completely covered. Count the
// exposed page body, clipped by the next card, rather than the whole card rect.
export function getVisiblePageIndexes(geometry: StackGeometry, scrollLeft: number, viewportWidth: number): number[] {
  const { widths, offsets } = geometry;
  const left = (index: number) => Math.max(offsets[index] - scrollLeft, index * CONSTANTS.SPINE_WIDTH);
  const visible: number[] = [];
  widths.forEach((width, index) => {
    if (width <= CONSTANTS.SPINE_WIDTH) return;
    const start = Math.max(0, left(index) + CONSTANTS.SPINE_WIDTH);
    const end = Math.min(viewportWidth, left(index) + width,
      index + 1 < widths.length ? left(index + 1) : Infinity);
    if (end > start + 1) visible.push(index);
  });
  return visible;
}

export function getBufferedPageIndexes(geometry: StackGeometry, scrollLeft: number, viewportWidth: number): number[] {
  const visible = getVisiblePageIndexes(geometry, scrollLeft, viewportWidth);
  const result = new Set(visible);
  for (const index of visible) {
    for (const direction of [-1, 1]) {
      let neighbor = index + direction;
      while (neighbor >= 0 && neighbor < geometry.widths.length) {
        if (geometry.widths[neighbor] > CONSTANTS.SPINE_WIDTH) {
          result.add(neighbor);
          break;
        }
        neighbor += direction;
      }
    }
  }
  return Array.from(result).sort((a, b) => a - b);
}
