/**
 * Google Photos sign-in is off in released builds until its permission
 * (photospicker.mediaitems.readonly) is in the privacy policy and in Google's
 * OAuth verification. Photos added from the computer are not affected.
 */
export function googlePhotosAvailable(nodeEnv = process.env.NODE_ENV) {
  return nodeEnv !== "production";
}
