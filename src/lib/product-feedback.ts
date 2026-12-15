const PRODUCT_FEEDBACK_CATEGORIES = ["suggestion", "bug", "other"] as const;
export type ProductFeedbackCategory = (typeof PRODUCT_FEEDBACK_CATEGORIES)[number];
export const PRODUCT_FEEDBACK_MAX_IMAGES = 5;
export const PRODUCT_FEEDBACK_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const PRODUCT_FEEDBACK_MAX_MESSAGE_LENGTH = 5000;
const PRODUCT_FEEDBACK_ACCEPTED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export function isAcceptedProductFeedbackImage(value: { type?: string; size?: number }) {
  return PRODUCT_FEEDBACK_ACCEPTED_IMAGE_TYPES.includes(value.type as (typeof PRODUCT_FEEDBACK_ACCEPTED_IMAGE_TYPES)[number])
    && typeof value.size === "number"
    && value.size > 0
    && value.size <= PRODUCT_FEEDBACK_MAX_IMAGE_BYTES;
}
export function productFeedbackImageError(value: { name?: string; type?: string; size?: number }) {
  if (!PRODUCT_FEEDBACK_ACCEPTED_IMAGE_TYPES.includes(value.type as (typeof PRODUCT_FEEDBACK_ACCEPTED_IMAGE_TYPES)[number])) {
    return `${value.name || "This file"} must be a PNG, JPEG, or WebP image.`;
  }
  if (!value.size || value.size > PRODUCT_FEEDBACK_MAX_IMAGE_BYTES) {
    return `${value.name || "This image"} must be 10 MB or smaller.`;
  }
  return undefined;
}
