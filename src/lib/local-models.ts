export type Runtime = "ollama" | "lmstudio";
export type Candidate = { provider: Runtime; model: string; mb: number; installed: boolean };
export type Inventory = { platform: "windows" | "mac" | "linux"; ram: number; budgetMB: number; ollama: boolean; lmstudio: boolean; choices: Candidate[] };
// Both Ollama and the settings route stream one JSON object per line.
export async function* progressLines(response: Response) {
  if (!response.ok || !response.body) throw new Error("Unavailable");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      pending += value ?? "";
      const lines = pending.split("\n");
      pending = done ? "" : lines.pop()!;
      if (pending.length > 65536) throw new Error("Invalid progress");
      for (const line of lines) {
        if (line.length > 65536) throw new Error("Invalid progress");
        if (line.trim()) yield JSON.parse(line);
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
