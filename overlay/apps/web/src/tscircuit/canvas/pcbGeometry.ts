/**
 * tscircuit desktop: where the PCB canvas puts parts, and how board millimetres (y up) map to
 * CSS pixels (y down): screen = (x * zoom + panX, -y * zoom + panY).
 */
import type { PartOverride } from "./instructions";
import type { Layer, Part, PartName, PcbScene, Point } from "./pcbScene";

export interface View {
  readonly zoom: number;
  readonly panX: number;
  readonly panY: number;
}

export const toScreen = (view: View, p: Point): Point => ({
  x: p.x * view.zoom + view.panX,
  y: -p.y * view.zoom + view.panY,
});

export const toWorld = (view: View, p: Point): Point => ({
  x: (p.x - view.panX) / view.zoom,
  y: -(p.y - view.panY) / view.zoom,
});

/** A part as drawn: where it is now, plus any instruction not yet seen on the board. */
export interface PlacedPart {
  readonly part: Part;
  readonly center: Point;
  readonly rotation: number;
  readonly layer: Layer;
  readonly removed: boolean;
  /** An instruction moves, turns or flips it. */
  readonly changed: boolean;
}

export function placeParts(params: {
  readonly scene: PcbScene;
  readonly overrides: ReadonlyMap<PartName, PartOverride>;
  readonly drag: { readonly names: ReadonlySet<PartName>; readonly delta: Point } | null;
}): PlacedPart[] {
  const { scene, overrides, drag } = params;
  return scene.parts.map((part) => {
    const override = overrides.get(part.name) ?? {};
    const base = override.center ?? part.center;
    const dragged = drag !== null && drag.names.has(part.name);
    const center = dragged ? { x: base.x + drag.delta.x, y: base.y + drag.delta.y } : base;
    const rotation = override.rotation ?? part.rotation;
    const layer = override.layer ?? part.layer;
    return {
      part,
      center,
      rotation,
      layer,
      removed: override.removed === true,
      changed:
        dragged ||
        override.center !== undefined ||
        override.rotation !== undefined ||
        override.layer !== undefined,
    };
  });
}

export const deg = (d: number) => (d * Math.PI) / 180;

/** The part's box half-size, from its element or else from its pads. */
export function partHalfSize(part: Part): Point {
  if (part.width > 0 && part.height > 0) return { x: part.width / 2, y: part.height / 2 };
  let x = 0.5;
  let y = 0.5;
  for (const pad of part.pads) {
    const r =
      pad.shape.kind === "circle"
        ? pad.shape.radius
        : Math.max(pad.shape.width, pad.shape.height) / 2;
    x = Math.max(x, Math.abs(pad.center.x) + r);
    y = Math.max(y, Math.abs(pad.center.y) + r);
  }
  return { x, y };
}

/** Whether a board point falls on a placed part, allowing `margin` mm around its box. */
export function hitsPart(params: {
  readonly placed: PlacedPart;
  readonly point: Point;
  readonly margin: number;
}): boolean {
  const { placed, point: p, margin } = params;
  const turn = deg(placed.rotation - placed.part.rotation);
  const dx = p.x - placed.center.x;
  const dy = p.y - placed.center.y;
  const lx = dx * Math.cos(-turn) - dy * Math.sin(-turn);
  const ly = dx * Math.sin(-turn) + dy * Math.cos(-turn);
  const half = partHalfSize(placed.part);
  return Math.abs(lx) <= half.x + margin && Math.abs(ly) <= half.y + margin;
}

/** The part's corners on the board, for marquee selection and outlines. */
export function partCorners(placed: PlacedPart): Point[] {
  const half = partHalfSize(placed.part);
  const turn = deg(placed.rotation - placed.part.rotation);
  return [
    { x: -half.x, y: -half.y },
    { x: half.x, y: -half.y },
    { x: half.x, y: half.y },
    { x: -half.x, y: half.y },
  ].map((c) => ({
    x: placed.center.x + c.x * Math.cos(turn) - c.y * Math.sin(turn),
    y: placed.center.y + c.x * Math.sin(turn) + c.y * Math.cos(turn),
  }));
}
