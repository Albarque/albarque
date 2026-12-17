import { describe, expect, it } from "vitest";
import type { DiscoveryOption, DiscoverySource } from "@/lib/discovery";
import { availableSources, presetSources, sameSources, watchMode, watchModes, watchPresets } from "./discovery-watch-presets";

const offered = (...sources: DiscoverySource[]): DiscoveryOption[] => sources.map(source => ({ source }));
const plain = { history: false, revisits: false };

describe("watch presets", () => {
  it("keeps only offered sources in preset order", () => {
    const options = offered("file", "email", "calendar", "plan", "extension:habits");
    expect(availableSources(["calendar", "task", "plan"], options)).toEqual(["calendar", "plan"]);
    expect(watchPresets(options)).toEqual({ recommended: ["calendar", "plan"], all: ["calendar", "plan", "email", "file"] });
    expect(watchPresets([])).toEqual({ recommended: [], all: [] });
  });

  it("selects each mode's sources", () => {
    const presets = watchPresets(offered("calendar", "task", "plan", "email", "note", "memory", "file"));
    expect(watchModes).toEqual(["off", "recommended", "all"]);
    expect(watchModes.map(mode => presetSources(mode, presets))).toEqual([
      [], ["calendar", "task", "plan"], ["calendar", "task", "plan", "email", "note", "memory", "file"],
    ]);
  });

  it("compares sources in any order", () => {
    expect(sameSources(["plan", "calendar"], ["calendar", "plan"])).toBe(true);
    expect(sameSources(["plan"], ["calendar", "plan"])).toBe(false);
  });
});

describe("watchMode", () => {
  const presets = watchPresets(offered("calendar", "task", "plan", "email", "note", "memory", "file", "extension:habits"));

  it("names the matching preset regardless of order", () => {
    expect(watchMode([], presets, plain)).toBe("off");
    expect(watchMode(["plan", "task", "calendar"], presets, plain)).toBe("recommended");
    expect(watchMode([...presets.all].reverse(), presets, plain)).toBe("all");
    expect(watchMode(["calendar", "extension:habits"], presets, plain)).toBe("custom");
  });

  it("treats earlier suggestions or revisits as custom, but not when nothing is chosen", () => {
    expect(watchMode(presets.recommended, presets, { history: true, revisits: false })).toBe("custom");
    expect(watchMode(presets.recommended, presets, { history: false, revisits: true })).toBe("custom");
    expect(watchMode([], presets, { history: true, revisits: true })).toBe("off");
  });

  it("prefers recommended when both presets offer the same sources", () => {
    const narrow = watchPresets(offered("calendar", "task"));
    expect(watchMode(["calendar", "task"], narrow, plain)).toBe("recommended");
  });

  it("matches only the presets it is given", () => {
    expect(watchMode(presets.all, { recommended: presets.recommended }, plain)).toBe("custom");
    expect(watchMode(presets.recommended, { recommended: presets.recommended }, plain)).toBe("recommended");
  });
});
