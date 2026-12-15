import { type ProactiveSource } from "@/lib/manual-proactive-email-policy";
export type EvidenceSource=ProactiveSource & {source_version:string;account_revision?:number|null;account_id?:string|null;account_key?:string;thread_key?:string;truncated?:boolean;score?:number};
