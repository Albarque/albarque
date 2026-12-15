export const managerNotesFolder = "Manager notes";
export function datedManagerTitle(title: string, day: string) {
  return title.startsWith(day + " ") ? title : day + " · " + title;
}
