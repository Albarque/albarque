import { lookup } from "node:dns/promises";
import { isIP, BlockList } from "node:net";
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
const excludedV6 = new BlockList();
for (const [network, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3ffe::", 16],
  ["3fff::", 20],
] as const)
  excludedV6.addSubnet(network, prefix, "ipv6");
export function isPublicMailAddress(address: string): boolean {
  if (isIP(address) === 6)
    return (
      globalV6.check(address, "ipv6") && !excludedV6.check(address, "ipv6")
    );
  if (isIP(address) !== 4) return false;
  const [a, b, c] = address.split(".").map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 &&
      (b === 168 || b === 0 || b === 2 || (b === 88 && c === 99))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
}
export async function resolveMailEndpoints(
  host: string,
  port: number,
  protocol: "imap" | "smtp",
) {
  if (
    !/^[a-zA-Z0-9.-]{1,253}$/.test(host) ||
    host.endsWith(".") ||
    !host.includes(".")
  )
    throw new Error("Invalid mail server hostname.");
  if (!(protocol === "imap" ? [993, 143] : [465, 587]).includes(port))
    throw new Error("Unsupported TLS mail port.");
  const answers = await lookup(host, { all: true });
  if (
    !answers.length ||
    answers.some((answer) => !isPublicMailAddress(answer.address))
  )
    throw new Error(
      "Mail server must resolve exclusively to public addresses.",
    );
  // Validate the whole DNS snapshot before using any address, then pin each
  // connection to one of those checked IPs. Never re-resolve behind the guard.
  const ordered = [...answers].sort((a, b) => Number(b.family === 4) - Number(a.family === 4));
  return [...new Set(ordered.map(answer => answer.address))].map(address => ({
    host: address,
    servername: host,
    port,
  }));
}
export async function resolveMailEndpoint(host: string, port: number, protocol: "imap" | "smtp") {
  return (await resolveMailEndpoints(host, port, protocol))[0];
}
