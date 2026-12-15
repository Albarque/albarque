export type GoogleCalendarColorOption = {
  id: string;
  name: string;
  background: string;
  foreground: string;
};
// Google Calendar's current built-in event palette. The existing 1–11 IDs are
// intentionally kept stable so previously saved Albarque events continue to
// use the same Google colour when they sync.
export const DEFAULT_GOOGLE_EVENT_COLORS: GoogleCalendarColorOption[] = [
  { id: "12", name: "Radicchio", background: "#ad1457", foreground: "#ffffff" },
  { id: "13", name: "Cherry Blossom", background: "#d81b60", foreground: "#ffffff" },
  { id: "4", name: "Flamingo", background: "#e67c73", foreground: "#1f1f1f" },
  { id: "11", name: "Tomato", background: "#d50000", foreground: "#ffffff" },
  { id: "6", name: "Tangerine", background: "#f4511e", foreground: "#1f1f1f" },
  { id: "14", name: "Pumpkin", background: "#ef6c00", foreground: "#1f1f1f" },
  { id: "15", name: "Mango", background: "#f09300", foreground: "#1f1f1f" },
  { id: "5", name: "Banana", background: "#f6bf26", foreground: "#1f1f1f" },
  { id: "16", name: "Citron", background: "#e4c441", foreground: "#1f1f1f" },
  { id: "17", name: "Avocado", background: "#c0ca33", foreground: "#1f1f1f" },
  { id: "18", name: "Pistachio", background: "#7cb342", foreground: "#1f1f1f" },
  { id: "10", name: "Basil", background: "#0b8043", foreground: "#ffffff" },
  { id: "2", name: "Sage", background: "#33b679", foreground: "#1f1f1f" },
  { id: "19", name: "Eucalyptus", background: "#009688", foreground: "#ffffff" },
  { id: "7", name: "Peacock", background: "#039be5", foreground: "#1f1f1f" },
  { id: "20", name: "Cobalt", background: "#4285f4", foreground: "#ffffff" },
  { id: "1", name: "Lavender", background: "#7986cb", foreground: "#ffffff" },
  { id: "9", name: "Blueberry", background: "#3f51b5", foreground: "#ffffff" },
  { id: "21", name: "Wisteria", background: "#b39ddb", foreground: "#1f1f1f" },
  { id: "22", name: "Amethyst", background: "#9e69af", foreground: "#ffffff" },
  { id: "3", name: "Grape", background: "#8e24aa", foreground: "#ffffff" },
  { id: "23", name: "Cocoa", background: "#795548", foreground: "#ffffff" },
  { id: "8", name: "Graphite", background: "#616161", foreground: "#ffffff" },
  { id: "24", name: "Birch", background: "#a79b8e", foreground: "#1f1f1f" }
];
export function googleEventColor(colorId: string | undefined, colors = DEFAULT_GOOGLE_EVENT_COLORS) {
  return colors.find((color) => color.id === colorId)?.background ?? "#4285f4";
}
export function googleEventColorOptions(overrides?: Record<string, { background?: string; foreground?: string }>) {
  return DEFAULT_GOOGLE_EVENT_COLORS.map((color) => {
    const override = overrides?.[color.id];
    return {
      ...color,
      background: validGoogleColor(override?.background) ? override.background : color.background,
      foreground: validGoogleColor(override?.foreground) ? override.foreground : color.foreground
    };
  });
}
export function validGoogleColor(value: string | undefined): value is string {
  return Boolean(value && /^#[0-9a-f]{6}$/i.test(value));
}
