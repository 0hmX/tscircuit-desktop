/**
 * tscircuit desktop: the PCB canvas draws from Circuit JSON. This turns the elements it needs
 * into a scene of named parts, each with the pads and silkscreen that move with it.
 * Coordinates stay in board millimetres with y up, as in Circuit JSON.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export type Layer = "top" | "bottom";

/** A part's `source_component.name`, which selectors use: `.U1`. */
export type PartName = string;
type SourceComponentId = string;
type PcbComponentId = string;

export type PadShape =
  | {
      readonly kind: "rect";
      readonly width: number;
      readonly height: number;
      readonly rotation: number;
    }
  | { readonly kind: "circle"; readonly radius: number }
  | {
      readonly kind: "pill";
      readonly width: number;
      readonly height: number;
      readonly rotation: number;
    };

export interface Pad {
  readonly center: Point;
  readonly shape: PadShape;
  readonly layer: Layer;
  /** A plated hole's drill, drawn over the copper ring. */
  readonly holeDiameter?: number;
}

export interface Part {
  readonly id: string;
  /** The name a selector uses: `.U1`. Falls back to the element id for unnamed parts. */
  readonly name: PartName;
  readonly center: Point;
  readonly width: number;
  readonly height: number;
  readonly rotation: number;
  readonly layer: Layer;
  /** Pads and silkscreen relative to the part's center, so moving the part moves them. */
  readonly pads: ReadonlyArray<Pad>;
  readonly silkscreen: ReadonlyArray<ReadonlyArray<Point>>;
  readonly footprint: string | null;
}

export interface Trace {
  readonly points: ReadonlyArray<Point>;
  readonly width: number;
  readonly layer: Layer;
}

export interface Board {
  readonly outline: ReadonlyArray<Point>;
}

export interface PcbScene {
  readonly boards: ReadonlyArray<Board>;
  readonly parts: ReadonlyArray<Part>;
  readonly traces: ReadonlyArray<Trace>;
  readonly vias: ReadonlyArray<{ readonly center: Point; readonly diameter: number }>;
}

type Element = Readonly<Record<string, unknown>>;

const num = (value: unknown, fallback = 0): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

const point = (value: unknown): Point | null => {
  if (typeof value !== "object" || value === null) return null;
  const { x, y } = value as Element;
  return typeof x === "number" && typeof y === "number" ? { x, y } : null;
};

const layerOf = (value: unknown): Layer => (value === "bottom" ? "bottom" : "top");

const rectOutline = ({
  center,
  width,
  height,
}: {
  readonly center: Point;
  readonly width: number;
  readonly height: number;
}): Point[] => [
  { x: center.x - width / 2, y: center.y - height / 2 },
  { x: center.x + width / 2, y: center.y - height / 2 },
  { x: center.x + width / 2, y: center.y + height / 2 },
  { x: center.x - width / 2, y: center.y + height / 2 },
];

function padOf(element: Element): Pad | null {
  const center = { x: num(element.x), y: num(element.y) };
  const layer = layerOf(element.layer);
  switch (element.type) {
    case "pcb_smtpad": {
      const shape = element.shape;
      if (shape === "circle") {
        return { center, layer, shape: { kind: "circle", radius: num(element.radius, 0.2) } };
      }
      if (shape === "pill" || shape === "rotated_pill") {
        return {
          center,
          layer,
          shape: {
            kind: "pill",
            width: num(element.width, 0.4),
            height: num(element.height, 0.4),
            rotation: num(element.ccw_rotation),
          },
        };
      }
      return {
        center,
        layer,
        shape: {
          kind: "rect",
          width: num(element.width, 0.4),
          height: num(element.height, 0.4),
          rotation: num(element.ccw_rotation),
        },
      };
    }
    case "pcb_plated_hole": {
      const holeDiameter = num(element.hole_diameter, num(element.hole_width, 0.4));
      if (element.shape === "circle") {
        return {
          center,
          layer,
          holeDiameter,
          shape: { kind: "circle", radius: num(element.outer_diameter, holeDiameter * 1.6) / 2 },
        };
      }
      const width = num(element.outer_width, num(element.rect_pad_width, holeDiameter * 1.6));
      const height = num(element.outer_height, num(element.rect_pad_height, holeDiameter * 1.6));
      return {
        center,
        layer,
        holeDiameter,
        shape: {
          kind: element.shape === "pill" || element.shape === "oval" ? "pill" : "rect",
          width,
          height,
          rotation: num(element.ccw_rotation),
        },
      };
    }
    default:
      return null;
  }
}

const relativeTo = (origin: Point, p: Point): Point => ({ x: p.x - origin.x, y: p.y - origin.y });

/** Builds the scene. Elements it does not draw are ignored. */
export function sceneFromCircuitJson(circuitJson: ReadonlyArray<unknown>): PcbScene {
  const elements = circuitJson.filter(
    (element): element is Element => typeof element === "object" && element !== null,
  );
  const names = new Map<SourceComponentId, PartName>();
  const footprints = new Map<SourceComponentId, string>();
  for (const element of elements) {
    if (element.type !== "source_component") continue;
    const id = str(element.source_component_id);
    const name = str(element.name);
    if (id !== null && name !== null) names.set(id, name);
    const footprint = str(element.footprint) ?? str(element.ftype);
    if (id !== null && footprint !== null) footprints.set(id, footprint);
  }

  const padsByPart = new Map<PcbComponentId, Array<{ pad: Pad }>>();
  const silkByPart = new Map<PcbComponentId, Point[][]>();
  const traces: Trace[] = [];
  const vias: Array<{ center: Point; diameter: number }> = [];
  const boards: Board[] = [];

  for (const element of elements) {
    const partId = str(element.pcb_component_id);
    if (element.type === "pcb_smtpad" || element.type === "pcb_plated_hole") {
      const pad = padOf(element);
      if (pad === null || partId === null) continue;
      const list = padsByPart.get(partId) ?? [];
      list.push({ pad });
      padsByPart.set(partId, list);
    } else if (element.type === "pcb_silkscreen_path" && partId !== null) {
      const route = Array.isArray(element.route) ? element.route.map(point) : [];
      const points = route.filter((p): p is Point => p !== null);
      if (points.length < 2) continue;
      const list = silkByPart.get(partId) ?? [];
      list.push(points);
      silkByPart.set(partId, list);
    } else if (element.type === "pcb_trace" && Array.isArray(element.route)) {
      let current: { points: Point[]; width: number; layer: Layer } | null = null;
      for (const step of element.route as Element[]) {
        if (step.route_type !== "wire") {
          if (current !== null && current.points.length > 1) traces.push(current);
          current = null;
          continue;
        }
        const p = { x: num(step.x), y: num(step.y) };
        const layer = layerOf(step.layer);
        if (current === null || current.layer !== layer) {
          if (current !== null && current.points.length > 1) traces.push(current);
          current = {
            points: current === null ? [p] : [current.points.at(-1)!, p],
            width: num(step.width, 0.15),
            layer,
          };
        } else {
          current.points.push(p);
        }
      }
      if (current !== null && current.points.length > 1) traces.push(current);
    } else if (element.type === "pcb_via") {
      vias.push({
        center: { x: num(element.x), y: num(element.y) },
        diameter: num(element.outer_diameter, 0.6),
      });
    } else if (element.type === "pcb_board") {
      const outline = Array.isArray(element.outline)
        ? element.outline.map(point).filter((p): p is Point => p !== null)
        : [];
      const center = point(element.center) ?? { x: 0, y: 0 };
      boards.push({
        outline:
          outline.length >= 3
            ? outline
            : rectOutline({
                center,
                width: num(element.width, 10),
                height: num(element.height, 10),
              }),
      });
    }
  }

  const parts: Part[] = [];
  for (const element of elements) {
    if (element.type !== "pcb_component") continue;
    const id = str(element.pcb_component_id);
    if (id === null) continue;
    const center = point(element.center) ?? { x: 0, y: 0 };
    const sourceId = str(element.source_component_id);
    const pads = (padsByPart.get(id) ?? []).map(({ pad }) => ({
      ...pad,
      center: relativeTo(center, pad.center),
    }));
    parts.push({
      id,
      name: (sourceId !== null ? names.get(sourceId) : undefined) ?? id,
      center,
      width: num(element.width),
      height: num(element.height),
      rotation: num(element.rotation),
      layer: layerOf(element.layer),
      pads,
      silkscreen: (silkByPart.get(id) ?? []).map((path) => path.map((p) => relativeTo(center, p))),
      footprint: sourceId !== null ? (footprints.get(sourceId) ?? null) : null,
    });
  }
  return { boards, parts, traces, vias };
}

/** The smallest box around everything in the scene, or null for an empty one. */
export function sceneBounds(scene: PcbScene): { min: Point; max: Point } | null {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const board of scene.boards) {
    for (const p of board.outline) {
      xs.push(p.x);
      ys.push(p.y);
    }
  }
  for (const part of scene.parts) {
    xs.push(part.center.x - part.width / 2, part.center.x + part.width / 2);
    ys.push(part.center.y - part.height / 2, part.center.y + part.height / 2);
  }
  if (xs.length === 0) return null;
  return {
    min: { x: Math.min(...xs), y: Math.min(...ys) },
    max: { x: Math.max(...xs), y: Math.max(...ys) },
  };
}
