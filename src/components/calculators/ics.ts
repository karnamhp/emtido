/**
 * Client-side .ics (RFC 5545) generator for promo-cliff reminders. Pure and
 * deterministic: callers pass `stamp` (DTSTAMP). Nothing is sent to a server.
 */
export interface IcsEvent {
  /** Stable unique id, e.g. "intro-end-example-unlimited". */
  uid: string;
  summary: string;
  description: string;
  /** All-day event date (UTC). */
  date: number;
  url?: string | undefined;
}

const DAY_MS = 86_400_000;

const ymd = (ms: number): string => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '');
const stampFmt = (ms: number): string => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** RFC 5545 §3.3.11 TEXT escaping. */
export function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** RFC 5545 §3.1 line folding at 75 octets (UTF-8 aware). */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (curBytes + b > limit) {
      out.push(cur);
      cur = '';
      curBytes = 0;
    }
    cur += ch;
    curBytes += b;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export function generateIcs(events: readonly IcsEvent[], stamp: number): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Emtido//Wireless Reminders//EN', 'CALSCALE:GREGORIAN'];
  for (const e of [...events].sort((a, b) => a.date - b.date || a.uid.localeCompare(b.uid))) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}@emtido.com`,
      `DTSTAMP:${stampFmt(stamp)}`,
      `DTSTART;VALUE=DATE:${ymd(e.date)}`,
      `DTEND;VALUE=DATE:${ymd(e.date + DAY_MS)}`,
      `SUMMARY:${escapeText(e.summary)}`,
      `DESCRIPTION:${escapeText(e.description)}`,
    );
    if (e.url) lines.push(`URL:${e.url}`);
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(e.summary)}`, 'TRIGGER:-P7D', 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

/** Default lead time before an intro cliff or credit-term end (days). */
export const REMINDER_LEAD_DAYS = 30;

/** Add whole calendar months in UTC (clamped to month end). */
export function addMonthsUtc(ms: number, months: number): number {
  const d = new Date(ms);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target.getTime();
}

/** Subtract whole days in UTC (clamped to floorMs when provided). */
export function subtractDaysUtc(ms: number, days: number, floorMs?: number): number {
  const shifted = ms - days * DAY_MS;
  return floorMs !== undefined ? Math.max(shifted, floorMs) : shifted;
}

