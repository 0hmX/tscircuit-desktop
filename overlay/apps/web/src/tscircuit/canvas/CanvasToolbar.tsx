/** tscircuit desktop: the PCB canvas's floating toolbar. */
import {
  FlipHorizontal2Icon,
  HandIcon,
  MaximizeIcon,
  MessageSquarePlusIcon,
  MousePointer2Icon,
  RotateCwIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";

import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { cn } from "~/lib/utils";

import { PANEL } from "./CanvasPanels";
import type { CanvasTool } from "./canvasTypes";

function ToolButton(props: {
  readonly label: string;
  readonly shortcut: string;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={props.label}
            aria-pressed={props.active}
            disabled={props.disabled}
            className={cn(
              "flex size-8 items-center justify-center rounded-md disabled:opacity-30",
              props.active ? "bg-info text-info-foreground" : "hover:bg-accent",
            )}
            onClick={props.onClick}
          >
            {props.children}
          </button>
        }
      />
      <TooltipPopup side="top">
        {props.label} <span className="text-muted-foreground">{props.shortcut}</span>
      </TooltipPopup>
    </Tooltip>
  );
}

export function Toolbar(props: {
  readonly tool: CanvasTool;
  readonly onTool: (tool: CanvasTool) => void;
  readonly hasSelection: boolean;
  readonly onRotate: () => void;
  readonly onFlip: () => void;
  readonly onRemove: () => void;
  readonly onUndo: () => void;
  readonly onFit: () => void;
  readonly zoom: number;
}) {
  const icon = "size-4";
  return (
    <div
      className={cn(
        PANEL,
        "bottom-3 left-1/2 h-11 -translate-x-1/2 flex-row items-center gap-0.5 px-1.5",
      )}
      data-pcb-toolbar
    >
      <ToolButton
        label="Move"
        shortcut="V"
        active={props.tool === "move"}
        onClick={() => props.onTool("move")}
      >
        <MousePointer2Icon className={icon} />
      </ToolButton>
      <ToolButton
        label="Hand"
        shortcut="H"
        active={props.tool === "hand"}
        onClick={() => props.onTool("hand")}
      >
        <HandIcon className={icon} />
      </ToolButton>
      <ToolButton
        label="Note for AI"
        shortcut="C"
        active={props.tool === "note"}
        onClick={() => props.onTool("note")}
      >
        <MessageSquarePlusIcon className={icon} />
      </ToolButton>
      <span className="mx-1 h-5 w-px bg-border" />
      <ToolButton
        label="Rotate 90°"
        shortcut="R"
        disabled={!props.hasSelection}
        onClick={props.onRotate}
      >
        <RotateCwIcon className={icon} />
      </ToolButton>
      <ToolButton
        label="Flip side"
        shortcut="F"
        disabled={!props.hasSelection}
        onClick={props.onFlip}
      >
        <FlipHorizontal2Icon className={icon} />
      </ToolButton>
      <ToolButton
        label="Remove"
        shortcut="⌫"
        disabled={!props.hasSelection}
        onClick={props.onRemove}
      >
        <Trash2Icon className={icon} />
      </ToolButton>
      <span className="mx-1 h-5 w-px bg-border" />
      <ToolButton label="Undo" shortcut="⌘Z" onClick={props.onUndo}>
        <Undo2Icon className={icon} />
      </ToolButton>
      <ToolButton label="Zoom to fit" shortcut="⇧1" onClick={props.onFit}>
        <MaximizeIcon className={icon} />
      </ToolButton>
      <span className="w-12 text-center tabular-nums text-muted-foreground">
        {Math.round(props.zoom * 10)}%
      </span>
    </div>
  );
}
