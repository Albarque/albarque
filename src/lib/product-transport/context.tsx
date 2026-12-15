"use client";
import { createContext, useContext, type ReactNode } from "react";
import { createHttpTransport } from "./http";
import type { ProductTransport } from "./types";
const ProductTransportContext = createContext<ProductTransport | null>(null);
let fallback: ProductTransport | undefined;
/** Surfaces rendered outside a workspace provider (a test, a standalone page) talk to the product's routes. */
export const ProductTransportProvider = ({ transport, children }: { transport: ProductTransport; children: ReactNode }) =>
  <ProductTransportContext.Provider value={transport}>{children}</ProductTransportContext.Provider>;
/** The transport the workspace provider supplies: HTTP in the product, the in-memory adapter in Guidance and tests. */
export function useProductTransport(): ProductTransport {
  return useContext(ProductTransportContext) ?? (fallback ??= createHttpTransport(""));
}
