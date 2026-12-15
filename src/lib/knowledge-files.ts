import { apiSend, readApiJson } from "./api/client";
import type { LibraryChange, LibraryResult, LibraryState } from "./knowledge-library";
export type KnowledgeFile = {
  id: string;
  title: string;
  kind: "pdf" | "docx";
  truncated: boolean;
  folder?: "Uploaded" | null;
  created_at?: string;
  library?: LibraryState;
  createdBy?: "user" | "agent";
};
export const maxKnowledgeFileBytes = 4 * 1024 * 1024;
export const isKnowledgeUpload = (file: File) => /\.(pdf|docx)$/i.test(file.name) && file.size <= maxKnowledgeFileBytes;
export type KnowledgeFilesTransport = {
  list(signal?: AbortSignal, library?: boolean): Promise<{files: KnowledgeFile[]}>;
  organize?(change: LibraryChange): Promise<LibraryResult>;
  original(id: string, signal?: AbortSignal): Promise<Blob>;
  passages(id: string, signal?: AbortSignal): Promise<{sections:{location:string;text:string}[]}>;
  upload(file: File, folder?: "Uploaded"): Promise<{id: string}>;
};
const endpoint = "/api/knowledge/files";
export const httpKnowledgeFiles: KnowledgeFilesTransport = {
  list: async (signal, library) => readApiJson(await fetch(endpoint + (library ? "?library=1" : ""), {cache:"no-store",signal})),
  organize: change => apiSend("/api/knowledge/library", "PATCH", change),
  passages: async (id,signal) => readApiJson(await fetch(endpoint+"?passages=1&id="+encodeURIComponent(id),{cache:"no-store",signal})),
  original: async (id,signal) => {
    const response = await fetch(endpoint+"?id="+encodeURIComponent(id),{cache:"no-store",signal});
    if (!response.ok) throw new Error("File unavailable");
    return response.blob();
  },
  upload: async (file, folder) => readApiJson(await fetch(endpoint+"?"+new URLSearchParams({...(folder ? {folder} : {}),title:file.name,kind:file.name.split(".").at(-1)?.toLowerCase() ?? ""}),{method:"POST",body:file})),
};
