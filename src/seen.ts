/**
 * "On a panel right now". Kiosko runs the source while a captions widget is
 * on an enabled screen whose panel is there (it stops it at once when the
 * panel goes away: presence). That is more than the plugin wants: the
 * widget may be on a page that isn't shown, behind another widget of its
 * tile, or the screen may be switched off. So the widget also says it is
 * being painted for a panel: while its `render` runs on a screen (not in the
 * editor's preview), it writes the time to a tiny file in the plugin's RAM
 * cache folder (`seen-live`, `seen-translated`), at most once a second. The
 * source listens only while that time is recent (`SEEN_GRACE_MS`), and
 * closes the microphone when it isn't. The file holds a number, never audio
 * or text; it is in RAM (tmpfs) and gone after a reboot.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type SeenKind = 'live' | 'translated';

/** How often the widgets repaint (and say so) while captions run. */
export const SEEN_EVERY_MS = 1000;
/** How long after the last paint the microphone stays open: a missed repaint or two. */
export const SEEN_GRACE_MS = 2500;

const fileOf = (dir: string, kind: SeenKind) => join(dir, `seen-${kind}`);
const last = new Map<string, number>();

/** From a widget's `render`: this kind of widget is on a panel now. */
export function markSeen(cacheDir: string, kind: SeenKind, now: number): void {
  if (!cacheDir) return;
  const key = `${cacheDir}|${kind}`;
  if (now - (last.get(key) ?? 0) < SEEN_EVERY_MS / 2) return;
  last.set(key, now);
  try {
    writeFileSync(fileOf(cacheDir, kind), String(now));
  } catch {
    /* no cache folder: the source then never listens */
  }
}

/** When this kind of widget was last painted for a panel (0: never). */
export function lastSeen(cacheDir: string, kind: SeenKind): number {
  if (!cacheDir) return 0;
  try {
    const v = Number(readFileSync(fileOf(cacheDir, kind), 'utf8'));
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

/** For tests: forget the throttle. */
export function resetSeen(): void {
  last.clear();
}
