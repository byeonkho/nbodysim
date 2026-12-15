// Coordinates are CSS pixels, measured from the top left of the canvas.
interface ScreenRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface SceneBounds extends ScreenRect {
  buildButton?: ScreenRect;
}

// Pin the bottom edge so additional rows grow upward on hover.
const offset = 34;
export const labelTransform = `translate(-50%, calc(-100% - ${offset}px))`;

// Only the viewport and UI can obscure a label. Neighbors never affect it.
export function labelFits(
  x: number,
  y: number,
  width: number,
  height: number,
  bounds: SceneBounds,
  focus: ScreenRect | null,
  obstacle?: ScreenRect,
) {
  if (!width || !height || y > bounds.bottom) return false;
  const left = x - width / 2;
  const right = x + width / 2;
  const bottom = y - offset;
  const top = bottom - height;
  if (
    left < bounds.left + 4 ||
    right > bounds.right - 4 ||
    top < bounds.top + 4
  )
    return false;
  if (
    focus &&
    left < focus.right &&
    right > focus.left &&
    top < focus.bottom &&
    bottom > focus.top
  )
    return false;
  return (
    !obstacle ||
    left >= obstacle.right ||
    right <= obstacle.left ||
    top >= obstacle.bottom ||
    bottom <= obstacle.top
  );
}
