export const PDF_BYTES: number;
export function readStatementPdf(bytes: Uint8Array, password?: string): Promise<string | undefined>;
