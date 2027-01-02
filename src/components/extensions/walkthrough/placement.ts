export type Size = { width: number; height: number };
export type Box = Size & { top: number; left: number };

const GAP = 12;
const EDGE = 16;
/** Below this width the card is a strip along the bottom or top edge. */
export const NARROW = 640;

const overlaps = (a: Box, b: Box) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
const between = (value: number, low: number, high: number) => Math.max(low, Math.min(value, Math.max(low, high)));

/** Where the card goes: beside its element if it fits, otherwise along an edge that leaves the element visible. */
export function placeCard(anchor: Box | null, card: Size, view: Size): { top: number; left: number } {
  const narrow = view.width < NARROW;
  if (anchor && !narrow) {
    const left = between(anchor.left, EDGE, view.width - card.width - EDGE);
    const top = between(anchor.top, EDGE, view.height - card.height - EDGE);
    const spots = [
      { top: anchor.top + anchor.height + GAP, left },
      { top: anchor.top - card.height - GAP, left },
      { top, left: anchor.left + anchor.width + GAP },
      { top, left: anchor.left - card.width - GAP },
    ];
    const fits = spots.find((spot) => spot.top >= EDGE && spot.left >= EDGE
      && spot.top + card.height <= view.height - EDGE && spot.left + card.width <= view.width - EDGE);
    if (fits) return fits;
  }
  const left = narrow ? Math.max(0, (view.width - card.width) / 2) : view.width - card.width - EDGE;
  const bottom = { top: Math.max(EDGE, view.height - card.height - EDGE), left };
  const top = { top: EDGE, left };
  return anchor && overlaps({ ...bottom, ...card }, anchor) && !overlaps({ ...top, ...card }, anchor) ? top : bottom;
}

/** The part of the element that its scrolling area shows, or null when it is scrolled out of sight. */
export function visiblePart(anchor: Box, area: Box): Box | null {
  const top = Math.max(anchor.top, area.top), left = Math.max(anchor.left, area.left);
  const height = Math.min(anchor.top + anchor.height, area.top + area.height) - top;
  const width = Math.min(anchor.left + anchor.width, area.left + area.width) - left;
  return height > 0 && width > 0 ? { top, left, width, height } : null;
}
