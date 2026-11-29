/**
 * tscircuit desktop: the Canvas view of the Circuit tab. It draws the circuit the viewer
 * frame last rendered, or the build it was given, and asks again after every run.
 */
import { type RefObject, useEffect, useState } from "react";

import { isCircuitJsonPath } from "../circuitSurface";
import { requestFromViewer } from "../orderRequest";
import { PcbCanvas } from "./PcbCanvas";
import { type PcbScene, sceneFromCircuitJson } from "./pcbScene";

const CIRCUIT_REQUEST_TIMEOUT_MS = 15_000;

type Loaded =
  | { readonly status: "waiting" }
  | { readonly status: "ready"; readonly scene: PcbScene }
  | { readonly status: "failed"; readonly message: string };

function parseBuild(text: string): PcbScene | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? sceneFromCircuitJson(parsed) : null;
  } catch {
    return null;
  }
}

export function CanvasPane(props: {
  readonly file: string;
  /** What the viewer was given: a file to run, or a build's Circuit JSON. */
  readonly files: {
    readonly fsMap: Readonly<Record<string, string>>;
    readonly mainComponentPath: string;
  } | null;
  readonly completedRuns: number;
  readonly running: boolean;
  readonly executionError: string | null;
  readonly frameRef: RefObject<HTMLIFrameElement | null>;
  readonly targetOrigin: string;
  readonly onApply: (prompt: string) => void;
}) {
  const { files, completedRuns, frameRef, targetOrigin } = props;
  const build =
    files !== null && isCircuitJsonPath(files.mainComponentPath)
      ? (files.fsMap[files.mainComponentPath] ?? null)
      : null;
  const [fromViewer, setFromViewer] = useState<Loaded>({ status: "waiting" });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the viewer frame, an external system, for the circuit after each run ends
  useEffect(() => {
    if (build !== null || completedRuns === 0) return;
    const viewer = frameRef.current?.contentWindow;
    if (!viewer) return;
    let cancelled = false;
    requestFromViewer({
      viewer,
      targetOrigin,
      request: { kind: "circuit_json", projectName: "circuit", circuitJsonText: null },
      timeoutMs: CIRCUIT_REQUEST_TIMEOUT_MS,
    }).then(
      (payload) => {
        if (cancelled) return;
        const circuitJson = payload.circuit_json;
        setFromViewer(
          Array.isArray(circuitJson)
            ? { status: "ready", scene: sceneFromCircuitJson(circuitJson) }
            : { status: "failed", message: "The viewer sent no circuit." },
        );
      },
      (error: unknown) => {
        if (cancelled) return;
        setFromViewer({
          status: "failed",
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [build, completedRuns, frameRef, targetOrigin]);

  const [parsedBuild, setParsedBuild] = useState<{ text: string; scene: PcbScene | null } | null>(
    null,
  );
  // Parsing a build of megabytes once per text, not once per render.
  const buildScene =
    build === null ? null : parsedBuild?.text === build ? parsedBuild.scene : undefined;
  if (build !== null && buildScene === undefined) {
    setParsedBuild({ text: build, scene: parseBuild(build) });
  }

  const scene =
    build !== null ? (buildScene ?? null) : fromViewer.status === "ready" ? fromViewer.scene : null;
  const status =
    props.executionError !== null
      ? "This file didn't run, so there is no board to arrange. See its errors."
      : fromViewer.status === "failed" && build === null
        ? fromViewer.message
        : props.running || completedRuns === 0
          ? "Rendering the board…"
          : null;

  return (
    <div className="absolute inset-0">
      <PcbCanvas file={props.file} scene={scene} status={status} onApply={props.onApply} />
    </div>
  );
}
