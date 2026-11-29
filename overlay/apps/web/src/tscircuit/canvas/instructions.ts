/**
 * tscircuit desktop: what the PCB canvas records. A drag, rotate or delete on the canvas
 * never edits the source. It becomes an instruction, and the agent applies the queue to the
 * TSX in its own way. After the next render each instruction is checked against the board.
 */
import type { Layer, PartName, PcbScene, Point } from "./pcbScene";

/** Where a part was when the instruction was made, to draw the ghost and to check the result. */
export interface PartSnapshot {
  readonly center: Point;
  readonly rotation: number;
  readonly layer: Layer;
}

export type InstructionStatus =
  /** Queued on the canvas, not given to the agent yet. */
  | "pending"
  /** In the agent's prompt; the next render says how it went. */
  | "sent"
  | "applied"
  /** The part changed, but not to where it was asked to go. */
  | "drifted"
  /** The part did not change. */
  | "ignored";

interface InstructionBase {
  readonly id: string;
  readonly status: InstructionStatus;
}

export type Instruction = InstructionBase &
  (
    | {
        readonly kind: "move";
        readonly part: string;
        readonly from: PartSnapshot;
        readonly to: Point;
      }
    | {
        readonly kind: "rotate";
        readonly part: string;
        readonly from: PartSnapshot;
        readonly to: number;
      }
    | {
        readonly kind: "flip";
        readonly part: string;
        readonly from: PartSnapshot;
        readonly to: Layer;
      }
    | { readonly kind: "remove"; readonly part: string; readonly from: PartSnapshot }
    | { readonly kind: "note"; readonly at: Point; readonly text: string }
  );

export type PartInstruction = Exclude<Instruction, { kind: "note" }>;

export type NewInstruction =
  | {
      readonly kind: "move";
      readonly part: string;
      readonly from: PartSnapshot;
      readonly to: Point;
    }
  | {
      readonly kind: "rotate";
      readonly part: string;
      readonly from: PartSnapshot;
      readonly to: number;
    }
  | {
      readonly kind: "flip";
      readonly part: string;
      readonly from: PartSnapshot;
      readonly to: Layer;
    }
  | { readonly kind: "remove"; readonly part: string; readonly from: PartSnapshot }
  | { readonly kind: "note"; readonly at: Point; readonly text: string };

const isPending = (instruction: Instruction) => instruction.status === "pending";

const samePoint = (a: Point, b: Point) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6;

export const normalizeRotation = (degrees: number): number => ((degrees % 360) + 360) % 360;

/**
 * Adds an instruction to the queue. Pending instructions of the same kind on the same part
 * merge into one, so five drags of U1 are one move; one that undoes itself leaves the queue.
 */
export function addInstruction(params: {
  readonly queue: ReadonlyArray<Instruction>;
  readonly next: NewInstruction;
  readonly id: string;
}): Instruction[] {
  const { queue, next, id } = params;
  if (next.kind === "note") return [...queue, { ...next, id, status: "pending" }];
  const existing = queue.find(
    (entry) =>
      isPending(entry) && entry.kind === next.kind && "part" in entry && entry.part === next.part,
  ) as PartInstruction | undefined;
  const from = existing?.from ?? next.from;
  const merged = { ...next, from, id: existing?.id ?? id, status: "pending" } as Instruction;
  const isNoop =
    (merged.kind === "move" && samePoint(merged.to, from.center)) ||
    (merged.kind === "rotate" &&
      normalizeRotation(merged.to) === normalizeRotation(from.rotation)) ||
    (merged.kind === "flip" && merged.to === from.layer);
  const without = queue.filter((entry) => entry !== existing);
  if (isNoop) return without;
  if (existing === undefined) return [...queue, merged];
  return queue.map((entry) => (entry === existing ? merged : entry));
}

/** Where each part is drawn once the pending and sent instructions are applied. */
export interface PartOverride {
  readonly center?: Point;
  readonly rotation?: number;
  readonly layer?: Layer;
  readonly removed?: boolean;
}

/** Only instructions not yet seen on the board change where a part is drawn. */
export function partOverrides(queue: ReadonlyArray<Instruction>): Map<PartName, PartOverride> {
  const overrides = new Map<PartName, PartOverride>();
  for (const entry of queue) {
    if (entry.kind === "note" || (entry.status !== "pending" && entry.status !== "sent")) continue;
    const current = overrides.get(entry.part) ?? {};
    switch (entry.kind) {
      case "move":
        overrides.set(entry.part, { ...current, center: entry.to });
        break;
      case "rotate":
        overrides.set(entry.part, { ...current, rotation: entry.to });
        break;
      case "flip":
        overrides.set(entry.part, { ...current, layer: entry.to });
        break;
      case "remove":
        overrides.set(entry.part, { ...current, removed: true });
        break;
    }
  }
  return overrides;
}

const fmt = (value: number) => {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? "0" : String(rounded);
};
const fmtPoint = (p: Point) => `(${fmt(p.x)}, ${fmt(p.y)})`;

/** One line per instruction, as the queue panel and the prompt both show it. */
export function describeInstruction(entry: Instruction): string {
  switch (entry.kind) {
    case "move":
      return `Move ${entry.part} from ${fmtPoint(entry.from.center)} to ${fmtPoint(entry.to)} mm`;
    case "rotate":
      return `Rotate ${entry.part} from ${fmt(entry.from.rotation)}° to ${fmt(normalizeRotation(entry.to))}°`;
    case "flip":
      return `Move ${entry.part} to the ${entry.to} layer`;
    case "remove":
      return `Remove ${entry.part} and any traces that only connect to it`;
    case "note":
      return `Note at ${fmtPoint(entry.at)} mm: ${entry.text}`;
  }
}

/** The request "Apply with AI" puts in the prompt. */
export function applyPrompt(file: string, instructions: ReadonlyArray<Instruction>): string {
  const lines = instructions.map((entry, index) => `${index + 1}. ${describeInstruction(entry)}`);
  return [
    `Apply these PCB layout changes from the canvas to ${file}.`,
    "Edit the TSX so the built board matches each intent: prefer pcbX, pcbY, pcbRotation and layer on the component, and restructure (groups, layout props) only where that expresses the intent better. Coordinates are board millimetres, y up. Do not write manual-edits.json. Run `tsci build` when you are done.",
    "",
    ...lines,
  ].join("\n");
}

/** How far a part may land from its target and still count as applied. */
const POSITION_TOLERANCE_MM = 0.25;
const ROTATION_TOLERANCE_DEG = 1;

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const rotationDelta = (a: number, b: number) => {
  const delta = Math.abs(normalizeRotation(a) - normalizeRotation(b));
  return Math.min(delta, 360 - delta);
};

/**
 * Checks each sent instruction against a newly rendered board. The agent applies them in its
 * own way, so this is where the canvas learns what landed. Other instructions are kept as they are.
 */
export function verifyInstructions(
  queue: ReadonlyArray<Instruction>,
  scene: PcbScene,
): Instruction[] {
  const byName = new Map(scene.parts.map((part) => [part.name, part]));
  return queue.map((entry): Instruction => {
    if (entry.status !== "sent") return entry;
    if (entry.kind === "note") return { ...entry, status: "applied" };
    const part = byName.get(entry.part);
    if (entry.kind === "remove")
      return { ...entry, status: part === undefined ? "applied" : "ignored" };
    if (part === undefined) return { ...entry, status: "drifted" };
    switch (entry.kind) {
      case "move": {
        if (distance(part.center, entry.to) <= POSITION_TOLERANCE_MM)
          return { ...entry, status: "applied" };
        const moved = distance(part.center, entry.from.center) > POSITION_TOLERANCE_MM;
        return { ...entry, status: moved ? "drifted" : "ignored" };
      }
      case "rotate": {
        if (rotationDelta(part.rotation, entry.to) <= ROTATION_TOLERANCE_DEG)
          return { ...entry, status: "applied" };
        const turned = rotationDelta(part.rotation, entry.from.rotation) > ROTATION_TOLERANCE_DEG;
        return { ...entry, status: turned ? "drifted" : "ignored" };
      }
      case "flip":
        return { ...entry, status: part.layer === entry.to ? "applied" : "ignored" };
    }
  });
}
