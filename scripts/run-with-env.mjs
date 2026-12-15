#!/usr/bin/env node
// @ts-check
/**
 * Runs a command with extra environment variables, the same way on Windows,
 * macOS and Linux. npm runs scripts in cmd.exe on Windows, which doesn't
 * understand `NAME=value command`.
 *
 *   node scripts/run-with-env.mjs ALBARQUE_DATABASE=local -- next build
 */
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";

/** @param {string[]} args */
export function parseArgs(args) {
  const split = args.indexOf("--");
  if (split < 1 || split === args.length - 1) throw new Error("Usage: run-with-env.mjs NAME=value [...] -- command [args...]");
  /** @type {Record<string, string>} */
  const env = {};
  for (const pair of args.slice(0, split)) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(pair);
    if (!match) throw new Error(`Not a NAME=value pair: ${pair}`);
    env[match[1]] = match[2];
  }
  return { env, command: args[split + 1], commandArgs: args.slice(split + 2) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { env, command, commandArgs } = parseArgs(process.argv.slice(2));
  // A shell finds commands in node_modules/.bin, which npm puts on PATH,
  // and .cmd wrappers on Windows.
  // One string: Node warns when a shell gets a separate argument list.
  const child = spawn([command, ...commandArgs].join(" "), { stdio: "inherit", shell: true, env: { ...process.env, ...env } });
  child.on("exit", (code, signal) => process.exit(signal ? 1 : code ?? 1));
}
