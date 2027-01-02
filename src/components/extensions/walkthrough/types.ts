import type { ExtensionLocale } from "@/lib/extensions/manifest";

/** Guide text is written in every language the app ships, so a missing one is a type error. */
export type GuideText = Record<ExtensionLocale, string>;

export type WalkthroughStep = {
  id: string;
  title: GuideText;
  /** One or two sentences. They must make sense without the highlight too: the element may not be there. */
  body: GuideText;
  /** The extension view this step is about. The guide opens it first. */
  view?: string;
  /**
   * CSS selector of the element to point at, normally `[data-tour="…"]`. The first visible match is used.
   * Without one, or while nothing matches, the card sits in the corner and points at nothing.
   */
  anchor?: string;
};

export type WalkthroughGuide = {
  /** Raise it only when the guide changed enough to offer it again to someone who has seen it. */
  version: number;
  /** The line shown next to "Show me around". */
  offer: GuideText;
  steps: readonly WalkthroughStep[];
};
