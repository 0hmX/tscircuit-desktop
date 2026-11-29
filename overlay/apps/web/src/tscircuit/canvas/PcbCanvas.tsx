/**
 * tscircuit desktop: a Figma-style canvas for arranging the PCB by hand. Gestures never edit
 * the source: each one is queued as an instruction, drawn as a ghost, and "Apply with AI"
 * hands the queue to the agent, which edits the TSX. The next render checks each one.
 */
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { observeResize } from "~/lib/observeResize";

import type { CanvasTool, Note } from "./canvasTypes";
import { canvasActions, fileQueue, useCanvasStore } from "./canvasStore";
import { applyPrompt, normalizeRotation, partOverrides } from "./instructions";
import { drawScene } from "./pcbDraw";
import {
  hitsPart,
  partCorners,
  type PlacedPart,
  placeParts,
  toWorld,
  type View,
} from "./pcbGeometry";
import { DesignPanel, LayersPanel } from "./CanvasPanels";
import { Toolbar } from "./CanvasToolbar";
import { type PcbScene, type Point, sceneBounds } from "./pcbScene";

const MIN_ZOOM = 2;
const MAX_ZOOM = 400;
const SNAP_MM = 0.1;
/** Below this the Layers panel gives its room to the board. */
const NARROW_WIDTH = 900;
const NUDGE_MM = 0.1;
const BIG_NUDGE_MM = 1;

const snap = (value: number, step: number) => Math.round(value / step) * step;
const clamp = (range: { readonly amount: number; readonly min: number; readonly max: number }) =>
  Math.min(range.max, Math.max(range.min, range.amount));

type Gesture =
  | { readonly kind: "pan"; readonly start: Point; readonly view: View }
  | {
      readonly kind: "drag";
      readonly start: Point;
      readonly names: ReadonlySet<string>;
      readonly delta: Point;
      readonly free: boolean;
    }
  | { readonly kind: "marquee"; readonly a: Point; readonly b: Point; readonly additive: boolean };

export interface PcbCanvasProps {
  /** Names the queue: each file keeps its own. */
  readonly file: string;
  readonly scene: PcbScene | null;
  /** Says why there is no scene yet. */
  readonly status: string | null;
  /** Puts the request in the thread's prompt. */
  readonly onApply: (prompt: string) => void;
}

function useCanvasSize(ref: React.RefObject<HTMLDivElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the canvas's container, a DOM size React does not know
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    return observeResize(element, ([entry]) => {
      if (!entry) return;
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
  }, [ref]);
  return size;
}

function fitView(frame: {
  readonly scene: PcbScene;
  readonly width: number;
  readonly height: number;
}): View {
  const { scene, width, height } = frame;
  // The board is framed in the room the floating panels leave.
  const left = width >= NARROW_WIDTH ? 232 : 12;
  const right = 280;
  const freeWidth = Math.max(width - left - right, 80);
  const freeHeight = Math.max(height - 140, 80);
  const bounds = sceneBounds(scene);
  if (bounds === null || width === 0 || height === 0) {
    return { zoom: 20, panX: left + freeWidth / 2, panY: height / 2 };
  }
  const spanX = Math.max(bounds.max.x - bounds.min.x, 1);
  const spanY = Math.max(bounds.max.y - bounds.min.y, 1);
  const zoom = clamp({
    amount: Math.min((freeWidth * 0.9) / spanX, (freeHeight * 0.9) / spanY),
    min: MIN_ZOOM,
    max: MAX_ZOOM,
  });
  const cx = (bounds.min.x + bounds.max.x) / 2;
  const cy = (bounds.min.y + bounds.max.y) / 2;
  return { zoom, panX: left + freeWidth / 2 - cx * zoom, panY: 12 + freeHeight / 2 + cy * zoom };
}

export function PcbCanvas(props: PcbCanvasProps) {
  const { file, scene } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(containerRef);
  const [userView, setView] = useState<View | null>(null);
  const [tool, setTool] = useState<CanvasTool>("move");
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [selection, setSelection] = useState<ReadonlySet<string>>(() => new Set());
  const [hover, setHover] = useState<string | null>(null);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [draftNote, setDraftNote] = useState<{ at: Point; text: string } | null>(null);
  const queue = useCanvasStore((state) => fileQueue(state, file));
  const store = canvasActions();
  // The render the sent instructions were made against: only a newer one can show their result.
  const sentAgainst = useRef<PcbScene | null>(null);

  // Framed to fit until the user pans or zooms.
  const view =
    userView ??
    (scene !== null && size.width > 0
      ? fitView({ scene, width: size.width, height: size.height })
      : null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checks instructions given to the agent against each new render of the board
  useEffect(() => {
    if (scene === null || scene === sentAgainst.current) return;
    if (sentAgainst.current !== null) canvasActions().verify(file, scene);
  }, [scene, file]);

  const overrides = partOverrides(queue);
  const notes: Note[] = queue.flatMap((entry) =>
    entry.kind === "note" && (entry.status === "pending" || entry.status === "sent")
      ? [{ id: entry.id, at: entry.at, text: entry.text }]
      : [],
  );
  const drag = gesture?.kind === "drag" ? { names: gesture.names, delta: gesture.delta } : null;
  const placed = scene === null ? [] : placeParts({ scene, overrides, drag });
  const byName = new Map(placed.map((entry) => [entry.part.name, entry]));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- paints the canvas, which React does not render
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || view === null || scene === null) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(size.width * dpr)) canvas.width = Math.round(size.width * dpr);
    if (canvas.height !== Math.round(size.height * dpr))
      canvas.height = Math.round(size.height * dpr);
    drawScene({
      ctx,
      width: size.width,
      height: size.height,
      dpr,
      view,
      scene,
      placed,
      selection,
      hover,
      marquee: gesture?.kind === "marquee" ? { a: gesture.a, b: gesture.b } : null,
      notes,
      dark: document.documentElement.classList.contains("dark"),
    });
  }, [view, scene, placed, selection, hover, gesture, notes, size.width, size.height]);

  const queueFor = (
    names: Iterable<string>,
    make: (entry: PlacedPart) => Parameters<typeof store.add>[1][number] | null,
  ) => {
    const additions = [...names].flatMap((name) => {
      const entry = byName.get(name);
      if (!entry || entry.removed) return [];
      const made = make(entry);
      return made === null ? [] : [made];
    });
    if (additions.length > 0) store.add(file, additions);
  };
  const snapshotOf = (entry: PlacedPart) => ({
    center: entry.part.center,
    rotation: entry.part.rotation,
    layer: entry.part.layer,
  });
  const moveBy = (names: Iterable<string>, delta: Point) =>
    queueFor(names, (entry) => ({
      kind: "move",
      part: entry.part.name,
      from: snapshotOf(entry),
      to: {
        x: snap(entry.center.x + delta.x, 0.01),
        y: snap(entry.center.y + delta.y, 0.01),
      },
    }));
  const rotateSelection = () =>
    queueFor(selection, (entry) => ({
      kind: "rotate",
      part: entry.part.name,
      from: snapshotOf(entry),
      to: normalizeRotation(entry.rotation + 90),
    }));
  const flipSelection = () =>
    queueFor(selection, (entry) => ({
      kind: "flip",
      part: entry.part.name,
      from: snapshotOf(entry),
      to: entry.layer === "top" ? "bottom" : "top",
    }));
  const removeSelection = () => {
    queueFor(selection, (entry) => ({
      kind: "remove",
      part: entry.part.name,
      from: snapshotOf(entry),
    }));
    setSelection(new Set());
  };
  const pending = queue.filter((entry) => entry.status === "pending");
  const apply = () => {
    if (pending.length === 0) return;
    props.onApply(applyPrompt(file, pending));
    sentAgainst.current = scene;
    store.markSent(file);
  };
  const fit = () => {
    if (scene !== null) setView(fitView({ scene, width: size.width, height: size.height }));
  };

  const pointOf = (event: { clientX: number; clientY: number }): Point => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const partAt = (screen: Point): string | null => {
    if (view === null) return null;
    const world = toWorld(view, screen);
    const margin = 4 / view.zoom;
    for (let index = placed.length - 1; index >= 0; index -= 1) {
      const entry = placed[index]!;
      if (hitsPart({ placed: entry, point: world, margin })) return entry.part.name;
    }
    return null;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (view === null) return;
    containerRef.current?.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    const screen = pointOf(event);
    if (event.button === 1 || tool === "hand" || spaceHeld) {
      setGesture({ kind: "pan", start: screen, view });
      return;
    }
    if (tool === "note") {
      setDraftNote({ at: toWorld(view, screen), text: "" });
      setTool("move");
      return;
    }
    const hit = partAt(screen);
    if (hit === null) {
      if (!event.shiftKey) setSelection(new Set());
      const world = toWorld(view, screen);
      setGesture({ kind: "marquee", a: world, b: world, additive: event.shiftKey });
      return;
    }
    let next = selection;
    if (event.shiftKey) {
      const toggled = new Set(selection);
      if (toggled.has(hit)) toggled.delete(hit);
      else toggled.add(hit);
      next = toggled;
    } else if (!selection.has(hit)) {
      next = new Set([hit]);
    }
    setSelection(next);
    if (next.has(hit)) {
      setGesture({
        kind: "drag",
        start: toWorld(view, screen),
        names: next,
        delta: { x: 0, y: 0 },
        free: event.altKey,
      });
    }
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (view === null) return;
    const screen = pointOf(event);
    if (gesture === null) {
      setHover(tool === "move" && !spaceHeld ? partAt(screen) : null);
      return;
    }
    if (gesture.kind === "pan") {
      setView({
        ...gesture.view,
        panX: gesture.view.panX + screen.x - gesture.start.x,
        panY: gesture.view.panY + screen.y - gesture.start.y,
      });
    } else if (gesture.kind === "drag") {
      const world = toWorld(view, screen);
      const raw = { x: world.x - gesture.start.x, y: world.y - gesture.start.y };
      const free = event.altKey;
      setGesture({
        ...gesture,
        free,
        delta: free ? raw : { x: snap(raw.x, SNAP_MM), y: snap(raw.y, SNAP_MM) },
      });
    } else {
      setGesture({ ...gesture, b: toWorld(view, screen) });
    }
  };

  const onPointerUp = () => {
    if (gesture?.kind === "drag" && (gesture.delta.x !== 0 || gesture.delta.y !== 0)) {
      // The parts are drawn at base + delta until the instruction replaces the drag.
      queueFor(gesture.names, (entry) => ({
        kind: "move",
        part: entry.part.name,
        from: snapshotOf(entry),
        to: { x: snap(entry.center.x, 0.01), y: snap(entry.center.y, 0.01) },
      }));
    } else if (gesture?.kind === "marquee") {
      const minX = Math.min(gesture.a.x, gesture.b.x);
      const maxX = Math.max(gesture.a.x, gesture.b.x);
      const minY = Math.min(gesture.a.y, gesture.b.y);
      const maxY = Math.max(gesture.a.y, gesture.b.y);
      if (maxX - minX > 0 || maxY - minY > 0) {
        const inside = placed
          .filter((entry) =>
            partCorners(entry).some(
              (c) => c.x >= minX && c.x <= maxX && c.y >= minY && c.y <= maxY,
            ),
          )
          .map((entry) => entry.part.name);
        setSelection(new Set([...(gesture.additive ? selection : []), ...inside]));
      }
    }
    setGesture(null);
  };

  const onWheel = useEffectEvent((event: WheelEvent) => {
    event.preventDefault();
    const canvas = canvasRef.current;
    if (view === null || !canvas) return;
    if (event.ctrlKey || event.metaKey) {
      const rect = canvas.getBoundingClientRect();
      const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const zoom = clamp({
        amount: view.zoom * Math.exp(-event.deltaY * 0.01),
        min: MIN_ZOOM,
        max: MAX_ZOOM,
      });
      const world = toWorld(view, at);
      setView({ zoom, panX: at.x - world.x * zoom, panY: at.y + world.y * zoom });
      return;
    }
    setView({ ...view, panX: view.panX - event.deltaX, panY: view.panY - event.deltaY });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- wheel zoom and pan need a non-passive listener to stop the page scrolling
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const listening = new AbortController();
    canvas.addEventListener("wheel", (event) => onWheel(event), {
      passive: false,
      signal: listening.signal,
    });
    return () => listening.abort();
  }, []);

  const onKeyDown = (event: React.KeyboardEvent) => {
    if ((event.target as HTMLElement).closest("input, textarea")) return;
    const mod = event.metaKey || event.ctrlKey;
    if (mod && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) store.redo(file);
      else store.undo(file);
      return;
    }
    if (mod && event.key === "Enter") {
      event.preventDefault();
      apply();
      return;
    }
    if (mod) return;
    const nudge = event.shiftKey ? BIG_NUDGE_MM : NUDGE_MM;
    switch (event.key) {
      case " ":
        event.preventDefault();
        setSpaceHeld(true);
        return;
      case "v":
        setTool("move");
        return;
      case "h":
        setTool("hand");
        return;
      case "c":
        setTool("note");
        return;
      case "r":
        rotateSelection();
        return;
      case "f":
        flipSelection();
        return;
      case "Delete":
      case "Backspace":
        removeSelection();
        return;
      case "Escape":
        setSelection(new Set());
        setDraftNote(null);
        return;
      case "!":
        fit();
        return;
      case "ArrowLeft":
        event.preventDefault();
        moveBy(selection, { x: -nudge, y: 0 });
        return;
      case "ArrowRight":
        event.preventDefault();
        moveBy(selection, { x: nudge, y: 0 });
        return;
      case "ArrowUp":
        event.preventDefault();
        moveBy(selection, { x: 0, y: nudge });
        return;
      case "ArrowDown":
        event.preventDefault();
        moveBy(selection, { x: 0, y: -nudge });
        return;
    }
  };

  const selected = selection.size === 1 ? byName.get([...selection][0]!) : undefined;
  const cursor =
    gesture?.kind === "pan"
      ? "grabbing"
      : tool === "hand" || spaceHeld
        ? "grab"
        : tool === "note"
          ? "crosshair"
          : hover
            ? "move"
            : "default";
  const draftNoteScreen =
    draftNote !== null && view !== null
      ? { x: draftNote.at.x * view.zoom + view.panX, y: -draftNote.at.y * view.zoom + view.panY }
      : null;

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      className="absolute inset-0 overflow-hidden outline-none select-none"
      onKeyDown={onKeyDown}
      onKeyUp={(event) => {
        if (event.key === " ") setSpaceHeld(false);
      }}
      data-pcb-canvas
    >
      <canvas
        ref={canvasRef}
        className="absolute inset-0 size-full touch-none"
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
      />
      {scene === null ? (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="rounded-md bg-popover px-3 py-1.5 text-2xs text-muted-foreground shadow-sm">
            {props.status ?? "Waiting for the board to render…"}
          </span>
        </div>
      ) : null}

      {scene !== null ? (
        <>
          {size.width >= NARROW_WIDTH ? (
            <LayersPanel
              placed={placed}
              selection={selection}
              onSelect={(name, additive) =>
                setSelection((current) => {
                  if (!additive) return new Set([name]);
                  const next = new Set(current);
                  if (next.has(name)) next.delete(name);
                  else next.add(name);
                  return next;
                })
              }
              onHover={setHover}
            />
          ) : null}
          <DesignPanel
            selected={selected}
            selectionCount={selection.size}
            queue={queue}
            pendingCount={pending.length}
            onMoveTo={(name, to) => {
              const entry = byName.get(name);
              if (entry) moveBy([name], { x: to.x - entry.center.x, y: to.y - entry.center.y });
            }}
            onRotateTo={(name, to) =>
              queueFor([name], (entry) => ({
                kind: "rotate",
                part: name,
                from: snapshotOf(entry),
                to: normalizeRotation(to),
              }))
            }
            onFlip={flipSelection}
            onDiscard={(id) => store.discard(file, id)}
            onClearDone={() => store.clearDone(file)}
            onApply={apply}
            onSelectPart={(name) => setSelection(new Set([name]))}
          />
          <Toolbar
            tool={spaceHeld ? "hand" : tool}
            onTool={setTool}
            hasSelection={selection.size > 0}
            onRotate={rotateSelection}
            onFlip={flipSelection}
            onRemove={removeSelection}
            onUndo={() => store.undo(file)}
            onFit={fit}
            zoom={view?.zoom ?? 0}
          />
        </>
      ) : null}

      {draftNote !== null && draftNoteScreen !== null ? (
        <div
          className="absolute z-20 w-56 rounded-md border border-warning bg-popover p-2 text-popover-foreground shadow-lg"
          style={{ left: draftNoteScreen.x + 8, top: draftNoteScreen.y - 12 }}
        >
          <textarea
            autoFocus
            rows={3}
            placeholder="Tell the AI what this spot needs…"
            className="w-full resize-none bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            value={draftNote.text}
            onChange={(event) => setDraftNote({ ...draftNote, text: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === "Escape") setDraftNote(null);
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (draftNote.text.trim()) {
                  store.add(file, [
                    { kind: "note", at: draftNote.at, text: draftNote.text.trim() },
                  ]);
                }
                setDraftNote(null);
                containerRef.current?.focus();
              }
            }}
          />
          <div className="text-3xs text-muted-foreground">Enter to add · Esc to cancel</div>
        </div>
      ) : null}
    </div>
  );
}
