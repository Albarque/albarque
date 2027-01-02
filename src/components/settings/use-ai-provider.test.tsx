import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import messages from "../../../messages/en.json";
import { AiProviderSettings } from "./AiProviderSettings";

const providers = ["openai", "google"].map(id => ({ id, name: id === "openai" ? "OpenAI" : "Google", baseUrl: `https://${id}.example/v1`, local: false, modelCount: 1 }));
let status: () => Response;
/** Lists of models that haven't arrived, by provider. */
let slow: string[];
beforeEach(() => {
  status = () => Response.json({ configured: false });
  slow = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const id = new URL(url, "http://localhost").searchParams.get("provider");
    if (id) {
      if (slow.includes(id)) await new Promise(() => {});
      return Response.json({ models: [{ id: `${id}-small`, name: `${id} small`, toolCall: true }], recommended: `${id}-small`, training: { policy: "none" } });
    }
    if (url.endsWith("/catalog")) return Response.json({ providers });
    return init?.method === "DELETE" ? Response.json({ configured: false }) : status();
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const open = () => render(<NextIntlClientProvider locale="en" messages={messages}><AiProviderSettings /></NextIntlClientProvider>);
function choose(name: string) {
  const field = screen.getByRole("combobox", { name: "Provider" });
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: name } });
  fireEvent.click(screen.getByRole("option", { name }));
}
const model = () => screen.getByLabelText(/^Model/);

it("keeps the card and the reason when the settings couldn't be loaded and another provider is chosen", async () => {
  status = () => new Response(null, { status: 500 });
  open();
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your AI provider settings.");
  choose("Other address (OpenAI-compatible)");
  expect(screen.getByLabelText(/^Address/)).toBeVisible();
  expect(screen.getByRole("alert")).toHaveTextContent("Could not load your AI provider settings.");
});

it("fills in the recommended model again on the way back to a provider whose models are loaded", async () => {
  slow = ["google"];
  open();
  await waitFor(() => expect(model()).toHaveValue("openai-small"));
  choose("Google");
  expect(model()).toHaveValue("");
  choose("OpenAI");
  await waitFor(() => expect(model()).toHaveValue("openai-small"));
});

it("starts over on the recommended model after the provider is removed, and leaves an emptied field alone", async () => {
  status = () => Response.json({ configured: true, provider: "openai", providerName: "OpenAI", baseUrl: "https://openai.example/v1", model: "other", toolCall: true, keyHint: "1234", health: "healthy", checkedAt: null, errorCode: null });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  open();
  await screen.findByText("openai small", { selector: "strong" });
  expect(model()).toHaveValue("other");
  fireEvent.change(model(), { target: { value: "" } });
  expect(model()).toHaveValue("");
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await screen.findByText(/No AI provider yet/);
  await waitFor(() => expect(model()).toHaveValue("openai-small"));
});
