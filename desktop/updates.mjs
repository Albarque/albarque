// @ts-check
/**
 * Self-updating (Phase 5). The packaged app checks Albarque's GitHub releases
 * when it starts and every few hours, downloads a newer version in the
 * background and installs it when the app quits, or straight away when the
 * user chooses "Restart to update".
 *
 * Release channels (docs/maintenance/releases.md): stable versions (0.2.0) are
 * GitHub releases; preview (0.2.0-beta.1) and development (0.2.1-dev.42)
 * versions are GitHub pre-releases. Each copy follows the update channel the
 * user picks in Settings: stable takes stable versions, preview takes the
 * newest preview or stable version, and dev takes development builds, or a
 * stable version once no development build is newer. Test builds of a branch
 * (0.2.1-test.7) are portable and never update themselves.
 *
 * A copy installed from the Microsoft Store (desktop/distribution.mjs) never
 * runs this updater: the Store installs its updates, and two updaters would
 * fight over the same files.
 *
 * Kept free of Electron imports: electron-updater's `autoUpdater` and the
 * notification function are passed in, so the logic can be tested.
 */

import { createHash, createPublicKey, verify } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";

/** @param {{version: string, downloadedFile: string, albarqueSignature?: string}} info
 * @param {URL} keyFile */
export async function verifyAppImageUpdate(info, keyFile = new URL("./generated/update-public.pem", import.meta.url)) {
  if (!/^[0-9]+\.[0-9]+\.[0-9]+(?:-(?:beta|dev)\.[0-9]+)?$/.test(info.version) || typeof info.albarqueSignature !== "string") {
    throw new Error("Missing signed AppImage metadata");
  }
  const key = createPublicKey(await readFile(keyFile));
  if (key.asymmetricKeyType !== "ed25519") throw new Error("Invalid update signing key");
  const hash = createHash("sha512");
  for await (const chunk of createReadStream(info.downloadedFile)) hash.update(chunk);
  const message = Buffer.from(["albarque-appimage-v1", info.version, hash.digest("base64"), ""].join("\n"));
  if (!verify(null, message, key, Buffer.from(info.albarqueSignature, "base64"))) throw new Error("Invalid AppImage signature");
}

export const FIRST_CHECK_DELAY_MS = 30_000;
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * @typedef {"unsupported" | "idle" | "checking" | "downloading" | "ready" | "current" | "error"} UpdateStatus
 * @typedef {"stable" | "preview" | "dev"} ReleaseChannel
 * @typedef {import("./distribution.mjs").DistributionMethod} DistributionMethod
 * @typedef {{ status: UpdateStatus, currentVersion: string, availableVersion: string | null, progress: number | null, checkedAt: string | null, reason: string | null, channel: ReleaseChannel, updateChannel: ReleaseChannel, distribution: DistributionMethod }} UpdateState
 * @typedef {{
 *   autoDownload: boolean,
 *   allowPrerelease: boolean,
 *   allowDowngrade: boolean,
 *   channel: string | null,
 *   autoInstallOnAppQuit: boolean,
 *   logger: unknown,
 *   on(event: string, listener: (...args: any[]) => void): unknown,
 *   checkForUpdates(): Promise<unknown>,
 *   quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
 * }} UpdaterLike
 */

export const RELEASE_CHANNELS = /** @type {const} */ (["stable", "preview", "dev"]);

/**
 * The first part of a version's pre-release tag ("beta" in 0.2.0-beta.1), or
 * null for a plain version.
 * @param {string} version
 */
function prereleaseId(version) {
  return /^[^-+]+-([^.+]+)/.exec(String(version))?.[1] ?? null;
}

/**
 * The channel a version belongs to, from its pre-release part: none is
 * stable, "dev" (or a "test" build of a branch) is development, anything else
 * (beta, rc) a preview.
 * @param {string} version
 * @returns {ReleaseChannel}
 */
export function releaseChannel(version) {
  const id = prereleaseId(version);
  if (!id) return "stable";
  return id === "dev" || id === "test" ? "dev" : "preview";
}

/**
 * @param {unknown} value
 * @returns {value is ReleaseChannel}
 */
export function isReleaseChannel(value) {
  return typeof value === "string" && /** @type {readonly string[]} */ (RELEASE_CHANNELS).includes(value);
}

/**
 * The name electron-updater knows each channel by. It picks a GitHub release
 * by the pre-release part of its tag: "latest" reads /releases/latest only,
 * "beta" the newest preview or stable release, "dev" the newest development
 * build. The release's update file is named the same way (beta.yml, dev.yml;
 * electron-builder.config.cjs).
 * @type {Record<ReleaseChannel, string>}
 */
const UPDATER_CHANNEL = { stable: "latest", preview: "beta", dev: "dev" };

/**
 * electron-updater's errors for a channel with nothing to offer this copy: no
 * release in the feed, or one without a build for this platform.
 */
const NOTHING_PUBLISHED = ["ERR_UPDATER_NO_PUBLISHED_VERSIONS", "ERR_UPDATER_CHANNEL_FILE_NOT_FOUND"];

/** @param {unknown} error */
function nothingPublished(error) {
  return NOTHING_PUBLISHED.includes(String(/** @type {{ code?: unknown } | null} */ (error)?.code));
}

/**
 * Whether this copy of the app can update itself.
 * @param {{ isPackaged: boolean, platform: NodeJS.Platform, env: NodeJS.ProcessEnv, profile: string | null, hasUpdateConfig: boolean, version?: string, distribution?: DistributionMethod }} context
 * @returns {string | null} why not, or null when it can
 */
export function updateUnsupportedReason({ isPackaged, platform, env, profile, hasUpdateConfig, version = "", distribution = "direct" }) {
  if (!isPackaged) return "development";
  // The Microsoft Store updates its packages itself, whatever channel the
  // copy came from; a package can't replace its own files anyway.
  if (distribution === "store") return "store";
  // A portable test build runs from wherever it was unpacked; replacing it
  // with a release would quietly end the test.
  if (prereleaseId(version) === "test") return "test-build";
  if (profile) return "profile";
  if (!hasUpdateConfig) return "no-update-source";
  // Only the AppImage can replace itself on Linux; a .deb updates through the package manager.
  if (platform === "linux" && !env.APPIMAGE) return "package-manager";
  return null;
}

/**
 * @param {{
 *   autoUpdater: UpdaterLike,
 *   currentVersion: string,
 *   unsupportedReason: string | null,
 *   channel?: ReleaseChannel,
 *   distribution?: DistributionMethod,
 *   verifyDownloaded?: (info: any) => Promise<void>,
 *   notify: (message: { title: string, body: string }) => void,
 *   onChange?: (state: UpdateState) => void,
 *   log?: (message: string) => void,
 *   now?: () => Date,
 *   setTimer?: (fn: () => void, ms: number) => unknown,
 *   setRepeat?: (fn: () => void, ms: number) => unknown
 * }} options
 */
export function createUpdater({
  autoUpdater,
  currentVersion,
  unsupportedReason,
  channel = "stable",
  distribution = "direct",
  verifyDownloaded,
  notify,
  onChange = () => {},
  log = (message) => console.log(`[updates] ${message}`),
  now = () => new Date(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  setRepeat = (fn, ms) => setInterval(fn, ms)
}) {
  /** @type {UpdateState} */
  let state = {
    status: unsupportedReason ? "unsupported" : "idle",
    currentVersion,
    availableVersion: null,
    progress: null,
    checkedAt: null,
    reason: unsupportedReason,
    channel: releaseChannel(currentVersion),
    updateChannel: channel,
    distribution
  };
  let downloadGeneration = 0;
  let checkGeneration = 0;
  // Set while a dev copy looks for a development build. Finding none isn't the
  // answer yet, because a stable version may be newer.
  let stableCheckFollows = false;
  let notifiedVersion = /** @type {string | null} */ (null);
  /** @param {Partial<UpdateState>} patch */
  const update = (patch) => {
    state = { ...state, ...patch };
    onChange(state);
  };

  if (!unsupportedReason) {
    autoUpdater.autoDownload = true;
    followChannel(autoUpdater, channel);
    // The app quits through its own path (it stops the server first), so
    // installing on quit is done there, not by electron-updater's quit hook.
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.logger = null;
    autoUpdater.on("checking-for-update", () => update({ status: "checking", reason: null }));
    autoUpdater.on("update-available", (info) => {
      downloadGeneration++;
      stableCheckFollows = false;
      update({ status: "downloading", availableVersion: String(info?.version ?? ""), progress: 0 });
    });
    autoUpdater.on("update-not-available", () => {
      if (stableCheckFollows) return;
      update({ status: "current", availableVersion: null, progress: null, checkedAt: now().toISOString() });
    });
    autoUpdater.on("download-progress", (progress) => update({ status: "downloading", progress: Math.round(Number(progress?.percent ?? 0)) }));
    autoUpdater.on("update-downloaded", async (info) => {
      const version = String(info?.version ?? "");
      const generation = ++downloadGeneration;
      const selected = state.updateChannel;
      const received = releaseChannel(version);
      if (received !== selected && received !== "stable") {
        update({ status: "idle", availableVersion: null, progress: null });
        return;
      }
      if (verifyDownloaded) {
        update({ status: "downloading", availableVersion: version, progress: 100 });
        try { await verifyDownloaded(info); }
        catch {
          if (generation === downloadGeneration) update({ status: "error", progress: null, reason: "check-failed", checkedAt: now().toISOString() });
          return;
        }
      }
      if (generation !== downloadGeneration) return;
      update({ status: "ready", availableVersion: version, progress: 100, checkedAt: now().toISOString() });
      if (notifiedVersion !== version) {
        notifiedVersion = version;
        notify({
          title: `Albarque ${version} is ready`,
          body: "It installs the next time Albarque quits. To install it now, choose Restart to update."
        });
      }
    });
    autoUpdater.on("error", (error) => {
      if (stableCheckFollows && nothingPublished(error)) return;
      stableCheckFollows = false;
      downloadGeneration++;
      // Offline, or no release can be read yet: try again at the next check.
      log(`check failed: ${error instanceof Error ? error.message : String(error)}`);
      if (state.status !== "ready") update({ status: "error", progress: null, checkedAt: now().toISOString(), reason: "check-failed" });
    });
  }

  async function check() {
    if (state.status === "unsupported" || state.status === "ready" || state.status === "checking" || state.status === "downloading") return state;
    const generation = ++checkGeneration;
    // The last check of a dev copy may have left the updater on stable.
    followChannel(autoUpdater, state.updateChannel);
    stableCheckFollows = state.updateChannel === "dev";
    await runCheck();
    // The user chose another channel meanwhile, which started its own check.
    if (generation !== checkGeneration || !stableCheckFollows) return state;
    stableCheckFollows = false;
    followChannel(autoUpdater, "stable");
    await runCheck();
    return state;
  }

  async function runCheck() {
    try {
      await autoUpdater.checkForUpdates();
    } catch {
      // Reported through the "error" event.
    }
  }

  return {
    state: () => state,
    check,
    start() {
      if (state.status === "unsupported") return;
      setTimer(() => void check(), FIRST_CHECK_DELAY_MS);
      setRepeat(() => void check(), CHECK_INTERVAL_MS);
    },
    /**
     * Follows another update channel, then looks for an update on it straight
     * away. A version already installed is never replaced by an older one.
     * @param {ReleaseChannel} next
     */
    setChannel(next) {
      if (state.updateChannel === next) return state;
      downloadGeneration++;
      if (state.status !== "unsupported") {
        followChannel(autoUpdater, next);
        update({ status: "idle", availableVersion: null, progress: null, reason: null, updateChannel: next });
      } else {
        update({ updateChannel: next });
      }
      void check();
      return state;
    },
    /** True when an update is waiting, so quitting should install it. */
    hasDownloadedUpdate: () => state.status === "ready",
    /**
     * Replaces the app with the downloaded version. `restart` starts it again
     * afterwards ("Restart to update"); a plain quit leaves it closed.
     * @param {{ restart: boolean }} options
     */
    install({ restart }) {
      if (state.status !== "ready") return false;
      autoUpdater.quitAndInstall(true, restart);
      return true;
    }
  };
}

/**
 * Points electron-updater at a channel. It would otherwise choose by itself
 * from the running version, so that a preview copy took development builds or
 * a copy left on a preview kept taking previews; here only the setting decides.
 * Never downgrade: leaving the dev or preview channel keeps the installed
 * version until the chosen channel has a newer one.
 * @param {UpdaterLike} autoUpdater
 * @param {ReleaseChannel} channel
 */
function followChannel(autoUpdater, channel) {
  // Setting the channel turns downgrades on, so it goes first.
  autoUpdater.channel = UPDATER_CHANNEL[channel];
  autoUpdater.allowPrerelease = channel !== "stable";
  autoUpdater.allowDowngrade = false;
}
