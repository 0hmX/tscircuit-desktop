/** tscircuit desktop: the PCB canvas's floating Layers and Design panels, styled after Figma's. */
import { BotIcon, FlipHorizontal2Icon, XIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "~/lib/utils";

import { describeInstruction, type Instruction, type InstructionStatus } from "./instructions";
import type { PlacedPart } from "./pcbGeometry";
import type { Point } from "./pcbScene";

export const PANEL =
  "absolute z-10 flex flex-col rounded-xl border border-border bg-popover text-2xs text-popover-foreground shadow-lg";

function PanelHeader(props: {
  readonly children: React.ReactNode;
  readonly action?: React.ReactNode;
}) {
  return (
    <div className="flex h-9 shrink-0 items-center justify-between border-b border-border px-3 font-semibold">
      <span>{props.children}</span>
      {props.action}
    </div>
  );
}

export function LayersPanel(props: {
  readonly placed: ReadonlyArray<PlacedPart>;
  readonly selection: ReadonlySet<string>;
  readonly onSelect: (name: string, additive: boolean) => void;
  readonly onHover: (name: string | null) => void;
}) {
  const parts = [...props.placed].sort((a, b) =>
    a.part.name.localeCompare(b.part.name, undefined, { numeric: true }),
  );
  return (
    <div className={cn(PANEL, "top-3 bottom-16 left-3 w-52")} data-pcb-layers>
      <PanelHeader>Layers</PanelHeader>
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {parts.map((entry) => {
          const name = entry.part.name;
          const selected = props.selection.has(name);
          return (
            <button
              key={entry.part.id}
              type="button"
              className={cn(
                "flex h-7 w-full items-center gap-2 px-3 text-left",
                selected ? "bg-info/15" : "hover:bg-accent",
              )}
              onClick={(event) => props.onSelect(name, event.shiftKey || event.metaKey)}
              onMouseEnter={() => props.onHover(name)}
              onMouseLeave={() => props.onHover(null)}
            >
              <span
                className={cn(
                  "size-2 shrink-0 rounded-xs",
                  entry.layer === "top" ? "bg-destructive" : "bg-info",
                )}
              />
              <span
                className={cn("truncate font-medium", entry.removed && "line-through opacity-50")}
              >
                {name}
              </span>
              <span className="ml-auto truncate text-muted-foreground">
                {entry.part.footprint ?? ""}
              </span>
              {entry.changed || entry.removed ? (
                <span className="size-1.5 shrink-0 rounded-full bg-info" />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function NumberField(props: {
  readonly label: string;
  readonly current: number;
  readonly suffix?: string;
  readonly onCommit: (typed: number) => void;
}) {
  const shown = String(Math.round(props.current * 100) / 100);
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const typed = Number.parseFloat(draft);
    if (Number.isFinite(typed) && typed !== props.current) props.onCommit(typed);
    setDraft(null);
  };
  return (
    <label className="flex h-7 items-center gap-1.5 rounded-sm border border-transparent bg-muted px-2 focus-within:border-ring hover:border-border">
      <span className="w-3 text-muted-foreground">{props.label}</span>
      <input
        className="w-full min-w-0 bg-transparent outline-none"
        value={draft ?? shown}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          if (event.key === "Escape") setDraft(null);
        }}
      />
      {props.suffix ? <span className="text-muted-foreground">{props.suffix}</span> : null}
    </label>
  );
}

const STATUS: Record<InstructionStatus, { label: string; className: string }> = {
  pending: { label: "Pending", className: "bg-info/15 text-info" },
  sent: { label: "With AI", className: "bg-warning/15 text-warning" },
  applied: { label: "Applied", className: "bg-success/15 text-success" },
  drifted: { label: "Drifted", className: "bg-destructive/15 text-destructive" },
  ignored: { label: "Not applied", className: "bg-muted text-muted-foreground" },
};

export function DesignPanel(props: {
  readonly selected: PlacedPart | undefined;
  readonly selectionCount: number;
  readonly queue: ReadonlyArray<Instruction>;
  readonly pendingCount: number;
  readonly onMoveTo: (name: string, to: Point) => void;
  readonly onRotateTo: (name: string, to: number) => void;
  readonly onFlip: () => void;
  readonly onDiscard: (id: string) => void;
  readonly onClearDone: () => void;
  readonly onApply: () => void;
  readonly onSelectPart: (name: string) => void;
}) {
  const { selected } = props;
  const done = props.queue.some((entry) => entry.status !== "pending" && entry.status !== "sent");
  return (
    <div className={cn(PANEL, "top-3 right-3 bottom-16 w-64")} data-pcb-design>
      <PanelHeader>Design</PanelHeader>
      <div className="shrink-0 border-b border-border p-3">
        {selected ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between">
              <span className="font-semibold">{selected.part.name}</span>
              <span className="text-muted-foreground">{selected.part.footprint ?? "part"}</span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <NumberField
                label="X"
                current={selected.center.x}
                suffix="mm"
                onCommit={(x) => props.onMoveTo(selected.part.name, { x, y: selected.center.y })}
              />
              <NumberField
                label="Y"
                current={selected.center.y}
                suffix="mm"
                onCommit={(y) => props.onMoveTo(selected.part.name, { x: selected.center.x, y })}
              />
              <NumberField
                label="↻"
                current={selected.rotation}
                suffix="°"
                onCommit={(r) => props.onRotateTo(selected.part.name, r)}
              />
              <button
                type="button"
                className="flex h-7 items-center justify-between rounded-sm bg-muted px-2 hover:bg-accent"
                onClick={props.onFlip}
              >
                <span className="capitalize">{selected.layer}</span>
                <FlipHorizontal2Icon className="size-3 text-muted-foreground" />
              </button>
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground">
            {props.selectionCount > 1
              ? `${props.selectionCount} parts selected. Drag to move them together.`
              : "Select a part to see where it is. Drag parts to queue moves for the AI."}
          </p>
        )}
      </div>
      <PanelHeader
        action={
          done ? (
            <button
              type="button"
              className="font-normal text-muted-foreground hover:text-popover-foreground"
              onClick={props.onClearDone}
            >
              Clear done
            </button>
          ) : null
        }
      >
        Changes{props.queue.length > 0 ? ` (${props.queue.length})` : ""}
      </PanelHeader>
      <div className="min-h-0 flex-1 overflow-y-auto py-1" data-pcb-queue>
        {props.queue.length === 0 ? (
          <p className="px-3 py-2 text-muted-foreground">
            Nothing queued. Move, rotate (R), flip (F) or delete parts, or drop a note (C).
          </p>
        ) : (
          props.queue.map((entry) => (
            <div
              key={entry.id}
              className="group flex items-start gap-2 px-3 py-1.5 hover:bg-accent"
            >
              <button
                type="button"
                className="min-w-0 flex-1 text-left leading-4"
                onClick={() => {
                  if (entry.kind !== "note") props.onSelectPart(entry.part);
                }}
              >
                {describeInstruction(entry)}
              </button>
              <span
                className={cn(
                  "shrink-0 rounded px-1.5 py-0.5 text-3xs font-medium",
                  STATUS[entry.status].className,
                )}
              >
                {STATUS[entry.status].label}
              </span>
              {entry.status === "pending" ? (
                <button
                  type="button"
                  aria-label="Discard"
                  className="invisible shrink-0 text-muted-foreground group-hover:visible hover:text-popover-foreground"
                  onClick={() => props.onDiscard(entry.id)}
                >
                  <XIcon className="size-3.5" />
                </button>
              ) : null}
            </div>
          ))
        )}
      </div>
      <div className="shrink-0 border-t border-border p-3">
        <button
          type="button"
          disabled={props.pendingCount === 0}
          className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-info font-semibold text-info-foreground hover:bg-info/90 disabled:cursor-not-allowed disabled:opacity-40"
          onClick={props.onApply}
          data-pcb-apply
        >
          <BotIcon className="size-3.5" />
          Apply {props.pendingCount > 0 ? props.pendingCount : ""} with AI
          <span className="ml-1 font-normal opacity-70">⌘↵</span>
        </button>
      </div>
    </div>
  );
}
