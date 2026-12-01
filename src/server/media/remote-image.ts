import "server-only";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";

/**
 * Import-time download of question images from allowlisted websites (ADR-010).
 *
 * This is the app's only outbound fetch of an admin-supplied URL. It is OFF unless
 * MEDIA_URL_IMPORT_HOSTS lists at least one host. To switch the feature off, clear that variable;
 * no code change is needed. Safeguards against SSRF and abuse:
 * - https only, default port only, no user:password in the URL;
 * - the host (and every redirect target) must be on the allowlist;
 * - every address the host resolves to must be public; the connection is made to the address that
 *   was checked (custom DNS lookup), so a DNS answer cannot switch to an internal address mid-request;
 * - at most 3 redirects, a total time limit and a byte limit (Content-Length and streamed bytes).
 * The caller still runs the normal upload checks (magic bytes, size, dimensions) on the bytes and
 * stores a private copy; students never see the original URL.
 */

export class RemoteImageError extends Error {}

const MAX_REDIRECTS = 3;
const HOST_PATTERN = /^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/** Parses the comma-separated MEDIA_URL_IMPORT_HOSTS value ("example.com, *.example.org"). */
export function parseAllowedHosts(raw: string): string[] {
  return raw
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/** Returns the first invalid allowlist entry, or null. Bare "*" and IP addresses are rejected. */
export function invalidAllowedHost(hosts: readonly string[]): string | null {
  return hosts.find((h) => !HOST_PATTERN.test(h) || isIP(h.replace(/^\*\./, "")) !== 0) ?? null;
}

/** Exact host match, or "*.example.com" matching any subdomain of example.com (not example.com itself). */
export function isHostAllowed(host: string, allowed: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return allowed.some((a) => (a.startsWith("*.") ? h.endsWith(a.slice(1)) && h.length > a.length - 1 : h === a));
}

/** Validates an image URL before any network access. Throws RemoteImageError with an admin-readable reason. */
export function checkImageUrl(raw: string, allowed: readonly string[]): URL {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new RemoteImageError("This is not a valid URL.");
  }
  if (u.protocol !== "https:") throw new RemoteImageError("Only https:// image URLs are accepted.");
  if (u.username || u.password) throw new RemoteImageError("URLs with a user name or password are not accepted.");
  if (u.port && u.port !== "443") throw new RemoteImageError("URLs with a custom port are not accepted.");
  if (isIP(u.hostname.replace(/^\[|\]$/g, "")) !== 0) throw new RemoteImageError("Use the website's name, not an IP address.");
  if (!isHostAllowed(u.hostname, allowed)) throw new RemoteImageError(`Images from ${u.hostname} are not allowed. Allowed websites: ${allowed.join(", ")}.`);
  return u;
}

// Non-public ranges (RFC 6890 special-purpose registries and related). Anything here is refused.
const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["64:ff9b:1::", 48], ["100::", 64], ["2001::", 23], ["2001:db8::", 32],
  ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(net, bits, "ipv6");

/** True only for globally routable unicast addresses. IPv4-mapped IPv6 is judged by its IPv4 part. */
export function isPublicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return isPublicAddress(mapped[1]!);
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6) return !address.toLowerCase().startsWith("::ffff:") && !blocked.check(address, "ipv6");
  return false;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

/** DNS lookup that fails unless EVERY resolved address is public; the socket then uses those addresses. */
function publicOnlyLookup(hostname: string, options: { all?: boolean }, callback: LookupCallback): void {
  dnsLookup(hostname, { all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) {
      const e: NodeJS.ErrnoException = new Error("refused: host resolves to a non-public address");
      e.code = "EPAPERE_NON_PUBLIC";
      return callback(e, []);
    }
    if (options.all) return callback(null, addresses);
    const first = addresses[0]!;
    callback(null, first.address, first.family);
  });
}

export interface RemoteImage {
  bytes: Uint8Array;
  fileName: string;
  finalUrl: string;
}

/** Downloads one image under the safeguards above. Never follows a redirect to a non-allowlisted host. */
export async function fetchRemoteImage(
  rawUrl: string,
  opts: { allowedHosts: readonly string[]; maxBytes: number; timeoutMs: number },
): Promise<RemoteImage> {
  const deadline = Date.now() + opts.timeoutMs;
  let url = checkImageUrl(rawUrl, opts.allowedHosts);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const r = await getOnce(url, opts.maxBytes, deadline);
    if (r.kind === "body") return { bytes: r.bytes, fileName: fileNameOf(url), finalUrl: url.toString() };
    if (hop === MAX_REDIRECTS) break;
    url = checkImageUrl(new URL(r.location, url).toString(), opts.allowedHosts);
  }
  throw new RemoteImageError(`Too many redirects (more than ${MAX_REDIRECTS}).`);
}

type Hop = { kind: "body"; bytes: Uint8Array } | { kind: "redirect"; location: string };

function getOnce(url: URL, maxBytes: number, deadline: number): Promise<Hop> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return Promise.reject(new RemoteImageError("The image website did not respond in time."));
  return new Promise<Hop>((resolve, reject) => {
    const req = request(
      url,
      {
        method: "GET",
        agent: false, // no pooled sockets: each connection goes through the public-only lookup
        lookup: publicOnlyLookup as never,
        headers: { accept: "image/png,image/jpeg,image/webp", "user-agent": "ePapere-ImageImport/1.0" },
        timeout: remaining,
        signal: AbortSignal.timeout(remaining),
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          return resolve({ kind: "redirect", location: res.headers.location });
        }
        if (status !== 200) {
          res.resume();
          return reject(new RemoteImageError(`The image website answered HTTP ${status}.`));
        }
        const declared = Number(res.headers["content-length"] ?? 0);
        if (declared > maxBytes) {
          res.destroy();
          return reject(new RemoteImageError(`The image is larger than ${Math.round(maxBytes / 1024)} KB.`));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            res.destroy();
            reject(new RemoteImageError(`The image is larger than ${Math.round(maxBytes / 1024)} KB.`));
          } else chunks.push(c);
        });
        res.on("end", () => resolve({ kind: "body", bytes: new Uint8Array(Buffer.concat(chunks)) }));
        res.on("error", () => reject(new RemoteImageError("The download was interrupted.")));
      },
    );
    req.on("timeout", () => req.destroy(new RemoteImageError("The image website did not respond in time.")));
    req.on("error", (e: NodeJS.ErrnoException) => {
      if (e instanceof RemoteImageError) return reject(e);
      if (e.code === "EPAPERE_NON_PUBLIC") return reject(new RemoteImageError("This website points to a private network address; refused."));
      if (e.name === "AbortError" || e.name === "TimeoutError") return reject(new RemoteImageError("The image website did not respond in time."));
      if (e.code === "ENOTFOUND") return reject(new RemoteImageError(`The website ${url.hostname} was not found.`));
      reject(new RemoteImageError("The image could not be downloaded."));
    });
    req.end();
  });
}

function fileNameOf(url: URL): string {
  const last = url.pathname.split("/").filter(Boolean).pop() ?? "image";
  try {
    return decodeURIComponent(last).slice(0, 120);
  } catch {
    return last.slice(0, 120);
  }
}
