import { checkFormula } from "./formula";
import { EXPENSE_BOOK } from "./bills";
import { EXPENSE_SCREENS, type ExpenseScreen } from "./expense-book";
export const EXTENSION_LOCALES = ["en", "zh-CN", "ja"] as const;
export type ExtensionLocale = (typeof EXTENSION_LOCALES)[number];
/** A string in each language; English is required and is the fallback. */
export type Localized = { en: string } & Partial<Record<ExtensionLocale, string>>;
export type ExtensionTier = "official" | "verified" | "community";
/**
 * What an extension may use. `mail.match` lets Albarque read mail from senders
 * the user lists in the extension and turn it into records; the extension never
 * sees the mail itself. `media` lets it keep photos and drawings the user adds,
 * as files in Albarque's data folder. The rest of the design's list (files.import,
 * workspace.*, network) comes later.
 */
export const EXTENSION_PERMISSIONS = ["ai", "ai.vision", "chat.attachments", "notifications", "mail.match", "media", "workspace.propose", "maps", "context.read"] as const;
export type ExtensionPermission = (typeof EXTENSION_PERMISSIONS)[number];
/**
 * `richtext` is a block document (paragraphs, headings, lists, checklists, quotes) kept as JSON text;
 * `media` holds up to 12 photos or drawings, as ids of files the host keeps. Both are shown and
 * edited only by the host's composer, never by a form or a model tool.
 */
export type FieldType = "number" | "integer" | "string" | "text" | "boolean" | "date" | "datetime" | "enum" | "richtext" | "media";
export type ExtensionField = {
  name: string;
  type: FieldType;
  label: Localized;
  required?: boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  unit?: string;
  options?: string[];
  optionLabels?: Record<string, Localized>;
  /** A short emoji for each option, such as a mood face. The first option is the best on a scale. */
  optionIcons?: Record<string, string>;
  /** Shown to the model in tool schemas. */
  description?: string;
  /**
   * The user can add options to this enum and rename or hide any option, kept as records of
   * `collection` (fields key, name, hidden). The host folds them in when it opens the extension.
   * When an added option is deleted, records using it move to `fallback`, a built-in option.
   */
  custom?: { collection: string; fallback?: string };
  /** Set by the host, never in a manifest: options still valid for old records but not offered. */
  hiddenOptions?: string[];
  /**
   * A short text field whose values should be reused rather than reinvented (tags). Values are
   * tidied on save (trimmed, lower case, matched to a value already in use) and the model sees the
   * ones in use.
   */
  vocabulary?: boolean;
  /** Set by the host, never in a manifest: the vocabulary values in use, most used first. */
  used?: string[];
  /** A text field holding an ISO 4217 code: forms offer common currencies and guess one from the device. */
  format?: "currency" | "time";
  /** What a form shows for a boolean the user has never set (the host treats empty the same way). */
  defaultValue?: boolean;
};
/**
 * Keeps records whose `field` is one of `is`, or is none of `not` (an empty value passes `not`),
 * or with `set`, has any value (true) or none (false). A list of filters must all match.
 */
export type RecordFilter = { field: string; is?: (string | boolean)[]; not?: (string | boolean)[]; set?: boolean };
export type ExtensionCollection = {
  id: string;
  label: Localized;
  fields: ExtensionField[];
  /** Holds one record (a profile or settings); inserting replaces it. */
  single?: boolean;
  /** The date or datetime field that places a record in time, for "today" and charts. */
  dateField?: string;
  /** Body measurements these records hold, each drawn as its own trend. */
  measures?: ExtensionMeasure[];
};
export type ExtensionMeasure = {
  id: string;
  /** One number field, or two that are read together, such as the two of a blood pressure. */
  fields: string[];
  /** Whether the first of two fields is always the higher one. */
  descending?: true;
  /** Its name, when that isn't the first field's. */
  label?: Localized;
  /** An enum field with each reading's unit, and what one of each unit is worth, so a trend has one scale. `usual` is where a new user starts. */
  unit?: { field: string; values: Record<string, number>; usual?: Partial<Record<ExtensionLocale, string>> };
  /** The yes/no setting that lets an assistant read it, and any others of that record that let it be read for something else. Without one, it is read like any other record. */
  share?: { collection: string; field: string; also?: string[] };
};
/** A page look for records written in the composer. Templates are data: a paper, a font, a colour and optional section headings. */
export type ExtensionTemplate = {
  id: string;
  label: Localized;
  paper: (typeof TEMPLATE_PAPERS)[number];
  font: (typeof TEMPLATE_FONTS)[number];
  accent: (typeof TEMPLATE_ACCENTS)[number];
  /** Headings a new page starts with, such as "Three good things". */
  sections?: Localized[];
};
export const TEMPLATE_PAPERS = ["plain", "lined", "grid", "dots", "kraft", "night"] as const;
export const TEMPLATE_FONTS = ["sans", "serif", "hand"] as const;
export const TEMPLATE_ACCENTS = ["rose", "sky", "sage", "amber", "lilac", "ink"] as const;
export const PHOTO_LAYOUTS = ["single", "pair", "grid", "scatter"] as const;
/**
 * Which fields of a dated collection the journal blocks read and write. `text` is a richtext field,
 * `mark` an enum with optionIcons (a mood), `media` a media field; `energy` an integer, `template` a
 * string holding a template id and `layout` an enum of PHOTO_LAYOUTS.
 */
export type JournalFields = { text: string; mark?: string; energy?: string; media?: string; template?: string; layout?: string; author?: string; private?: string; status?: string; recap?: string };
/** What a recap entry looks back on: the week that ends that day, or the year. */
export const RECAP_KINDS = ["week", "year"] as const;
/**
 * Alba as a companion to a journal (needs ai and workspace.propose, and the user
 * turns it on). Albarque, not the extension, reads the records the user did not
 * mark private: it writes at most one entry a day of its own (author "alba",
 * status "proposed" until kept), asks one evening question (`prompts`), and turns
 * what it reads into chips and proposals the user approves (`mentions`).
 */
export type ExtensionCompanion = {
  collection: string;
  fields: JournalFields & { author: string; private: string; status: string };
  mentions: string;
  prompts: string;
};
export const MENTION_KINDS = ["person", "place", "todo", "promise", "fact"] as const;
/** "month" is the calendar month so far; "period" is the view's report period (7 or 30 days) and "prev_period" the one before it. */
export type DateRange = "today" | "7d" | "30d" | "90d" | "month" | "period" | "prev_period" | "all";
export type ExtensionTool =
  | { kind: "insert"; name: string; description: string; collection: string; fields?: string[] }
  | { kind: "update"; name: string; description: string; collection: string; fields?: string[] }
  | { kind: "delete"; name: string; description: string; collection: string }
  | { kind: "query"; name: string; description: string; collection: string; limit?: number }
  /** Totals per day, or with `by` per value of that field (spending per category). */
  | { kind: "summary"; name: string; description: string; collection: string; sum: string[]; by?: string; where?: RecordFilter[] }
  /** The most common values of a field over a range, with counts: "foods you eat most". */
  | { kind: "frequent"; name: string; description: string; collection: string; field: string; range: DateRange; where?: RecordFilter[] }
  | {
      kind: "compute";
      name: string;
      description: string;
      /** A single collection whose record supplies the inputs. */
      input: string;
      /** Number tables over enum fields, usable as names in formulas: activity_factor from activity. */
      lookups?: Record<string, { field: string; values: Record<string, number> }>;
      /** Numbers worked out from other collections, usable in formulas; 0 when there is no data. */
      aggregates?: Record<string, Aggregate>;
      /** Output name to formula, evaluated in order; later formulas can use earlier outputs. */
      formulas: [string, string][];
      /** Missing inputs are not shown as a setup banner (the outputs are extras). */
      quiet?: boolean;
      units?: Record<string, string>;
      labels?: Record<string, Localized>;
    };
/**
 * daily_avg: the field summed per day, averaged over days that have entries.
 * trend_per_week: least-squares slope of the field's daily value, per week.
 * days: days with entries. span_days: days from the first entry to the last.
 * latest: the newest value. Ranges can leave today out, as an unfinished day.
 * change: over "period", the newest value less the last one from the period before, or this period's
 * first. Today's value counts, and with nothing to compare the change is unknown.
 */
/** `days_within` counts days whose total of `field` is between `low` and `high`, taken from another compute tool. */
export type Aggregate = {
  collection: string; op: "sum" | "count" | "daily_avg" | "trend_per_week" | "days" | "span_days" | "latest" | "days_within" | "change"; field?: string; range: DateRange; excludeToday?: boolean;
  where?: RecordFilter[];
  /** For `daily_avg`, `days` and `days_within`: leave out days whose total of `field` is below this (a day logged only in part). */
  minDay?: number;
  /** The field `minDay` is about, when it isn't `field`: protein on days with enough calories. */
  minDayOf?: string;
  /** For the same ops: leave out days where records without `field` hold more than this share of the day's total of another field. */
  maxUnknown?: { of: string; share: number };
  /** For `daily_avg`: with no day to average, the value is unknown instead of 0, and outputs that use it are left out. */
  orUnknown?: boolean;
  low?: { compute: string; output: string }; high?: { compute: string; output: string };
};
export type Binding =
  | { collection: string; op: "sum" | "avg" | "count" | "latest" | "min" | "max" | "daily_avg"; field?: string; range?: DateRange; excludeToday?: boolean; where?: RecordFilter[] }
  | { compute: string; output: string };
/** A block `unit` is literal text, or "=collection.field" to read it from a single-record collection, such as "=settings.currency". */
export type ViewBlock =
  | { type: "bills" }
  | { type: "expenses"; screen: ExpenseScreen }
  | { type: "row"; blocks: ViewBlock[] }
  /** `of` shows "value / of"; `to` shows a range "value–to" (a daily aim). */
  | { type: "stat"; label: Localized; value: Binding; unit?: string; decimals?: number; signed?: boolean; caption?: Localized; show?: Binding; of?: Binding; to?: Binding }
  /**
   * Progress toward a daily number. `goal` says what kind: "target" (aim for it), "range" (stay between
   * `low` and `high`; `target` is the middle), "min" (at least) or "max" (at most).
   */
  | { type: "ring"; label: Localized; value: Binding; target: Binding; unit?: string; decimals?: number; goal?: "target" | "range" | "min" | "max"; low?: Binding; high?: Binding }
  | { type: "chart"; label: Localized; chart: "line" | "bar"; collection: string; field: string; range: DateRange; perDay?: "sum" | "latest"; unit?: string; reference?: { value: Binding; label: Localized }; excludeToday?: boolean; where?: RecordFilter[] }
  /**
   * `edit` names enum or boolean columns the user can change in place. `split` adds a row action that
   * splits a cost with others, using the manifest's `split` section.
   */
  | { type: "list"; label: Localized; collection: string; columns: string[]; range: DateRange; limit?: number; empty?: Localized; edit?: string[]; where?: RecordFilter[]; split?: boolean; hideEmpty?: boolean }
  | { type: "form"; label: Localized; collection: string; fields: string[]; submit?: Localized }
  | { type: "markdown"; text: Localized }
  /** A note picked by a value: the first case whose `below` is above the value, else the last. Hidden when `show` is 0 or less. */
  | { type: "callout"; value: Binding; show?: Binding; cases: { below?: number; tone: "good" | "info" | "warn"; text: Localized }[] }
  /** One-tap logging from saved items: copies mapped fields into another collection, scaled by servings. */
  /** With `group`, records of `from` that share that field's value are one item (a saved meal of several foods), logged together. */
  | { type: "quick"; label: Localized; from: string; into: string; title: string; map: Record<string, string>; scale?: string[]; choose?: string[]; empty?: Localized; group?: string }
  /**
   * Log a past group again: records of a dated collection from the last `days` days, grouped by day and
   * the enum field `by` (yesterday's lunch). The chosen group's `copy` fields are logged again today, with
   * `by` picked anew. With `save`, the group can also be kept in another collection as one named item,
   * `name` holding the name the user types and `map` the fields to keep (target to source).
   */
  | { type: "repeat"; label: Localized; collection: string; by: string; title: string; copy: string[]; days?: number; sum?: string; empty?: Localized;
      save?: { collection: string; name: string; map: Record<string, string> } }
  /** One-tap buttons that add a record of a dated collection with `field` set to an amount (a glass of water), with undo. */
  | { type: "add"; label: Localized; collection: string; field: string; amounts: number[]; unit?: string }
  | { type: "prompts"; label?: Localized; items: { label: Localized; ask: Localized }[] }
  /** A number field summed per option of an enum field, largest first, with an optional limit per option from another collection. */
  /** With `compare` (range "period"), each row also shows the period before. */
  /** With `sub` (a text field such as a tag), each row opens to show its total per value of `sub`. */
  | { type: "breakdown"; label: Localized; collection: string; field: string; by: string; range: DateRange; unit?: string; limits?: { collection: string; key: string; field: string }; empty?: Localized; compare?: boolean; where?: RecordFilter[]; sub?: string }
  /**
   * Warnings for options of `by` whose total of `field` over `range` has used at least `near` (0-1)
   * of their limit, and for those over it. Shows nothing while every option is below `near`.
   */
  | { type: "limits"; collection: string; field: string; by: string; range: DateRange; unit?: string; limits: { collection: string; key: string; field: string }; near: number; where?: RecordFilter[] }
  /**
   * Records grouped by where they came from: each mail sender the user listed (needs the mail
   * section, with `into` as the collection) and each value of the text field `by` (a card or
   * account). Each group shows its total of `field` this month and over `range`, and its records.
   */
  | { type: "sources"; label: Localized; collection: string; field: string; by: string; range: DateRange; columns: string[]; unit?: string; where?: RecordFilter[]; empty?: Localized }
  /** The most frequent values of a text field over a range, with counts. */
  | { type: "top"; label: Localized; collection: string; field: string; range: DateRange; limit?: number; empty?: Localized; where?: RecordFilter[] }
  /** The mail-matching panel: chosen senders, last check, and "check now". Needs the manifest's `mail` section. */
  | { type: "mail"; label: Localized }
  | { type: "import"; label: Localized }
  /**
   * Senders in the user's mail that look like cards, banks, shops or subscriptions, found from the
   * sender and subject only (no AI), for the user to tick. Needs the mail section.
   */
  | { type: "suggestSenders"; label: Localized }
  /** Add, rename, hide or delete the options of an enum field that has `custom`. */
  | { type: "options"; label: Localized; collection: string; field: string; empty?: Localized }
  /**
   * At most once a month, suggestions for tidying the options of an enum field with `custom` from
   * the last 90 days of records: hide unused ones, split a catch-all (`catchAll` options) holding
   * over a quarter of `amount`, and give a frequent `text` value (a shop) in the fallback its own option.
   */
  | { type: "optionTips"; label: Localized; collection: string; field: string; amount: string; text: string; unit?: string; catchAll?: string[]; where?: RecordFilter[];
      limits?: { collection: string; key: string; field: string } }
  /** Write and edit records of a dated collection: a quick mark, rich text on a template, photos and drawings. */
  | { type: "composer"; label: Localized; collection: string; fields: JournalFields }
  /** Every record to read, newest first, with search and a month calendar to jump to a day. */
  | { type: "month"; label: Localized; collection: string; fields: JournalFields }
  /** A year as small squares coloured by the mark (the first option is the best). */
  | { type: "pixels"; label: Localized; collection: string; fields: JournalFields }
  /** Mood and energy by week and weekday over 12 weeks, with plain observations. Needs a mark field. */
  | { type: "trends"; label: Localized; collection: string; fields: JournalFields }
  /** Places Alba found in entries, pinned on an OpenStreetMap map (the maps permission, and the companion's mentions). */
  | { type: "map"; label: Localized; collection: string; fields: JournalFields }
  /** A printable book of entries over a year or a date range, saved as PDF or printed. */
  | { type: "book"; label: Localized; collection: string; fields: JournalFields }
  /** Records from this day a month ago, six months ago and in earlier years. */
  | { type: "onthisday"; label: Localized; collection: string; fields: JournalFields; empty?: Localized }
  /** Alba's cards for today: the first-run question, the evening question and Alba's proposed entries. Needs `companion`. */
  | { type: "companion"; label: Localized }
  /** Settings for Alba's part: on or off, private by default, Propose or Auto-write, evening time. Needs `companion`. */
  | { type: "companionSettings"; label: Localized }
  /** Lock the extension's pages with a PIN: set, change or remove it, and how long it stays open. */
  | { type: "lockSettings"; label: Localized };
/**
 * Turns mail from senders the user chose into records (needs mail.match and ai).
 * Albarque reads the mail; the model extracts `fields` into `into` following
 * `instructions`; the extension only ever gets the records.
 */
export type ExtensionMail = {
  senders: { collection: string; field: string };
  into: string;
  fields: string[];
  instructions: string;
  /**
   * Skip a new record when one from another source already has the same `amount` within `days`
   * days and a similar `text` (alerts and the monthly statement list the same charge).
   */
  /**
   * Skip a new record that repeats one kept from another source: same amount, dates within
   * `days`, similar text. With `kind`, records whose kind field is equal never match each other
   * (two card alerts for two identical coffees are two purchases). Each kept record absorbs one new one.
   */
  /**
   * `merge`: instead of skipping the repeat, fields the kept record lacks are filled from it (the
   * card name from the alert, the items from a receipt or order email). `detail`: when only the new
   * record has the `field` (what was bought), its `take` fields win too, since they were chosen knowing it.
   */
  dedupe?: { amount: string; text: string; days: number; kind?: string; merge?: string[]; detail?: { field: string; take: string[] } };
};
/**
 * `periods` adds a switch that blocks read through the "period" and "prev_period" ranges:
 * true for 7 / 30 days, "months" for this month / last month.
 */
export type ExtensionView = { id: string; label: Localized; blocks: ViewBlock[]; periods?: boolean | "months" };
/**
 * Learn the user's corrections: when the user changes `field` of a record in `collection`, the
 * value is remembered for its `key` text (the shop) in `rules` (fields match, value), and records
 * that arrive from mail or a file later get it.
 */
export type ExtensionLearn = {
  collection: string; key: string; field: string; rules: string;
  /** More enum or vocabulary fields remembered the same way; their rules name the field in the rules' `field`. */
  also?: string[];
};
/**
 * Sharing a cost: `amount` becomes the user's own share, `paid` keeps what was paid in total,
 * `owed` what the others still owe, and `settled` marks it paid back. Spending totals then count
 * only the user's share.
 */
export type ExtensionSplit = { collection: string; amount: string; paid: string; owed: string; settled: string };
/**
 * Values the extension needs before it is useful, such as the home currency. Every view starts
 * with a short form for them until they are saved in the single-record `collection`.
 */
export type ExtensionSetup = { collection: string; fields: string[]; label: Localized; text: Localized };
export type ExtensionManifest = {
  id: string;
  /** Short prefix for tool names the model sees: `<toolPrefix>_<tool>`. */
  toolPrefix: string;
  name: Localized;
  summary: Localized;
  description?: Localized;
  version: string;
  /** Albarque versions it runs on, as ">=0.1.4". */
  engine: string;
  schemaVersion: number;
  tier: ExtensionTier;
  author: string;
  licence: string;
  /** Lucide icon name from the allowlist in ExtensionIcon. */
  icon: string;
  topics?: string[];
  /** Optional donation link; extensions are never sold. */
  funding?: { url: string; platform: FundingPlatform };
  permissions: ExtensionPermission[];
  /** One sentence for Alba on when to open this extension, and example phrases. */
  routing: { when: string; examples: string[] };
  /** Instructions Alba loads when the extension opens (Markdown). */
  skill: string;
  collections: ExtensionCollection[];
  tools: ExtensionTool[];
  views: ExtensionView[];
  mail?: ExtensionMail;
  learn?: ExtensionLearn;
  split?: ExtensionSplit;
  setup?: ExtensionSetup;
  /** Tags that change how data is treated, such as "health". `personal` marks private writing such as a diary. */
  dataTags?: ("health" | "money" | "personal")[];
  /** Page looks for the composer. */
  templates?: ExtensionTemplate[];
  /** Show a dated collection on Albarque's Calendar, as a layer the user turns on. */
  calendarLayer?: { collection: string; label: Localized; fields: JournalFields };
  companion?: ExtensionCompanion;
  /** Host-projected evidence for chat and Today. Every record must opt in via visible. */
  context?: { version: 1; collection: string; visible: string; fields: string[] };
  /** Background reads use this extension's validated field mapping and a separate owner opt-in. */
  discovery?: { version: 1; purpose: "companion"; output: "owner-text"; creations?: true; today?: { photoField?: string } };
};
export const FUNDING_PLATFORMS = {
  "github-sponsors": "github.com",
  "ko-fi": "ko-fi.com",
  "open-collective": "opencollective.com",
  liberapay: "liberapay.com",
  "buy-me-a-coffee": "buymeacoffee.com",
  patreon: "patreon.com",
  albarque: "albarque.com",
} as const;
export type FundingPlatform = keyof typeof FUNDING_PLATFORMS;
const ID = /^[a-z0-9]+(?:[.-][a-z0-9]+)+$/;
const NAME = /^[a-z][a-z0-9_]{0,31}$/;
const PREFIX = /^[a-z][a-z0-9]{1,15}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const ICONS = new Set(["apple", "wallet", "footprints", "repeat", "book", "dumbbell", "heart", "puzzle", "notebook"]);
const RANGES = new Set<DateRange>(["today", "7d", "30d", "90d", "month", "period", "prev_period", "all"]);
/** Numbers every compute tool can use without declaring them. */
export const COMPUTE_BUILTINS = ["day_of_month", "days_in_month"] as const;
const FIELD_TYPES = new Set<FieldType>(["number", "integer", "string", "text", "boolean", "date", "datetime", "enum", "richtext", "media"]);
/** Field types only the composer edits. */
const COMPOSER_ONLY = new Set<FieldType>(["richtext", "media"]);
/** Field names the host writes itself. */
const RESERVED_FIELDS = new Set(["id", "created_at", "updated_at"]);
const MAX = { collections: 16, measures: 6, fields: 40, tools: 24, views: 8, blocks: 30, skill: 12_000, formulas: 32, templates: 16 };
export class ManifestError extends Error {
  constructor(readonly problems: string[]) {
    super(`Extension manifest is not valid: ${problems.slice(0, 5).join("; ")}`);
    this.name = "ManifestError";
  }
}
function localized(value: unknown): value is Localized {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (typeof record.en !== "string" || !record.en.trim()) return false;
  return Object.entries(record).every(([key, text]) => (EXTENSION_LOCALES as readonly string[]).includes(key) && typeof text === "string" && text.length <= 2000);
}
/** The text for a locale, falling back to English. */
export function localize(value: Localized | undefined, locale: string): string {
  if (!value) return "";
  return value[locale as ExtensionLocale] ?? value.en;
}
/**
 * Check a manifest completely and return it typed. Throws ManifestError with
 * every problem found, so an author sees them all at once.
 */
export function validateManifest(input: unknown): ExtensionManifest {
  const problems: string[] = [];
  const need = (ok: unknown, message: string) => { if (!ok) problems.push(message); return Boolean(ok); };
  if (!input || typeof input !== "object") throw new ManifestError(["the manifest must be an object"]);
  const m = input as ExtensionManifest;

  need(typeof m.id === "string" && ID.test(m.id) && m.id.length <= 80, "id must be a reverse-domain name such as org.albarque.nutrition");
  need(typeof m.toolPrefix === "string" && PREFIX.test(m.toolPrefix), "toolPrefix must be 2-16 lowercase letters or digits");
  need(localized(m.name), "name needs English text");
  need(localized(m.summary), "summary needs English text");
  if (m.description !== undefined) need(localized(m.description), "description needs English text");
  need(typeof m.version === "string" && SEMVER.test(m.version), "version must be semver (1.2.3)");
  need(typeof m.engine === "string" && /^>=\d+\.\d+\.\d+$/.test(m.engine), "engine must look like >=0.1.4");
  need(Number.isInteger(m.schemaVersion) && m.schemaVersion >= 1, "schemaVersion must be a whole number from 1");
  need(["official", "verified", "community"].includes(m.tier), "tier must be official, verified or community");
  need(typeof m.author === "string" && m.author.trim().length > 0, "author is required");
  need(typeof m.licence === "string" && m.licence.trim().length > 0, "licence is required");
  need(typeof m.icon === "string" && ICONS.has(m.icon), `icon must be one of ${[...ICONS].join(", ")}`);
  need(Array.isArray(m.permissions) && m.permissions.every((p) => (EXTENSION_PERMISSIONS as readonly string[]).includes(p)), `permissions may only list ${EXTENSION_PERMISSIONS.join(", ")}`);
  if (Array.isArray(m.permissions) && (m.permissions.includes("ai.vision") || m.permissions.includes("chat.attachments"))) {
    need(m.permissions.includes("ai"), "ai.vision and chat.attachments need the ai permission");
  }
  need(m.routing && typeof m.routing.when === "string" && m.routing.when.length <= 300 && Array.isArray(m.routing.examples) && m.routing.examples.length <= 6, "routing needs a short when sentence and up to 6 examples");
  need(typeof m.skill === "string" && m.skill.length <= MAX.skill, `skill must be Markdown under ${MAX.skill} characters`);
  if (m.funding !== undefined) checkFunding(m.funding, problems);

  const collections = new Map<string, ExtensionCollection>();
  if (need(Array.isArray(m.collections) && m.collections.length <= MAX.collections, `collections must be a list of at most ${MAX.collections}`)) {
    for (const c of m.collections) {
      if (!need(c && typeof c.id === "string" && NAME.test(c.id), `collection id ${String(c?.id)} is not a valid name`)) continue;
      need(!collections.has(c.id), `collection ${c.id} is declared twice`);
      need(localized(c.label), `collection ${c.id} needs a label`);
      collections.set(c.id, c);
      if (!need(Array.isArray(c.fields) && c.fields.length > 0 && c.fields.length <= MAX.fields, `collection ${c.id} needs 1-${MAX.fields} fields`)) continue;
      const names = new Set<string>();
      for (const f of c.fields) {
        const where = `${c.id}.${String(f?.name)}`;
        if (!need(f && typeof f.name === "string" && NAME.test(f.name) && !RESERVED_FIELDS.has(f.name), `field ${where} has an invalid or reserved name`)) continue;
        need(!names.has(f.name), `field ${where} is declared twice`);
        names.add(f.name);
        need(FIELD_TYPES.has(f.type), `field ${where} has an unknown type`);
        need(localized(f.label), `field ${where} needs a label`);
        if (f.type === "enum") need(Array.isArray(f.options) && f.options.length > 0 && f.options.every((o) => typeof o === "string" && NAME.test(o)), `enum field ${where} needs options`);
        if (f.format !== undefined) need((f.format === "currency" || f.format === "time") && f.type === "string", `field ${where} format requires a text field`);
        if (f.defaultValue !== undefined) need(f.type === "boolean" && typeof f.defaultValue === "boolean", `field ${where} defaultValue is only for booleans`);
        if (f.optionIcons !== undefined) need(f.type === "enum" && Object.entries(f.optionIcons).every(([o, icon]) => f.options?.includes(o) && typeof icon === "string" && icon.length > 0 && icon.length <= 8), `field ${where} optionIcons must give short text for options of an enum`);
      }
      if (c.dateField !== undefined) {
        const date = c.fields.find((f) => f.name === c.dateField);
        need(date && (date.type === "date" || date.type === "datetime"), `collection ${c.id} dateField must name a date or datetime field`);
      }
    }
    checkMeasures(collections, need);
  }
  const fieldOf = (collection: string, field: string) => collections.get(collection)?.fields.find((f) => f.name === field);
  const hasDate = (collection: string) => Boolean(collections.get(collection)?.dateField);
  const checkWhere = (collection: string, where: RecordFilter[] | undefined, label: string) => {
    if (where === undefined) return;
    if (!need(Array.isArray(where) && where.length > 0 && where.length <= 4, `${label} where must list 1-4 filters`)) return;
    for (const f of where) {
      const type = f && typeof f.field === "string" ? fieldOf(collection, f.field)?.type : undefined;
      const values = (v: unknown) => v === undefined || (Array.isArray(v) && v.length > 0 && v.length <= 20 && v.every((x) => typeof x === (type === "boolean" ? "boolean" : "string")));
      need(type && ["enum", "string", "boolean", "number", "integer"].includes(type) && values(f.is) && values(f.not)
        && (f.set === undefined || typeof f.set === "boolean") && [f.is, f.not, f.set].filter((x) => x !== undefined).length === 1
        && (f.set !== undefined || type === "enum" || type === "string" || type === "boolean"),
        `${label} where needs a field of ${collection} and one of is, not or set`);
    }
  };

  const tools = new Map<string, ExtensionTool>();
  if (need(Array.isArray(m.tools) && m.tools.length <= MAX.tools, `tools must be a list of at most ${MAX.tools}`)) {
    for (const t of m.tools) {
      if (!need(t && typeof t.name === "string" && NAME.test(t.name), `tool ${String(t?.name)} has an invalid name`)) continue;
      need(!tools.has(t.name), `tool ${t.name} is declared twice`);
      need(typeof t.description === "string" && t.description.length > 0 && t.description.length <= 600, `tool ${t.name} needs a description under 600 characters`);
      tools.set(t.name, t);
      if (t.kind === "compute") {
        const input = collections.get(t.input);
        need(input?.single, `compute tool ${t.name} input must be a single-record collection`);
        need(Array.isArray(t.formulas) && t.formulas.length > 0 && t.formulas.length <= MAX.formulas, `compute tool ${t.name} needs 1-${MAX.formulas} formulas`);
        const known = new Set<string>([...COMPUTE_BUILTINS, ...(input?.fields ?? []).filter((f) => f.type === "number" || f.type === "integer").map((f) => f.name)]);
        for (const [name, lookup] of Object.entries(t.lookups ?? {})) {
          const field = input?.fields.find((f) => f.name === lookup?.field && f.type === "enum");
          need(NAME.test(name) && field && field.options?.every((o) => typeof lookup.values?.[o] === "number"), `compute tool ${t.name} lookup ${name} must give a number for every option of an enum field`);
          known.add(name);
        }
        for (const [name, aggregate] of Object.entries(t.aggregates ?? {})) {
          const where = `compute tool ${t.name} aggregate ${name}`;
          if (!need(NAME.test(name) && aggregate && collections.has(aggregate.collection), `${where} names an unknown collection`)) continue;
          need(["sum", "count", "daily_avg", "trend_per_week", "days", "span_days", "latest", "days_within", "change"].includes(aggregate.op), `${where} has an unknown op`);
          need(aggregate.op !== "change" || aggregate.range === "period", `${where} compares periods, so its range is "period"`);
          if (aggregate.op === "days_within") {
            for (const bound of [aggregate.low, aggregate.high]) {
              if (!bound) continue;
              const other = tools.get(bound.compute);
              need(other?.kind === "compute" && other.name !== t.name && other.formulas.some(([n]) => n === bound.output) && !Object.values(other.aggregates ?? {}).some((a) => a.op === "days_within"),
                `${where} bounds must be outputs of another compute tool declared earlier, without days_within`);
            }
            need(Boolean(aggregate.low || aggregate.high), `${where} needs a low or a high bound`);
          }
          need(hasDate(aggregate.collection) && RANGES.has(aggregate.range), `${where} needs a dated collection and a range`);
          checkWhere(aggregate.collection, aggregate.where, where);
          need(aggregate.minDay === undefined || (["daily_avg", "days", "days_within"].includes(aggregate.op) && typeof aggregate.minDay === "number" && aggregate.minDay > 0 && Boolean(aggregate.field)), `${where} minDay needs a positive number, a field and a per-day op`);
          need(aggregate.minDayOf === undefined || (aggregate.minDay !== undefined && ["number", "integer"].includes(fieldOf(aggregate.collection, aggregate.minDayOf)?.type ?? "")), `${where} minDayOf needs minDay and a number field`);
          need(aggregate.maxUnknown === undefined || (["daily_avg", "days", "days_within"].includes(aggregate.op) && Boolean(aggregate.field) && ["number", "integer"].includes(fieldOf(aggregate.collection, aggregate.maxUnknown?.of ?? "")?.type ?? "") && aggregate.maxUnknown.share >= 0 && aggregate.maxUnknown.share < 1), `${where} maxUnknown needs a number field, a share below 1 and a per-day op`);
          need(aggregate.orUnknown === undefined || (typeof aggregate.orUnknown === "boolean" && aggregate.op === "daily_avg"), `${where} orUnknown is for daily_avg`);
          if (!["days", "span_days", "count"].includes(aggregate.op) || (aggregate.op === "days" && aggregate.field !== undefined)) need(["number", "integer"].includes(fieldOf(aggregate.collection, aggregate.field ?? "")?.type ?? ""), `${where} needs a number field`);
          known.add(name);
        }
        for (const entry of Array.isArray(t.formulas) ? t.formulas : []) {
          const [name, formula] = Array.isArray(entry) ? entry : [];
          if (typeof name !== "string" || !NAME.test(name) || typeof formula !== "string") { need(false, `compute tool ${t.name} has a bad formula entry`); continue; }
          const problem = checkFormula(formula, known);
          need(!problem, `formula ${t.name}.${name}: ${problem}`);
          known.add(name);
        }
        continue;
      }
      if (!need(["insert", "update", "delete", "query", "summary", "frequent"].includes(t.kind), `tool ${t.name} has an unknown kind`)) continue;
      if (!need(collections.has(t.collection), `tool ${t.name} names unknown collection ${t.collection}`)) continue;
      if ((t.kind === "insert" || t.kind === "update") && t.fields) {
        for (const f of t.fields) need(fieldOf(t.collection, f), `tool ${t.name} names unknown field ${f}`);
        for (const f of t.fields) need(!COMPOSER_ONLY.has(fieldOf(t.collection, f)?.type as FieldType), `tool ${t.name} cannot write ${f}: only the composer writes rich text and media`);
      }
      if (t.kind === "frequent") {
        need(hasDate(t.collection) && RANGES.has(t.range) && ["string", "enum"].includes(fieldOf(t.collection, t.field)?.type ?? ""), `frequent tool ${t.name} needs a text field of a dated collection`);
        checkWhere(t.collection, t.where, `frequent tool ${t.name}`);
      }
      if (t.kind === "summary") {
        need(hasDate(t.collection), `summary tool ${t.name} needs a collection with a dateField`);
        for (const f of t.sum ?? []) need(["number", "integer"].includes(fieldOf(t.collection, f)?.type ?? ""), `summary tool ${t.name} can only sum number fields (${f})`);
        if (t.by !== undefined) need(["string", "enum"].includes(fieldOf(t.collection, t.by)?.type ?? ""), `summary tool ${t.name} groups by a text or enum field`);
        checkWhere(t.collection, t.where, `summary tool ${t.name}`);
      }
    }
  }

  for (const c of m.collections ?? []) {
    for (const f of c.fields ?? []) {
      if (f.hiddenOptions !== undefined) need(false, `field ${c.id}.${f.name} cannot declare hiddenOptions`);
      if (!f.custom) continue;
      const own = f.custom.collection;
      need(f.type === "enum" && collections.has(own) && !collections.get(own)!.dateField
        && fieldOf(own, "key")?.type === "string" && fieldOf(own, "name")?.type === "string" && fieldOf(own, "hidden")?.type === "boolean",
        `field ${c.id}.${f.name} custom options need an enum and an undated collection with key, name and hidden`);
      need(f.custom.fallback === undefined || Boolean(f.options?.includes(f.custom.fallback)), `field ${c.id}.${f.name} custom fallback must be one of its options`);
    }
  }
  if (m.learn) {
    const l = m.learn;
    need(hasDate(l.collection) && fieldOf(l.collection, l.key)?.type === "string" && fieldOf(l.collection, l.field)?.type === "enum"
      && fieldOf(l.rules, "match")?.type === "string" && fieldOf(l.rules, "value")?.type === "string" && !collections.get(l.rules)?.dateField,
      "learn needs a dated collection, a text key, an enum field and a rules collection with match and value");
    need(l.also === undefined || (Array.isArray(l.also) && l.also.length <= 3 && l.also.every((f) => f !== l.field && (fieldOf(l.collection, f)?.type === "enum" || (fieldOf(l.collection, f)?.type === "string" && fieldOf(l.collection, f)?.vocabulary === true))) && fieldOf(l.rules, "field")?.type === "string"),
      "learn also needs enum or vocabulary fields of the learn collection, and a field text field in the rules collection");
  }

  if (m.split) {
    const sp = m.split;
    const num = (name: string) => ["number", "integer"].includes(fieldOf(sp.collection, name)?.type ?? "");
    need(hasDate(sp.collection) && num(sp.amount) && num(sp.paid) && num(sp.owed) && fieldOf(sp.collection, sp.settled)?.type === "boolean",
      "split needs a dated collection with amount, paid and owed number fields and a settled boolean");
  }
  if (m.setup) {
    const su = m.setup;
    need(collections.get(su.collection)?.single && Array.isArray(su.fields) && su.fields.length > 0 && su.fields.length <= 4 && su.fields.every((f) => fieldOf(su.collection, f) && !COMPOSER_ONLY.has(fieldOf(su.collection, f)!.type))
      && localized(su.label) && localized(su.text), "setup needs a single-record collection, 1-4 of its fields, a label and text");
  }

  const hasMailPermission = Array.isArray(m.permissions) && m.permissions.includes("mail.match");
  need(hasMailPermission === Boolean(m.mail), "mail.match and the mail section go together");
  if (m.mail) {
    const mail = m.mail;
    need(Array.isArray(m.permissions) && m.permissions.includes("ai"), "mail matching needs the ai permission");
    const senders = collections.get(mail.senders?.collection);
    need(senders && !senders.single && fieldOf(mail.senders.collection, mail.senders.field)?.type === "string", "mail.senders must name a text field of a list collection");
    need(hasDate(mail.into) && !collections.get(mail.into)?.single, "mail.into must be a dated list collection");
    need(Array.isArray(mail.fields) && mail.fields.length > 0 && mail.fields.every((f) => fieldOf(mail.into, f)), "mail.fields must name fields of mail.into");
    need(typeof mail.instructions === "string" && mail.instructions.length > 0 && mail.instructions.length <= 3000, "mail.instructions must be under 3000 characters");
    if (mail.dedupe?.merge || mail.dedupe?.detail) {
      const known = (name: string) => Boolean(fieldOf(mail.into, name));
      need((mail.dedupe.merge ?? []).every(known) && (!mail.dedupe.detail || (known(mail.dedupe.detail.field) && mail.dedupe.detail.take.every(known))), "mail.dedupe merges only fields of its collection");
    }
    if (mail.dedupe) need(["number", "integer"].includes(fieldOf(mail.into, mail.dedupe.amount)?.type ?? "") && ["string", "text"].includes(fieldOf(mail.into, mail.dedupe.text)?.type ?? "") && Number.isInteger(mail.dedupe.days) && mail.dedupe.days >= 0 && mail.dedupe.days <= 7 && (!mail.dedupe.kind || ["string", "enum"].includes(fieldOf(mail.into, mail.dedupe.kind)?.type ?? "")), "mail.dedupe needs a number field, a text field, 0-7 days and an optional kind field");
  }

  const checkBinding = (b: Binding | undefined, where: string) => {
    if (!b || typeof b !== "object") return need(false, `${where} needs a value`);
    if ("compute" in b) {
      const tool = tools.get(b.compute);
      return need(tool?.kind === "compute" && tool.formulas.some(([name]) => name === b.output), `${where} names unknown compute output ${b.compute}.${b.output}`);
    }
    if (!need(collections.has(b.collection), `${where} names unknown collection ${b.collection}`)) return false;
    need(["sum", "avg", "count", "latest", "min", "max", "daily_avg"].includes(b.op), `${where} has an unknown op`);
    if (b.op === "daily_avg") need(hasDate(b.collection), `${where} daily_avg needs a dated collection`);
    if (b.op !== "count") need(b.field && fieldOf(b.collection, b.field), `${where} needs a field`);
    if (b.range && b.range !== "all") need(hasDate(b.collection), `${where} uses a date range on a collection without a dateField`);
    checkWhere(b.collection, b.where, where);
    return true;
  };
  const checkUnit = (unit: unknown, where: string) => {
    if (unit === undefined) return;
    if (typeof unit !== "string" || unit.length > 24) { need(false, `${where} has a bad unit`); return; }
    if (!unit.startsWith("=")) return;
    const [collection, field] = unit.slice(1).split(".");
    need(collections.get(collection)?.single && fieldOf(collection, field ?? "")?.type === "string", `${where} unit ${unit} must name a text field of a single-record collection`);
  };
  const checkJournal = (collection: string, fields: JournalFields | undefined, where: string) => {
    const c = collections.get(collection);
    if (!need(c && !c.single && c.dateField && fields && typeof fields === "object", `${where} needs a dated list collection and its fields`)) return;
    const type = (name: string | undefined) => (name ? fieldOf(collection, name)?.type : undefined);
    need(type(fields!.text) === "richtext", `${where} text must be a richtext field`);
    if (fields!.mark !== undefined) {
      const mark = fieldOf(collection, fields!.mark);
      need(mark?.type === "enum" && mark.options?.every((o) => mark.optionIcons?.[o]), `${where} mark must be an enum field with an icon for every option`);
    }
    if (fields!.energy !== undefined) need(type(fields!.energy) === "integer", `${where} energy must be an integer field`);
    if (fields!.media !== undefined) need(type(fields!.media) === "media", `${where} media must be a media field`);
    if (fields!.template !== undefined) need(type(fields!.template) === "string" && (m.templates?.length ?? 0) > 0, `${where} template must be a text field, and the manifest needs templates`);
    if (fields!.layout !== undefined) {
      const layout = fieldOf(collection, fields!.layout);
      need(layout?.type === "enum" && layout.options?.every((o) => (PHOTO_LAYOUTS as readonly string[]).includes(o)), `${where} layout must be an enum of ${PHOTO_LAYOUTS.join(", ")}`);
    }
    if (fields!.recap !== undefined) {
      const recap = fieldOf(collection, fields!.recap);
      need(recap?.type === "enum" && recap.options?.every((o) => (RECAP_KINDS as readonly string[]).includes(o)), `${where} recap must be an enum of ${RECAP_KINDS.join(", ")}`);
    }
  };
  if (m.templates !== undefined) {
    const ids = new Set<string>();
    if (need(Array.isArray(m.templates) && m.templates.length > 0 && m.templates.length <= MAX.templates, `templates must list 1-${MAX.templates} templates`)) {
      for (const t of m.templates) {
        const where = `template ${String(t?.id)}`;
        if (!need(t && typeof t.id === "string" && NAME.test(t.id) && !ids.has(t.id), `${where} has an invalid or repeated id`)) continue;
        ids.add(t.id);
        need(localized(t.label), `${where} needs a label`);
        need((TEMPLATE_PAPERS as readonly string[]).includes(t.paper) && (TEMPLATE_FONTS as readonly string[]).includes(t.font) && (TEMPLATE_ACCENTS as readonly string[]).includes(t.accent), `${where} needs a known paper, font and accent`);
        need(t.sections === undefined || (Array.isArray(t.sections) && t.sections.length <= 8 && t.sections.every(localized)), `${where} sections must be up to 8 texts`);
      }
    }
  }
  if (m.calendarLayer !== undefined) {
    need(m.calendarLayer && localized(m.calendarLayer.label), "calendarLayer needs a label");
    checkJournal(m.calendarLayer?.collection, m.calendarLayer?.fields, "calendarLayer");
  }
  if (m.context !== undefined || (Array.isArray(m.permissions) && m.permissions.includes("context.read"))) {
    const context = m.context;
    need(!m.companion && !m.discovery && m.permissions?.includes("ai") && m.permissions.includes("context.read"),
      "context requires ai and context.read and cannot override companion privacy");
    need(context && Object.keys(context).sort().join() === "collection,fields,version,visible" &&
      context.version === 1 && typeof context.collection === "string" && typeof context.visible === "string" &&
      fieldOf(context.collection, context.visible)?.type === "boolean" &&
      fieldOf(context.collection, context.visible)?.defaultValue !== true &&
      !m.tools?.some(t => (t.kind === "insert" || t.kind === "update") && t.collection === context.collection &&
        (!t.fields || t.fields.includes(context.visible))) &&
      Array.isArray(context.fields) && context.fields.length > 0 && context.fields.length <= 8 &&
      new Set(context.fields).size === context.fields.length &&
      context.fields.every(name => typeof name === "string" && name !== context.visible &&
        ["string","text","richtext","number","integer","enum","date","datetime"].includes(fieldOf(context.collection, name)?.type ?? "")),
      "context needs a visible flag and 1–8 distinct, supported fields");
  }
  if (m.companion !== undefined) checkCompanion(m, collections, need);
  if (m.discovery !== undefined) {
    need(m.companion && m.discovery?.version === 1 && m.discovery.purpose === "companion"
      && m.discovery.output === "owner-text", "discovery requires a companion and a supported purpose, version and output");
    const today = m.discovery?.today;
    if (m.discovery?.creations !== undefined) {
      need(m.discovery.creations === true && !!today, "creation sources require an explicit preview mapping");
    }
    if (today !== undefined) {
      need(!!today && typeof today === "object" && !Array.isArray(today) &&
        Object.keys(today).every(key => key === "photoField"), "invalid discovery preview capability");
      if (today?.photoField !== undefined) {
        need(!!m.companion && m.permissions?.includes("media") &&
          fieldOf(m.companion.collection, today.photoField)?.type === "media", "discovery requires a permitted photo field");
      }
    }
  }
  const checkBlock = (block: ViewBlock, where: string, depth: number): number => {
    if (!block || typeof block !== "object") { need(false, `${where} is not a block`); return 1; }
    if ("unit" in block) checkUnit(block.unit, where);
    switch (block.type) {
      case "bills": need(m.id === EXPENSE_BOOK && collections.has("bills"), `${where} needs Expense book`); return 1;
      case "expenses": need(m.id === EXPENSE_BOOK && EXPENSE_SCREENS.includes(block.screen), `${where} needs Expense book`); return 1;
      case "row":
        need(depth === 0 && Array.isArray(block.blocks) && block.blocks.length <= 6, `${where} rows hold up to 6 blocks and cannot nest`);
        return 1 + (Array.isArray(block.blocks) ? block.blocks.reduce((n, b, i) => n + checkBlock(b, `${where}.${i}`, depth + 1), 0) : 0);
      case "stat": need(localized(block.label), `${where} needs a label`); checkBinding(block.value, where); if (block.show) checkBinding(block.show, `${where} show`); if (block.of) checkBinding(block.of, `${where} of`); if (block.to) checkBinding(block.to, `${where} to`); need(!(block.of && block.to), `${where} takes either of or to`); return 1;
      case "ring":
        need(localized(block.label), `${where} needs a label`); checkBinding(block.value, where); checkBinding(block.target, `${where} target`);
        need(block.goal === undefined || ["target", "range", "min", "max"].includes(block.goal), `${where} has an unknown goal`);
        if (block.goal === "range") { checkBinding(block.low, `${where} low`); checkBinding(block.high, `${where} high`); }
        return 1;
      case "chart":
        need(localized(block.label), `${where} needs a label`);
        need(["line", "bar"].includes(block.chart) && RANGES.has(block.range) && block.range !== "today", `${where} needs line or bar over 7d, 30d, 90d or all`);
        need(hasDate(block.collection) && ["number", "integer"].includes(fieldOf(block.collection, block.field)?.type ?? ""), `${where} charts a number field of a dated collection`);
        if (block.reference) { need(localized(block.reference.label), `${where} reference needs a label`); checkBinding(block.reference.value, `${where} reference`); }
        checkWhere(block.collection, block.where, where);
        return 1;
      case "list":
        need(localized(block.label), `${where} needs a label`);
        need(collections.has(block.collection) && Array.isArray(block.columns) && block.columns.every((c) => fieldOf(block.collection, c)), `${where} lists unknown columns`);
        need(RANGES.has(block.range) && (block.range === "all" || hasDate(block.collection)), `${where} has a bad range`);
        need((block.edit ?? []).every((c) => block.columns.includes(c) && ["enum", "boolean"].includes(fieldOf(block.collection, c)?.type ?? "")), `${where} can only edit enum or boolean columns it shows`);
        need(!block.split || m.split?.collection === block.collection, `${where} split needs the manifest's split section for this collection`);
        checkWhere(block.collection, block.where, where);
        return 1;
      case "form":
        need(localized(block.label), `${where} needs a label`);
        need(collections.has(block.collection) && Array.isArray(block.fields) && block.fields.every((f) => fieldOf(block.collection, f)), `${where} names unknown fields`);
        need(!Array.isArray(block.fields) || block.fields.every((f) => !COMPOSER_ONLY.has(fieldOf(block.collection, f)?.type as FieldType)), `${where} cannot edit rich text or media; use a composer block`);
        return 1;
      case "composer":
      case "month":
      case "pixels":
      case "trends":
      case "book":
      case "map":
      case "onthisday":
        need(localized(block.label), `${where} needs a label`);
        checkJournal(block.collection, block.fields, where);
        if (block.type === "composer") need(m.permissions?.includes("media") || !block.fields?.media, `${where} needs the media permission to keep photos`);
        if (block.type === "pixels" || block.type === "month" || block.type === "trends") need(Boolean(block.fields?.mark), `${where} needs a mark field`);
        if (block.type === "map") need(Boolean(m.permissions?.includes("maps") && m.companion), `${where} needs the maps permission and the manifest's companion section`);
        if (block.type === "onthisday" && block.empty !== undefined) need(localized(block.empty), `${where} empty needs English text`);
        return 1;
      case "companion":
      case "companionSettings":
        need(localized(block.label) && m.companion, `${where} needs a label and the manifest's companion section`);
        return 1;
      case "lockSettings":
        need(localized(block.label), `${where} needs a label`);
        return 1;
      case "markdown": need(localized(block.text), `${where} needs text`); return 1;
      case "callout":
        checkBinding(block.value, where);
        if (block.show) checkBinding(block.show, `${where} show`);
        need(Array.isArray(block.cases) && block.cases.length > 0 && block.cases.length <= 6 && block.cases.every((c) => localized(c.text) && ["good", "info", "warn"].includes(c.tone) && (c.below === undefined || typeof c.below === "number")), `${where} needs 1-6 cases with text and a tone`);
        return 1;
      case "quick": {
        need(localized(block.label), `${where} needs a label`);
        const from = collections.get(block.from), into = collections.get(block.into);
        if (!need(from && into && !from.single && !into.single, `${where} copies between two list collections`)) return 1;
        need(fieldOf(block.from, block.title), `${where} title must be a field of ${block.from}`);
        for (const [target, source] of Object.entries(block.map ?? {})) {
          const a = fieldOf(block.into, target), b = fieldOf(block.from, source);
          need(a && b && (a.type === b.type || (["number", "integer"].includes(a.type) && ["number", "integer"].includes(b.type)) || (["string", "text"].includes(a.type) && ["string", "text"].includes(b.type))), `${where} maps ${source} to ${target}, which don't match`);
        }
        for (const f of block.scale ?? []) need(block.map?.[f] && ["number", "integer"].includes(fieldOf(block.into, f)?.type ?? ""), `${where} can only scale mapped number fields (${f})`);
        for (const f of block.choose ?? []) need(fieldOf(block.into, f)?.type === "enum", `${where} can only ask for enum fields (${f})`);
        if (block.group !== undefined) need(["string", "enum"].includes(fieldOf(block.from, block.group)?.type ?? ""), `${where} groups by a text or enum field of ${block.from}`);
        return 1;
      }
      case "repeat": {
        need(localized(block.label), `${where} needs a label`);
        if (block.empty !== undefined) need(localized(block.empty), `${where} empty needs English text`);
        const c = collections.get(block.collection);
        if (!need(c && !c.single && c.dateField, `${where} needs a dated list collection`)) return 1;
        need(fieldOf(block.collection, block.by)?.type === "enum", `${where} groups by an enum field`);
        need(["string", "text"].includes(fieldOf(block.collection, block.title)?.type ?? ""), `${where} title must be a text field`);
        need(Array.isArray(block.copy) && block.copy.length > 0 && block.copy.every((f) => fieldOf(block.collection, f) && f !== c?.dateField && f !== block.by && !COMPOSER_ONLY.has(fieldOf(block.collection, f)!.type)), `${where} copies known fields other than the date and ${block.by}`);
        need(block.days === undefined || (Number.isInteger(block.days) && block.days >= 1 && block.days <= 30), `${where} looks back 1-30 days`);
        if (block.sum !== undefined) need(["number", "integer"].includes(fieldOf(block.collection, block.sum)?.type ?? ""), `${where} sums a number field`);
        if (block.save) {
          const target = collections.get(block.save.collection);
          need(target && !target.single && !target.dateField && ["string", "text"].includes(fieldOf(block.save.collection, block.save.name)?.type ?? ""), `${where} saves into an undated list collection with a text name field`);
          for (const [to, from] of Object.entries(block.save.map ?? {})) {
            const a = fieldOf(block.save.collection, to), b = fieldOf(block.collection, from);
            need(a && b && (a.type === b.type || (["number", "integer"].includes(a.type) && ["number", "integer"].includes(b.type)) || (["string", "text"].includes(a.type) && ["string", "text"].includes(b.type))), `${where} saves ${from} as ${to}, which don't match`);
          }
        }
        return 1;
      }
      case "add":
        need(localized(block.label), `${where} needs a label`);
        need(hasDate(block.collection) && !collections.get(block.collection)?.single && ["number", "integer"].includes(fieldOf(block.collection, block.field)?.type ?? ""), `${where} adds a number field of a dated list collection`);
        need(Array.isArray(block.amounts) && block.amounts.length > 0 && block.amounts.length <= 6 && block.amounts.every((a) => typeof a === "number" && a > 0), `${where} needs 1-6 positive amounts`);
        return 1;
      case "breakdown": {
        need(localized(block.label), `${where} needs a label`);
        need(hasDate(block.collection) && RANGES.has(block.range), `${where} needs a dated collection and a range`);
        need(["number", "integer"].includes(fieldOf(block.collection, block.field)?.type ?? ""), `${where} sums a number field`);
        const by = fieldOf(block.collection, block.by);
        need(by?.type === "enum" || by?.type === "string", `${where} groups by an enum or text field`);
        need(!block.compare || block.range === "period", `${where} compares only over the "period" range`);
        need(!block.sub || fieldOf(block.collection, block.sub)?.type === "string", `${where} sub must be a text field`);
        if (block.limits) {
          need(by?.type === "enum", `${where} can only show limits when grouping by an enum field`);
          const key = fieldOf(block.limits.collection, block.limits.key);
          need(key?.type === "enum" && ["number", "integer"].includes(fieldOf(block.limits.collection, block.limits.field)?.type ?? ""), `${where} limits need an enum key and a number field`);
        }
        checkWhere(block.collection, block.where, where);
        return 1;
      }
      case "limits": {
        need(hasDate(block.collection) && RANGES.has(block.range) && ["number", "integer"].includes(fieldOf(block.collection, block.field)?.type ?? "")
          && fieldOf(block.collection, block.by)?.type === "enum", `${where} sums a number field of a dated collection by an enum field`);
        need(block.limits && fieldOf(block.limits.collection, block.limits.key)?.type === "enum" && ["number", "integer"].includes(fieldOf(block.limits.collection, block.limits.field)?.type ?? ""), `${where} limits need an enum key and a number field`);
        need(typeof block.near === "number" && block.near > 0 && block.near <= 1, `${where} near must be between 0 and 1`);
        checkWhere(block.collection, block.where, where);
        return 1;
      }
      case "sources": {
        need(localized(block.label) && m.mail?.into === block.collection, `${where} needs a label and the mail section's collection`);
        need(hasDate(block.collection) && RANGES.has(block.range) && ["number", "integer"].includes(fieldOf(block.collection, block.field)?.type ?? "")
          && fieldOf(block.collection, block.by)?.type === "string", `${where} sums a number field of a dated collection and groups by a text field`);
        need(Array.isArray(block.columns) && block.columns.length > 0 && block.columns.every((c) => fieldOf(block.collection, c)), `${where} lists unknown columns`);
        checkWhere(block.collection, block.where, where);
        return 1;
      }
      case "top":
        need(localized(block.label) && hasDate(block.collection) && RANGES.has(block.range) && ["string", "enum"].includes(fieldOf(block.collection, block.field)?.type ?? ""), `${where} counts a text field of a dated collection`);
        checkWhere(block.collection, block.where, where);
        return 1;
      case "mail":
        need(localized(block.label) && m.mail, `${where} needs a label and the manifest's mail section`);
        return 1;
      case "import":
      case "suggestSenders":
        need(localized(block.label) && m.mail, `${where} needs a label and the manifest's mail section`);
        return 1;
      case "options":
        need(localized(block.label) && Boolean(fieldOf(block.collection, block.field)?.custom), `${where} needs an enum field with custom options`);
        return 1;
      case "optionTips": {
        const field = fieldOf(block.collection, block.field);
        need(localized(block.label) && hasDate(block.collection) && Boolean(field?.custom), `${where} needs a dated collection and an enum field with custom options`);
        need(["number", "integer"].includes(fieldOf(block.collection, block.amount)?.type ?? "") && fieldOf(block.collection, block.text)?.type === "string", `${where} needs a number amount and a text field`);
        need((block.catchAll ?? []).every((k) => field?.options?.includes(k)), `${where} catchAll lists unknown options`);
        if (block.limits) need(fieldOf(block.limits.collection, block.limits.key)?.type === "enum" && ["number", "integer"].includes(fieldOf(block.limits.collection, block.limits.field)?.type ?? ""), `${where} limits need an enum key and a number field`);
        checkWhere(block.collection, block.where, where);
        return 1;
      }
      case "prompts":
        need(Array.isArray(block.items) && block.items.length <= 6 && block.items.every((i) => localized(i.label) && localized(i.ask)), `${where} needs up to 6 prompts`);
        return 1;
      default:
        need(false, `${where} has an unknown block type`);
        return 1;
    }
  };
  if (need(Array.isArray(m.views) && m.views.length > 0 && m.views.length <= MAX.views, `views must list 1-${MAX.views} views`)) {
    const ids = new Set<string>();
    for (const v of m.views) {
      if (!need(v && typeof v.id === "string" && NAME.test(v.id) && !ids.has(v.id), `view id ${String(v?.id)} is invalid or repeated`)) continue;
      ids.add(v.id);
      need(localized(v.label), `view ${v.id} needs a label`);
      if (!need(Array.isArray(v.blocks), `view ${v.id} needs blocks`)) continue;
      const count = v.blocks.reduce((n, b, i) => n + checkBlock(b, `view ${v.id} block ${i}`, 0), 0);
      need(count <= MAX.blocks, `view ${v.id} has more than ${MAX.blocks} blocks`);
    }
  }
  if (problems.length) throw new ManifestError(problems);
  return m;
}
type Need = (ok: unknown, problem: string) => boolean;
function checkCompanion(m: ExtensionManifest, collections: Map<string, ExtensionCollection>, need: Need) {
  const c = m.companion!;
  need(m.permissions?.includes("ai") && m.permissions.includes("workspace.propose"), "companion needs the ai and workspace.propose permissions");
  const field = (collection: string | undefined, name: string | undefined) => (collection && name ? collections.get(collection)?.fields.find((f) => f.name === name) : undefined);
  const entries = collections.get(c?.collection);
  if (!need(c && entries && !entries.single && entries.dateField && c.fields && typeof c.fields === "object", "companion needs a dated list collection and its fields")) return;
  need(field(c.collection, c.fields.text)?.type === "richtext", "companion text must be a richtext field");
  const author = field(c.collection, c.fields.author);
  need(author?.type === "enum" && author.options?.includes("you") && author.options.includes("alba"), "companion author must be an enum with you and alba");
  need(field(c.collection, c.fields.private)?.type === "boolean", "companion private must be a boolean field");
  const status = field(c.collection, c.fields.status);
  need(status?.type === "enum" && status.options?.includes("proposed") && status.options.includes("kept"), "companion status must be an enum with proposed and kept");
  const mentions = collections.get(c.mentions);
  const types = (collection: string, wanted: Record<string, string>) => Object.entries(wanted).every(([name, type]) => field(collection, name)?.type === type);
  if (need(mentions && !mentions.single && mentions.dateField, "companion mentions must be a dated list collection")) {
    need(types(c.mentions, { entry: "string", kind: "enum", label: "string", ref: "string", state: "enum" }), "companion mentions need entry, label and ref text fields and kind and state enums");
    need(field(c.mentions, "kind")?.options?.every((o) => (MENTION_KINDS as readonly string[]).includes(o)), `companion mention kinds must be among ${MENTION_KINDS.join(", ")}`);
  }
  const prompts = collections.get(c.prompts);
  if (need(prompts && !prompts.single && prompts.dateField, "companion prompts must be a dated list collection")) {
    need(types(c.prompts, { question: "text", answer: "text", state: "enum" }), "companion prompts need question and answer text fields and a state enum");
  }
}
function checkMeasures(collections: Map<string, ExtensionCollection>, need: Need) {
  const ids = new Set<string>();
  for (const c of collections.values()) {
    if (c.measures === undefined) continue;
    if (!need(Array.isArray(c.measures) && c.measures.length > 0 && c.measures.length <= MAX.measures && c.dateField && !c.single, `collection ${c.id} measures need a dated list collection and 1-${MAX.measures} of them`)) continue;
    const fieldOf = (name: unknown, collection = c) => (Array.isArray(collection.fields) ? collection.fields.find((f) => f?.name === name) : undefined);
    for (const measure of c.measures) {
      const where = `measure ${c.id}.${String(measure?.id)}`;
      if (!need(measure && typeof measure.id === "string" && NAME.test(measure.id) && !ids.has(measure.id), `${where} needs a name of its own`)) continue;
      ids.add(measure.id);
      need(Array.isArray(measure.fields) && measure.fields.length > 0 && measure.fields.length <= 2 && new Set(measure.fields).size === measure.fields.length
        && measure.fields.every((f) => ["number", "integer"].includes(fieldOf(f)?.type ?? "")), `${where} needs one or two number fields`);
      if (measure.descending !== undefined) need(measure.descending === true && measure.fields?.length === 2, `${where} descending must be true, for two number fields`);
      if (measure.label !== undefined) need(localized(measure.label), `${where} label needs English text`);
      if (measure.unit !== undefined) {
        const { field, values, usual } = measure.unit ?? {}, options = fieldOf(field)?.options;
        need(fieldOf(field)?.type === "enum" && values && options?.every((o) => typeof values[o] === "number" && values[o] > 0) && Object.keys(values).every((o) => options.includes(o))
          && Object.entries(usual ?? {}).every(([locale, o]) => (EXTENSION_LOCALES as readonly string[]).includes(locale) && options.includes(String(o))), `${where} unit must give a number for every option of an enum field`);
      }
      if (measure.share !== undefined) {
        const settings = collections.get(measure.share?.collection), { field, also = [] } = measure.share ?? {};
        need(settings?.single && Array.isArray(also) && [field, ...also].every((f) => fieldOf(f, settings)?.type === "boolean"), `${where} share must name yes/no fields of a single-record collection`);
      }
    }
  }
}
function checkFunding(funding: ExtensionManifest["funding"], problems: string[]) {
  const platform = funding?.platform;
  const host = platform && Object.hasOwn(FUNDING_PLATFORMS, platform) ? FUNDING_PLATFORMS[platform] : undefined;
  let url: URL | undefined;
  try { url = new URL(String(funding?.url)); } catch { /* reported below */ }
  const ok = host && url && url.protocol === "https:" && (url.hostname === host || url.hostname === `www.${host}`) && !url.search && !url.username;
  if (!ok) problems.push("funding needs an https link on the named platform, with no query string");
}
/** Whether every permission the manifest asks for has been granted. */
export function permissionsGranted(manifest: Pick<ExtensionManifest, "permissions">, granted: readonly string[]) {
  return manifest.permissions.every((p) => granted.includes(p));
}
