/** When it may listen: between `from` and `to` (local time, `HH:MM`, across midnight if `from` is later), and/or only in work hours. */
import { isWorkingAt, minutesOf, type Workday } from '@kiosko/sdk';

export interface Hours {
  listenFrom: string;
  listenTo: string;
  onlyWorkHours: boolean;
}

const valid = (s: string) => /^\d{1,2}:\d{2}$/.test(s.trim());

export function mayListen(h: Hours, now: number, workday?: Workday): boolean {
  if (h.onlyWorkHours && workday && !isWorkingAt(workday, now)) return false;
  if (!valid(h.listenFrom) || !valid(h.listenTo)) return true;
  const d = new Date(now);
  const m = d.getHours() * 60 + d.getMinutes();
  const a = minutesOf(h.listenFrom);
  const b = minutesOf(h.listenTo);
  if (a === b) return true;
  return a < b ? m >= a && m < b : m >= a || m < b;
}

/** "08:00" when it may listen next from the fixed hours, else undefined. */
export function nextStart(h: Hours): string | undefined {
  return valid(h.listenFrom) && valid(h.listenTo) ? h.listenFrom.trim().padStart(5, '0') : undefined;
}
