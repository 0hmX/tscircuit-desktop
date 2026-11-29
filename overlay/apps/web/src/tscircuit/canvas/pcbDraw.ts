/** tscircuit desktop: draws the PCB canvas's scene with Canvas 2D. */
import type { Note } from "./canvasTypes";
import type { Layer, PcbScene, Point } from "./pcbScene";
import {
  deg,
  partCorners,
  partHalfSize,
  type PlacedPart,
  toScreen,
  type View,
} from "./pcbGeometry";

export const PCB_COLORS = {
  board: "#0F2418",
  boardEdge: "#E8E2C8",
  top: "#E5534B",
  bottom: "#4C8DF6",
  silkscreen: "#F2F2F2",
  hole: "#151515",
  via: "#C9A227",
  accent: "#0D99FF",
  removed: "#F24822",
} as const;

function roundedRect(
  shape: { readonly width: number; readonly height: number; readonly radius: number },
  ctx: CanvasRenderingContext2D,
) {
  const { width, height } = shape;
  ctx.beginPath();
  ctx.roundRect(
    -width / 2,
    -height / 2,
    width,
    height,
    Math.min(shape.radius, width / 2, height / 2),
  );
}

function drawPartBody(
  pose: {
    readonly placed: PlacedPart;
    readonly alpha: number;
    readonly center: Point;
    readonly rotation: number;
    readonly layer: Layer;
  },
  ctx: CanvasRenderingContext2D,
) {
  const { placed, alpha, center, rotation, layer } = pose;
  const { part } = placed;
  const flipped = layer !== part.layer;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(center.x, center.y);
  ctx.rotate(deg(rotation - part.rotation));
  if (flipped) ctx.scale(-1, 1);
  for (const pad of part.pads) {
    const padLayer: Layer = flipped ? (pad.layer === "top" ? "bottom" : "top") : pad.layer;
    ctx.fillStyle = pad.holeDiameter !== undefined ? PCB_COLORS.via : PCB_COLORS[padLayer];
    ctx.save();
    ctx.translate(pad.center.x, pad.center.y);
    if (pad.shape.kind === "circle") {
      ctx.beginPath();
      ctx.arc(0, 0, pad.shape.radius, 0, Math.PI * 2);
    } else {
      ctx.rotate(deg(pad.shape.rotation));
      const { width, height } = pad.shape;
      roundedRect(
        { width, height, radius: pad.shape.kind === "pill" ? Math.min(width, height) / 2 : 0.04 },
        ctx,
      );
    }
    ctx.fill();
    if (pad.holeDiameter !== undefined) {
      ctx.fillStyle = PCB_COLORS.hole;
      ctx.beginPath();
      ctx.arc(0, 0, pad.holeDiameter / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.strokeStyle = PCB_COLORS.silkscreen;
  ctx.lineWidth = 0.1;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const path of part.silkscreen) {
    ctx.beginPath();
    path.forEach((p, index) => (index === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
  }
  ctx.restore();
}

function outline(
  shape: { readonly view: View; readonly corners: ReadonlyArray<Point> },
  ctx: CanvasRenderingContext2D,
) {
  const { view, corners } = shape;
  ctx.beginPath();
  corners.forEach((c, index) => {
    const s = toScreen(view, c);
    if (index === 0) ctx.moveTo(s.x, s.y);
    else ctx.lineTo(s.x, s.y);
  });
  ctx.closePath();
}

export interface DrawInput {
  readonly ctx: CanvasRenderingContext2D;
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly view: View;
  readonly scene: PcbScene;
  readonly placed: ReadonlyArray<PlacedPart>;
  readonly selection: ReadonlySet<string>;
  readonly hover: string | null;
  readonly marquee: { readonly a: Point; readonly b: Point } | null;
  readonly notes: ReadonlyArray<Note>;
  readonly dark: boolean;
}

export function drawScene(input: DrawInput) {
  const { ctx, view, dpr, scene, placed } = input;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = input.dark ? "#1E1E1E" : "#E9E9E9";
  ctx.fillRect(0, 0, input.width, input.height);

  // Dot grid every millimetre once dots are far enough apart, else every 10 mm.
  const step = view.zoom * (view.zoom >= 6 ? 1 : 10);
  if (step >= 6) {
    ctx.fillStyle = input.dark ? "#3A3A3A" : "#C8C8C8";
    const startX = ((view.panX % step) + step) % step;
    const startY = ((view.panY % step) + step) % step;
    for (let x = startX; x < input.width; x += step) {
      for (let y = startY; y < input.height; y += step) ctx.fillRect(x - 0.5, y - 0.5, 1, 1);
    }
  }

  // Everything below is drawn in board millimetres.
  ctx.setTransform(dpr * view.zoom, 0, 0, -dpr * view.zoom, dpr * view.panX, dpr * view.panY);
  for (const board of scene.boards) {
    ctx.beginPath();
    board.outline.forEach((p, index) =>
      index === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y),
    );
    ctx.closePath();
    ctx.fillStyle = PCB_COLORS.board;
    ctx.fill();
    ctx.strokeStyle = PCB_COLORS.boardEdge;
    ctx.lineWidth = 1.5 / view.zoom;
    ctx.stroke();
  }

  // Traces are re-routed after an edit, so they stay in the background.
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const layer of ["bottom", "top"] as const) {
    ctx.strokeStyle = PCB_COLORS[layer];
    ctx.globalAlpha = 0.45;
    for (const trace of scene.traces) {
      if (trace.layer !== layer) continue;
      ctx.lineWidth = trace.width;
      ctx.beginPath();
      trace.points.forEach((p, index) =>
        index === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y),
      );
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  for (const via of scene.vias) {
    ctx.fillStyle = PCB_COLORS.via;
    ctx.beginPath();
    ctx.arc(via.center.x, via.center.y, via.diameter / 2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Bottom parts first, so top parts draw over them.
  const ordered = [...placed].sort((a, b) =>
    a.layer === b.layer ? 0 : a.layer === "bottom" ? -1 : 1,
  );
  for (const entry of ordered) {
    if (entry.changed) {
      // The board as built, faded, under the part where it is going.
      drawPartBody(
        {
          placed: entry,
          alpha: 0.22,
          center: entry.part.center,
          rotation: entry.part.rotation,
          layer: entry.part.layer,
        },
        ctx,
      );
    }
    drawPartBody(
      {
        placed: entry,
        alpha: entry.removed ? 0.3 : 1,
        center: entry.center,
        rotation: entry.rotation,
        layer: entry.layer,
      },
      ctx,
    );
  }

  // Chrome is drawn in CSS pixels.
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  for (const entry of ordered) {
    const name = entry.part.name;
    const selected = input.selection.has(name);
    const corners = partCorners(entry);
    if (entry.changed) {
      const from = toScreen(view, entry.part.center);
      const to = toScreen(view, entry.center);
      if (Math.hypot(to.x - from.x, to.y - from.y) > 6) {
        ctx.strokeStyle = PCB_COLORS.accent;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        ctx.setLineDash([]);
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        ctx.fillStyle = PCB_COLORS.accent;
        ctx.beginPath();
        ctx.moveTo(to.x, to.y);
        ctx.lineTo(to.x - 7 * Math.cos(angle - 0.45), to.y - 7 * Math.sin(angle - 0.45));
        ctx.lineTo(to.x - 7 * Math.cos(angle + 0.45), to.y - 7 * Math.sin(angle + 0.45));
        ctx.closePath();
        ctx.fill();
      }
      outline({ view, corners }, ctx);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = PCB_COLORS.accent;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (entry.removed) {
      const a = toScreen(view, corners[0]!);
      const b = toScreen(view, corners[2]!);
      const c = toScreen(view, corners[1]!);
      const d = toScreen(view, corners[3]!);
      ctx.strokeStyle = PCB_COLORS.removed;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(d.x, d.y);
      ctx.stroke();
    }
    if (selected || input.hover === name) {
      outline({ view, corners }, ctx);
      ctx.strokeStyle = PCB_COLORS.accent;
      ctx.lineWidth = selected ? 1.5 : 1;
      ctx.stroke();
      if (selected) {
        ctx.fillStyle = "#FFFFFF";
        for (const corner of corners) {
          const s = toScreen(view, corner);
          ctx.fillRect(s.x - 3, s.y - 3, 6, 6);
          ctx.strokeRect(s.x - 3, s.y - 3, 6, 6);
        }
      }
    }
    // Names once parts are large enough to read them beside.
    const half = partHalfSize(entry.part);
    if (view.zoom * Math.max(half.x, half.y) > 10 || selected) {
      const s = toScreen(view, entry.center);
      ctx.font = "500 11px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const label = name;
      const w = ctx.measureText(label).width + 8;
      ctx.fillStyle = selected ? PCB_COLORS.accent : "rgba(0,0,0,0.55)";
      ctx.beginPath();
      ctx.roundRect(s.x - w / 2, s.y - 8, w, 16, 3);
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(label, s.x, s.y + 0.5);
    }
  }

  for (const note of input.notes) {
    const s = toScreen(view, note.at);
    ctx.fillStyle = "#FFC700";
    ctx.beginPath();
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(s.x + 6, s.y - 10);
    ctx.lineTo(s.x + 16, s.y - 10);
    ctx.arc(s.x + 16, s.y - 20, 10, Math.PI / 2, -Math.PI / 2, true);
    ctx.lineTo(s.x, s.y - 30);
    ctx.arc(s.x, s.y - 20, 10, -Math.PI / 2, Math.PI / 2, true);
    ctx.fill();
  }

  if (input.marquee !== null) {
    const a = toScreen(view, input.marquee.a);
    const b = toScreen(view, input.marquee.b);
    ctx.fillStyle = "rgba(13,153,255,0.08)";
    ctx.strokeStyle = PCB_COLORS.accent;
    ctx.lineWidth = 1;
    ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    ctx.strokeRect(
      Math.min(a.x, b.x),
      Math.min(a.y, b.y),
      Math.abs(b.x - a.x),
      Math.abs(b.y - a.y),
    );
  }
}
