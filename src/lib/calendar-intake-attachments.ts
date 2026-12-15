import { CALENDAR_INTAKE_IMAGE_BYTES, type CalendarIntakeImage } from "./calendar-intake";
export const calendarAttachmentTypes = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
  ics: "text/calendar",
} as const;
export const calendarAttachmentAccept = "image/png,image/jpeg,image/webp,.pdf,.docx,.xlsx,.txt,.md,.csv,.ics";
export type CalendarReviewAttachment = { name: string; dataUrl: string; contentType: string };
export async function prepareCalendarAttachment(file: File): Promise<CalendarReviewAttachment> {
  if (["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    if (file.size > 10_000_000) throw new Error("Image too large.");
    return { ...await prepareCalendarPicture(file), contentType: "image/jpeg" };
  }
  const extension = file.name.split(".").at(-1)?.toLowerCase();
  const contentType = calendarAttachmentTypes[extension as keyof typeof calendarAttachmentTypes];
  if (!contentType || !file.size || file.size > CALENDAR_INTAKE_IMAGE_BYTES) throw new Error("Unsupported or oversized file.");
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.readAsDataURL(file.slice(0, file.size, contentType));
  });
  return { name: file.name.slice(0, 200), dataUrl, contentType };
}
export async function prepareCalendarPicture(file: File): Promise<CalendarIntakeImage> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const ratio = Math.min(1, 1800 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Picture unavailable.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.9, 0.75, 0.55]) {
      const dataUrl = canvas.toDataURL("image/jpeg", quality);
      if ((dataUrl.split(",")[1]?.length ?? Infinity) * 3 / 4 <= CALENDAR_INTAKE_IMAGE_BYTES) {
        return { name: file.name.slice(0, 200), dataUrl };
      }
    }
    throw new Error("Picture too large.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
