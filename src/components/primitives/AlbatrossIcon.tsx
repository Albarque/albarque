import type { SVGProps } from "react";
type AlbatrossIconProps = Omit<SVGProps<SVGSVGElement>, "children"> & { size?: number | string; strokeWidth?: number | string };
/**
 * Albarque's assistant: an albatross head in profile, with the long hooked
 * beak. Drawn on lucide's grid (24 units, 2px round strokes, currentColor) so
 * it sits beside the lucide icons used everywhere else.
 */
export function AlbatrossIcon({ size = 24, strokeWidth = 2, className, ...props }: AlbatrossIconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={["albarque-icon", "albarque-icon-albatross", className].filter(Boolean).join(" ")}
      aria-hidden={props["aria-label"] ? undefined : true}
      {...props}
    >
      {/* Back of the neck, crown and the top of the long beak, ending in the hook. */}
      <path d="M3.5 21c-1.2-3.6-1.2-7.2.4-10C5.2 8.6 7.2 7.2 9.6 7c1.2-.1 2.3.2 3.2.8L21 10c1 .3 1.3 1.5.6 2.2" />
      {/* Lower edge of the beak and the throat. */}
      <path d="M20.4 11.9 12.6 12c-1.5 1.2-2.2 3-2 4.9.1 1.4.5 2.8 1.1 4.1" />
      <circle cx="8.8" cy="10" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}
