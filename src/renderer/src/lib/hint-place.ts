interface Box { left: number; top: number; right: number; bottom: number }
interface Size { width: number; height: number }

const GAP = 8, EDGE = 8;
/** What is larger than this is no button, so the hint stands at the mouse. */
const WIDE = 280, HIGH = 72;

/** Below the middle of a small thing, or below the mouse on a large one. Above it if there is no room, and never outside of the window. */
export function hintPlace(of: Box, size: Size, view: Size, mouse?: { x: number; y: number }) {
  const wide = mouse && of.right - of.left > WIDE, high = mouse && of.bottom - of.top > HIGH;
  const middle = wide ? mouse.x : (of.left + of.right) / 2;
  const below = high ? mouse.y + 20 : of.bottom + GAP, above = (high ? mouse.y : of.top) - GAP - size.height;
  const fits = below + size.height <= view.height - EDGE;
  return {
    left: Math.max(EDGE, Math.min(middle - size.width / 2, view.width - EDGE - size.width)),
    top: Math.max(EDGE, fits || above < EDGE ? Math.min(below, view.height - EDGE - size.height) : above),
  };
}
