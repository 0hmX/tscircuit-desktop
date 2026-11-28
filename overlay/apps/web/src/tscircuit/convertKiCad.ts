import { kiCadExtension } from "@t3tools/shared/kicad";
import {
  KicadFootprintToCircuitJsonConverter,
  KicadSymbolToCircuitJsonConverter,
  KicadToCircuitJsonConverter,
} from "kicad-to-circuit-json";

export interface KiCadInput {
  readonly path: string;
  readonly files: Record<string, string>;
}

export function convertKiCad({ path, files }: KiCadInput): string {
  const extension = kiCadExtension(path);
  if (extension === "kicad_pro" && Object.keys(files).length === 1) {
    throw new Error(
      "Open a board or schematic, or place it beside this project with the same base name.",
    );
  }
  const converter =
    extension === "kicad_mod"
      ? new KicadFootprintToCircuitJsonConverter()
      : extension === "kicad_sym"
        ? new KicadSymbolToCircuitJsonConverter()
        : new KicadToCircuitJsonConverter();
  for (const [name, content] of Object.entries(files)) {
    // The converter selects its parser by a case-sensitive suffix.
    converter.addFile(name.toLowerCase(), content);
  }
  converter.runUntilFinished();
  return JSON.stringify(converter.getOutput());
}
