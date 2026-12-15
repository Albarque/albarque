import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { CSSProperties, Ref } from "react";
import { nestedBack, nestedBackHref, type NestedBackDestination } from "@/lib/nested-back";
type NestedBackLinkProps = {
  destination: NestedBackDestination;
  className?: string;
  style?: CSSProperties;
  iconSize?: number;
};
type NestedBackButtonProps = {
  destination: NestedBackDestination;
  onBack: () => void;
  className?: string;
  iconSize?: number;
  label?: string;
  buttonRef?: Ref<HTMLButtonElement>;
};
export function NestedBackLink({
  destination,
  className = "om-button om-button-secondary",
  style,
  iconSize = 15
}: NestedBackLinkProps) {
  const { label } = nestedBack(destination);
  return (
    <Link href={nestedBackHref(destination)} className={className} style={style}>
      <ArrowLeft size={iconSize} aria-hidden />
      {label}
    </Link>
  );
}
export function NestedBackButton({
  destination,
  onBack,
  className = "om-button om-button-secondary",
  iconSize = 15,
  label: labelOverride,
  buttonRef
}: NestedBackButtonProps) {
  const { label: registeredLabel } = nestedBack(destination);
  const label = labelOverride ?? registeredLabel;
  return (
    <button ref={buttonRef} type="button" className={className} onClick={onBack} aria-label={label} title={label}>
      <ArrowLeft size={iconSize} aria-hidden />
      {label}
    </button>
  );
}
