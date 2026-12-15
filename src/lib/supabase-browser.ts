"use client";
import { createBrowserClient } from "@supabase/ssr";
type SupabaseBrowserClientOptions = {
  persistSession?: boolean;
};
export function createSupabaseBrowserClient({ persistSession = true }: SupabaseBrowserClientOptions = {}) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error("NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are required for login.");
  }

  return createBrowserClient(url, anonKey, {
    auth: { persistSession },
    // A temporary sign-in must not reuse the persistent browser client.
    isSingleton: persistSession
  });
}
