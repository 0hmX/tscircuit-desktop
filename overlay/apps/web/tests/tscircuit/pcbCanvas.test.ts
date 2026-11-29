import { describe, expect, it } from "vite-plus/test";

import {
  addInstruction,
  applyPrompt,
  type Instruction,
  partOverrides,
  verifyInstructions,
} from "../../src/tscircuit/canvas/instructions";
import { type PcbScene, sceneFromCircuitJson } from "../../src/tscircuit/canvas/pcbScene";

const AT_ORIGIN = { center: { x: 0, y: 0 }, rotation: 0, layer: "top" as const };

const sceneWith = (
  parts: ReadonlyArray<{ name: string; x: number; y: number; rotation?: number }>,
): PcbScene => ({
  boards: [],
  traces: [],
  vias: [],
  parts: parts.map((part) => ({
    id: part.name,
    name: part.name,
    center: { x: part.x, y: part.y },
    width: 1,
    height: 1,
    rotation: part.rotation ?? 0,
    layer: "top",
    pads: [],
    silkscreen: [],
    footprint: null,
  })),
});

const sent = (queue: Instruction[]): Instruction[] =>
  queue.map((entry) => ({ ...entry, status: "sent" }));

describe("the instruction queue", () => {
  it("merges repeated moves of a part into one that keeps the first origin", () => {
    const first = addInstruction({
      queue: [],
      next: { kind: "move", part: "U1", from: AT_ORIGIN, to: { x: 1, y: 0 } },
      id: "a",
    });
    const queue = addInstruction({
      queue: first,
      next: {
        kind: "move",
        part: "U1",
        from: { ...AT_ORIGIN, center: { x: 1, y: 0 } },
        to: { x: 3, y: 2 },
      },
      id: "b",
    });
    expect(queue).toEqual([
      { id: "a", status: "pending", kind: "move", part: "U1", from: AT_ORIGIN, to: { x: 3, y: 2 } },
    ]);
  });

  it("drops a move that returns the part to where it was built", () => {
    const away = addInstruction({
      queue: [],
      next: { kind: "move", part: "U1", from: AT_ORIGIN, to: { x: 2, y: 0 } },
      id: "a",
    });
    const back = addInstruction({
      queue: away,
      next: { kind: "move", part: "U1", from: AT_ORIGIN, to: { x: 0, y: 0 } },
      id: "b",
    });
    expect(back).toEqual([]);
  });

  it("starts a new instruction once the earlier one went to the agent", () => {
    const first = sent(
      addInstruction({
        queue: [],
        next: { kind: "rotate", part: "R1", from: AT_ORIGIN, to: 90 },
        id: "a",
      }),
    );
    const queue = addInstruction({
      queue: first,
      next: { kind: "rotate", part: "R1", from: AT_ORIGIN, to: 180 },
      id: "b",
    });
    expect(queue.map((entry) => [entry.id, entry.status])).toEqual([
      ["a", "sent"],
      ["b", "pending"],
    ]);
  });

  it("draws only instructions the board does not show yet", () => {
    const queue: Instruction[] = [
      { id: "a", status: "applied", kind: "move", part: "U1", from: AT_ORIGIN, to: { x: 5, y: 5 } },
      { id: "b", status: "pending", kind: "remove", part: "C2", from: AT_ORIGIN },
    ];
    expect([...partOverrides(queue)]).toEqual([["C2", { removed: true }]]);
  });

  it("lists the queue in the prompt it puts in the composer", () => {
    const prompt = applyPrompt("board.tsx", [
      {
        id: "a",
        status: "pending",
        kind: "move",
        part: "U1",
        from: AT_ORIGIN,
        to: { x: 5.5, y: -2.8 },
      },
      {
        id: "b",
        status: "pending",
        kind: "note",
        at: { x: 1, y: 2 },
        text: "keep the antenna clear",
      },
    ]);
    expect(prompt).toContain("to board.tsx");
    expect(prompt).toContain("1. Move U1 from (0, 0) to (5.5, -2.8) mm");
    expect(prompt).toContain("2. Note at (1, 2) mm: keep the antenna clear");
  });
});

describe("checking what the agent applied", () => {
  const queue = sent([
    {
      id: "move",
      status: "pending",
      kind: "move",
      part: "U1",
      from: AT_ORIGIN,
      to: { x: 10, y: 0 },
    },
    { id: "turn", status: "pending", kind: "rotate", part: "R1", from: AT_ORIGIN, to: 90 },
    { id: "drop", status: "pending", kind: "remove", part: "C2", from: AT_ORIGIN },
  ]);
  const statuses = (scene: PcbScene) =>
    Object.fromEntries(verifyInstructions(queue, scene).map((entry) => [entry.id, entry.status]));

  it("marks instructions that landed within tolerance as applied", () => {
    expect(
      statuses(
        sceneWith([
          { name: "U1", x: 10.1, y: 0 },
          { name: "R1", x: 0, y: 0, rotation: 450 },
        ]),
      ),
    ).toEqual({
      move: "applied",
      turn: "applied",
      drop: "applied",
    });
  });

  it("tells a part that moved elsewhere from one that did not move", () => {
    expect(
      statuses(
        sceneWith([
          { name: "U1", x: 4, y: 0 },
          { name: "R1", x: 0, y: 0 },
          { name: "C2", x: 3, y: 3 },
        ]),
      ),
    ).toEqual({ move: "drifted", turn: "ignored", drop: "ignored" });
  });
});

describe("reading Circuit JSON", () => {
  it("groups pads under their named part, relative to its center", () => {
    const scene = sceneFromCircuitJson([
      { type: "source_component", source_component_id: "s1", name: "R1", ftype: "simple_resistor" },
      {
        type: "pcb_component",
        pcb_component_id: "p1",
        source_component_id: "s1",
        center: { x: 2, y: 3 },
        width: 1.6,
        height: 0.8,
        rotation: 0,
        layer: "top",
      },
      {
        type: "pcb_smtpad",
        pcb_component_id: "p1",
        shape: "rect",
        x: 1.5,
        y: 3,
        width: 0.6,
        height: 0.8,
        layer: "top",
      },
      { type: "pcb_board", center: { x: 0, y: 0 }, width: 10, height: 6 },
      {
        type: "pcb_trace",
        route: [
          { route_type: "wire", x: 0, y: 0, width: 0.15, layer: "top" },
          { route_type: "wire", x: 1, y: 0, width: 0.15, layer: "top" },
          { route_type: "via", x: 1, y: 0 },
          { route_type: "wire", x: 1, y: 0, width: 0.15, layer: "bottom" },
          { route_type: "wire", x: 1, y: 2, width: 0.15, layer: "bottom" },
        ],
      },
    ]);
    expect(scene.parts).toMatchObject([
      {
        name: "R1",
        center: { x: 2, y: 3 },
        footprint: "simple_resistor",
        pads: [{ center: { x: -0.5, y: 0 } }],
      },
    ]);
    expect(scene.boards[0]?.outline).toHaveLength(4);
    expect(scene.traces.map((trace) => trace.layer)).toEqual(["top", "bottom"]);
  });
});
