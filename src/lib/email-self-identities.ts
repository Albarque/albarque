/** Use only explicit owner-address statements in active user-profile memory. */
export function profileSelfEmails(entries: Array<{section:string;status:string;bodyMd:string}> = []) {
 const emails = new Set<string>();
 for(const entry of entries){
  if(entry.section!=="user_profile"||entry.status!=="active")continue;
  for(const line of entry.bodyMd.split("\n")){
   const labelled=line.match(/^\s*(?:[-*]\s*)?(?:(?:my|your|user(?:'s)?|owner(?:'s)?)\s+)?(?:primary|personal|student|university|academic|alternate|secondary)?\s*email(?:\s+address)?\s*[:=]\s*([\w.+-]+@[\w.-]+\.[a-z]{2,})/i);
   if(labelled)emails.add(labelled[1].toLowerCase());
   // A profile can also explicitly identify the user's notification delivery address.
   const delivery=line.match(/(?:notifications|notices|emails|mail)\s+(?:arrive|are sent|is sent)\s+(?:at|to)\s+([\w.+-]+@[\w.-]+\.[a-z]{2,})\s*\([^)]*\b(?:personal|student|university|alternate)\s+email\b[^)]*\)/i);
   if(delivery)emails.add(delivery[1].toLowerCase());
  }
 }
 return [...emails];
}
