/**
 * tscircuit desktop: the PCB canvas's instruction queue for each file, kept across reloads.
 * Undo and redo step through the queue, never through the source.
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "~/lib/storage";
import { randomUUID } from "~/lib/utils";

import type { PcbScene } from "./pcbScene";
import {
  addInstruction,
  type Instruction,
  type NewInstruction,
  verifyInstructions,
} from "./instructions";

interface FileQueue {
  readonly instructions: ReadonlyArray<Instruction>;
  readonly undo: ReadonlyArray<ReadonlyArray<Instruction>>;
  readonly redo: ReadonlyArray<ReadonlyArray<Instruction>>;
}

const EMPTY: FileQueue = { instructions: [], undo: [], redo: [] };
const MAX_UNDO = 100;

interface CanvasStore {
  readonly files: Readonly<Record<string, FileQueue>>;
  add: (file: string, instructions: ReadonlyArray<NewInstruction>) => void;
  discard: (file: string, id: string) => void;
  /** Marks the pending instructions as given to the agent. */
  markSent: (file: string) => void;
  /** Checks the sent instructions against a new render of the board. */
  verify: (file: string, scene: PcbScene) => void;
  clearDone: (file: string) => void;
  undo: (file: string) => void;
  redo: (file: string) => void;
}

const withHistory = (queue: FileQueue, instructions: ReadonlyArray<Instruction>): FileQueue =>
  instructions === queue.instructions
    ? queue
    : {
        instructions,
        undo: [...queue.undo, queue.instructions].slice(-MAX_UNDO),
        redo: [],
      };

type SetCanvasStore = (change: (state: CanvasStore) => Partial<CanvasStore> | CanvasStore) => void;

/** Replaces one file's queue; a change that returns the same queue leaves the store alone. */
const fileUpdater =
  (set: SetCanvasStore) => (file: string, change: (queue: FileQueue) => FileQueue) =>
    set((state) => {
      const current = state.files[file] ?? EMPTY;
      const next = change(current);
      return next === current ? state : { files: { ...state.files, [file]: next } };
    });

export const useCanvasStore = create<CanvasStore>()(
  persist(
    (set) => {
      const updateFile = fileUpdater(set);
      return {
        files: {},
        add: (file, additions) =>
          updateFile(file, (queue) =>
            withHistory(
              queue,
              additions.reduce<Instruction[]>(
                (queue, next) => addInstruction({ queue, next, id: randomUUID() }),
                [...queue.instructions],
              ),
            ),
          ),
        discard: (file, id) =>
          updateFile(file, (queue) =>
            withHistory(
              queue,
              queue.instructions.filter((entry) => entry.id !== id),
            ),
          ),
        markSent: (file) =>
          updateFile(file, (queue) => ({
            ...queue,
            instructions: queue.instructions.map((entry) =>
              entry.status === "pending" ? { ...entry, status: "sent" } : entry,
            ),
            undo: [],
            redo: [],
          })),
        verify: (file, scene) =>
          updateFile(file, (queue) =>
            queue.instructions.some((entry) => entry.status === "sent")
              ? { ...queue, instructions: verifyInstructions(queue.instructions, scene) }
              : queue,
          ),
        clearDone: (file) =>
          updateFile(file, (queue) => ({
            ...queue,
            instructions: queue.instructions.filter(
              (entry) => entry.status === "pending" || entry.status === "sent",
            ),
          })),
        undo: (file) =>
          updateFile(file, (queue) => {
            const previous = queue.undo.at(-1);
            if (previous === undefined) return queue;
            return {
              instructions: previous,
              undo: queue.undo.slice(0, -1),
              redo: [...queue.redo, queue.instructions],
            };
          }),
        redo: (file) =>
          updateFile(file, (queue) => {
            const next = queue.redo.at(-1);
            if (next === undefined) return queue;
            return {
              instructions: next,
              undo: [...queue.undo, queue.instructions],
              redo: queue.redo.slice(0, -1),
            };
          }),
      };
    },
    {
      name: "tscircuit-desktop:pcb-canvas:v1",
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      // History is for this session only.
      partialize: (state) => ({
        files: Object.fromEntries(
          Object.entries(state.files).map(([file, queue]) => [
            file,
            { ...EMPTY, instructions: queue.instructions },
          ]),
        ),
      }),
    },
  ),
);

export const fileQueue = (state: CanvasStore, file: string): ReadonlyArray<Instruction> =>
  state.files[file]?.instructions ?? EMPTY.instructions;

/** The store's actions, for handlers outside a render. */
export const canvasActions = () => useCanvasStore.getState();
