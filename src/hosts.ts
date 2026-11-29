/**
 * Where text or audio may be sent: this machine (loopback) always; the local
 * network only when the user allows it (`allowLan`). Never the internet:
 * a whisper-server or an LLM on a public address is refused, whatever the
 * options say. The only internet host the plugin contacts is the model
 * download (models.ts), and it sends nothing there but the request.
 */
import { isIP } from 'node:net';

export type HostKind = 'loopback' | 'lan' | 'public' | 'invalid';

function v4(ip: string): number[] {
  return ip.split('.').map(Number);
}

export function hostKind(host: string): HostKind {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (!h) return 'invalid';
  if (h === 'localhost' || h.endsWith('.localhost')) return 'loopback';
  const ip = isIP(h);
  if (ip === 4) {
    const [a, b] = v4(h) as [number, number];
    if (a === 127) return 'loopback';
    if (a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return 'lan';
    return 'public';
  }
  if (ip === 6) {
    if (h === '::1') return 'loopback';
    if (/^f[cd]/.test(h) || /^fe[89ab]/.test(h)) return 'lan';
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
    return mapped ? hostKind(mapped[1]!) : 'public';
  }
  // A name: only the local network's own (.local by mDNS, .lan, .home.arpa, a single label).
  if (h.endsWith('.local') || h.endsWith('.lan') || h.endsWith('.home.arpa') || h.endsWith('.internal') || !h.includes('.')) return 'lan';
  return 'public';
}

/** Null when the URL may be used; else why not, in English. */
export function urlRefused(url: string, allowLan: boolean): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return `not a URL: ${url}`;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return `only http(s): ${url}`;
  const kind = hostKind(u.hostname);
  if (kind === 'loopback') return null;
  if (kind === 'lan') return allowLan ? null : `${u.hostname} is on the local network: turn on "Allow servers on the local network"`;
  return `${u.hostname} is not on this machine or the local network: audio and text never leave them`;
}
