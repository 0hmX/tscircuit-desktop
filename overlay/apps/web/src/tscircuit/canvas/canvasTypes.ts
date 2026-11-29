import type { Point } from "./pcbScene";

/** A sticky note on the canvas: spatial intent the agent reads with the rest of the queue. */
export interface Note {
  readonly id: string;
  readonly at: Point;
  readonly text: string;
}

export type CanvasTool = "move" | "hand" | "note";
