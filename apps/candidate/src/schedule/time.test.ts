// Drive times are shown in India time whatever the device's own zone is (specs/m2-scheduling-invites.md §6.5, E13;
// M2-8 "displayed in IST"; review finding B6-2). The other screen tests compare against istTime itself, so this file
// pins literals: 2026-12-01T04:30Z is 10:00 am IST, and a device set to another zone must still read 10:00 IST.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openWindow, scheduled, SLOT_A_STARTS } from './fixtures.test-helpers';
import { istTime, startWindowText } from './time';

/** The device zones the test runs under: none of them is India's. */
const DEVICE_ZONES = ['UTC', 'America/New_York', 'Europe/London', 'Asia/Tokyo'] as const;

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Time text with the narrow or plain no-break spaces some ICU builds use turned into plain spaces. */
const plain = (s: string | null): string => (s ?? '').replace(/\s/g, ' ');

describe('istTime and startWindowText print India time on any device zone', () => {
  for (const zone of DEVICE_ZONES) {
    it(`device zone ${zone}`, () => {
      vi.stubEnv('TZ', zone);
      // The stub took effect: the device's own clock is not India's for this instant.
      expect(new Date(SLOT_A_STARTS).getTimezoneOffset()).not.toBe(-330);

      const slot = plain(istTime(SLOT_A_STARTS));
      expect(slot).toMatch(/\b10:00\b/);
      expect(slot).toMatch(/\bam\b/i);
      expect(slot).toContain('1 Dec 2026');
      expect(slot.endsWith(' IST')).toBe(true);
      expect(slot).not.toMatch(/\b04:30\b|\b4:30\b/);

      // An evening instant in UTC is the next morning in India: the date follows India too.
      const late = plain(istTime('2026-12-01T19:00:00.000Z'));
      expect(late).toContain('2 Dec 2026');
      expect(late).toMatch(/\b12:30\b/);
      expect(late.endsWith(' IST')).toBe(true);

      // Scheduled: from the slot's start (10:00) to the end of its start window (10:15).
      const scheduledText = plain(startWindowText(scheduled('lobby_open')));
      expect(scheduledText).toMatch(/\b10:00\b/);
      expect(scheduledText).toMatch(/\b10:15\b/);
      expect(scheduledText.match(/ IST\b/g)).toHaveLength(2);

      // Open window: from the lobby opening (09:00 IST) until the deadline (23:59 IST on 5 Dec).
      const openText = plain(startWindowText(openWindow('lobby_open')));
      expect(openText).toMatch(/\b9:00\b/);
      expect(openText).toMatch(/\b11:59\b/);
      expect(openText).toContain('5 Dec 2026');
    });
  }
});
