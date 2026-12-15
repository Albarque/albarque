import { contactNames } from "@/lib/contact-names";
import type { WorkspaceContact } from "@/lib/types";
export function ContactName({contact,locale}:{contact:Pick<WorkspaceContact,"label"|"localizedLabels">;locale:string}) {
  const {primary,secondary}=contactNames(contact,locale);
  return <span className="om-contact-name"><span>{primary}</span>{secondary.length?<span className="om-contact-name-alternates">{secondary.join(" · ")}</span>:null}</span>;
}
