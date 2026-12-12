import { describe, expect, it } from 'vitest';
import { addMonthsUtc, escapeText, foldLine, generateIcs } from '../src/components/calculators/ics';

describe('.ics generator', () => {
  const stamp = Date.parse('2026-12-11T12:00:00Z');

  it('produces deterministic RFC 5545 output with CRLF', () => {
    const ics = generateIcs(
      [{ uid: 'intro-end-x', summary: 'Intro ends; check, bill', description: 'line1\nline2', date: Date.parse('2027-12-11T00:00:00Z') }],
      stamp,
    );
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('DTSTART;VALUE=DATE:20271211\r\n');
    expect(ics).toContain('DTEND;VALUE=DATE:20271212\r\n');
    expect(ics).toContain('DTSTAMP:20261211T120000Z\r\n');
    expect(ics).toContain('SUMMARY:Intro ends\\; check\\, bill\r\n');
    expect(ics).toContain('DESCRIPTION:line1\\nline2\r\n');
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('escapes and folds', () => {
    expect(escapeText('a\\b')).toBe('a\\\\b');
    const folded = foldLine('X'.repeat(160));
    expect(folded.split('\r\n ').map((l) => l.length)).toEqual([75, 74, 11]);
  });

  it('adds calendar months with month-end clamping', () => {
    expect(new Date(addMonthsUtc(Date.parse('2027-01-31T00:00:00Z'), 1)).toISOString().slice(0, 10)).toBe('2027-02-28');
  });
});
