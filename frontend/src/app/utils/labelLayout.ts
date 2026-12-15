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

export interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
  left: number;
  top: number;
  hovered: boolean;
  placement: number;
}

export const labelTransforms = [
  "translate(-50%, calc(-100% - 24px))",
  "translate(-50%, 24px)",
  "translate(24px, -50%)",
  "translate(calc(-100% - 24px), -50%)",
];

// Each label gets four nearby slots. Reserve the controls, reticle and other body
// centers, then give priority to the hovered body and the Earth/Moon pair.
// The caller reuses the same boxes on every frame. No DOM reads or sorting.
export function placeLabels(
  boxes: LabelBox[],
  bounds: SceneBounds,
  focus: SceneBounds | null,
  obstacle?: ScreenRect,
) {
  for (let i = 0; i < boxes.length; i++) boxes[i].placement = -1;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const { x, y, width, height } = b;
      if (
        b.hovered !== (pass === 0) ||
        !width ||
        !height ||
        x < bounds.left ||
        x > bounds.right ||
        y < bounds.top ||
        y > bounds.bottom
      )
        continue;
      for (let slot = 0; slot < labelTransforms.length; slot++) {
        const left =
          slot === 2 ? x + 24 : slot === 3 ? x - width - 24 : x - width / 2;
        const top =
          slot === 0 ? y - height - 24 : slot === 1 ? y + 24 : y - height / 2;
        const right = left + width;
        const bottom = top + height;
        if (
          left < bounds.left + 4 ||
          top < bounds.top + 4 ||
          right > bounds.right - 4 ||
          bottom > bounds.bottom - 4
        )
          continue;
        if (
          focus &&
          left < focus.right &&
          right > focus.left &&
          top < focus.bottom &&
          bottom > focus.top
        )
          continue;

        if (
          obstacle &&
          left < obstacle.right &&
          right > obstacle.left &&
          top < obstacle.bottom &&
          bottom > obstacle.top
        )
          continue;

        let blocked = false;
        for (let j = 0; j < boxes.length; j++) {
          const other = boxes[j];
          if (other === b || !other.width) continue;
          if (
            (other.x > left - 9 &&
              other.x < right + 9 &&
              other.y > top - 9 &&
              other.y < bottom + 9) ||
            (other.placement >= 0 &&
              left < other.left + other.width + 6 &&
              right + 6 > other.left &&
              top < other.top + other.height + 5 &&
              bottom + 5 > other.top)
          ) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        b.left = left;
        b.top = top;
        b.placement = slot;
        break;
      }
    }
  }
}
