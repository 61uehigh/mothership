import { describe, expect, it } from "vitest";
import { parseAgyModels } from "@/features/sessions/server/geminiCli";

describe("parseAgyModels", () => {
  it("lists each model once, without the thinking level it is printed with, skipping other lines", () => {
    const output = [
      "Fetching available models...",
      "gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)",
      "gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)",
      "gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)",
      "gemini-3.8-flash-medium       Gemini 3.8 Flash (Medium)",
      "gemini-pro-orchestrator       Orchestrator (Carbon)",
      "",
    ].join("\n");
    expect(parseAgyModels(output)).toEqual([
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
      { id: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)" },
    ]);
  });
});
