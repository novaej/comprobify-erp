import { isIP } from 'node:net';
import { DomainError } from '../kernel';

// ADR-069: a webhook is the app calling an address a company typed, so it must never reach inside
// our network or the cloud's metadata service. Checked when the URL is saved (its shape) and again
// at every send (where its name points now).

// IPv4 ranges that aren't the public internet: this network, private, carrier NAT, loopback,
// link-local (the metadata service), IETF and documentation, benchmarking, multicast and reserved.
const V4_BLOCKED: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

const v4Number = (ip: string) =>
  ip.split('.').reduce((total, part) => total * 256 + Number(part), 0);

function v4Blocked(ip: string): boolean {
  const value = v4Number(ip);
  return V4_BLOCKED.some(([base, bits]) => {
    const size = 2 ** (32 - bits);
    const start = v4Number(base);
    return value >= start && value < start + size;
  });
}

// The 8 groups of an IPv6 address, `::` expanded; an embedded IPv4 tail becomes two groups.
function v6Groups(ip: string): number[] {
  let text = ip.toLowerCase().split('%')[0]!;
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (tail) {
    const value = v4Number(tail[1]!);
    text =
      text.slice(0, -tail[1]!.length) +
      `${(value >>> 16).toString(16)}:${(value & 0xffff).toString(16)}`;
  }
  const [head, rest] = text.split('::') as [string, string | undefined];
  const left = head ? head.split(':') : [];
  const right = rest ? rest.split(':') : [];
  const fill: string[] =
    rest === undefined ? [] : Array<string>(8 - left.length - right.length).fill('0');
  return [...left, ...fill, ...right].map((group) => parseInt(group || '0', 16));
}

function v6Blocked(ip: string): boolean {
  const g = v6Groups(ip);
  // An IPv4 address carried in IPv6 (mapped ::ffff:a.b.c.d, or the old compatible ::a.b.c.d).
  if (g.slice(0, 5).every((n) => n === 0) && (g[5] === 0xffff || g[5] === 0)) {
    if (g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true; // :: and ::1
    return v4Blocked(`${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`);
  }
  // NAT64 (64:ff9b::/96) leads to an IPv4 address too.
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((n) => n === 0))
    return v4Blocked(`${g[6]! >> 8}.${g[6]! & 255}.${g[7]! >> 8}.${g[7]! & 255}`);
  const first = g[0]!;
  return (
    (first & 0xfe00) === 0xfc00 || // unique local, fc00::/7
    (first & 0xffc0) === 0xfe80 || // link-local, fe80::/10
    (first & 0xff00) === 0xff00 || // multicast
    (first === 0x2001 && g[1] === 0x0db8) || // documentation
    first === 0x0100 // discard, 100::/64
  );
}

// True when an address is anything but the public internet.
export function isBlockedAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return v4Blocked(ip);
  if (version === 6) return v6Blocked(ip);
  return true;
}

// Names that only mean something inside a network.
const INTERNAL_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|localdomain)$/i;

// The shape a saved URL must have: https on 443, a public-looking host, no credentials.
export function checkWebhookUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new DomainError('WEBHOOK_URL_INVALID', 'Not a URL');
  }
  const refuse = (reason: string): never => {
    throw new DomainError('WEBHOOK_URL_INVALID', `The URL can't be used: ${reason}`, { reason });
  };
  if (url.protocol !== 'https:') refuse('HTTPS_ONLY');
  if (url.port !== '' && url.port !== '443') refuse('PORT');
  if (url.username || url.password) refuse('CREDENTIALS');
  // The URL parser keeps IPv6 literals in brackets.
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) ? isBlockedAddress(host) : !host.includes('.') || INTERNAL_NAME.test(host))
    refuse('PRIVATE_HOST');
  if (url.hash) refuse('FRAGMENT');
  return url;
}
