import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isPrivateIpv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === "::1" || normalized === "::") return true;
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
  if (normalized.startsWith("fe80")) return true;
  if (normalized.startsWith("::ffff:")) {
    return isPrivateIpv4(normalized.slice(7));
  }
  return false;
}

export function isPrivateIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return isPrivateIpv4(ip);
  if (family === 6) return isPrivateIpv6(ip);
  return true;
}

export async function assertSafeTargetUrl(
  rawUrl: string,
  allowPrivate = false
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol '${parsed.protocol}'. Only http and https are allowed.`);
  }

  if (allowPrivate) {
    return parsed;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error(`Blocked private/local hostname '${host}' by SSRF guard`);
  }

  if (isIP(host) !== 0) {
    if (isPrivateIp(host)) {
      throw new Error(`Blocked private IP '${host}' by SSRF guard`);
    }
    return parsed;
  }

  const records = await lookup(host, { all: true });
  if (records.length === 0) {
    throw new Error(`Could not resolve hostname '${host}'`);
  }
  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error(`Hostname '${host}' resolved to private IP '${record.address}'`);
    }
  }

  return parsed;
}
