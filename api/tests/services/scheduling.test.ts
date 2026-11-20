import {
  dayRangeInZone,
  findSlots,
  localParts,
  type FindSlotsInput,
  type SlotAttendee,
} from '../../src/services/SchedulingService';

const t = (iso: string) => new Date(iso);
const iso = (d: Date) => d.toISOString();
const WEEKDAYS = [1, 2, 3, 4, 5];
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];

function person(overrides: Partial<SlotAttendee> & { name: string }): SlotAttendee {
  return {
    userId: `user-${overrides.name.toLowerCase()}`,
    timeZone: 'UTC',
    workingHours: { days: WEEKDAYS, start: '09:00', end: '17:00' },
    busy: [],
    required: true,
    ...overrides,
  };
}

const busy = (start: string, end: string) => ({ start: t(start), end: t(end) });

// 2026-11-19 is a Thursday.
function input(overrides: Partial<FindSlotsInput> = {}): FindSlotsInput {
  return {
    attendees: [person({ name: 'Asha' })],
    organizerTimeZone: 'UTC',
    durationMin: 60,
    rangeStart: t('2026-11-19T00:00:00Z'),
    rangeEnd: t('2026-11-20T00:00:00Z'),
    now: t('2026-11-18T12:00:00Z'),
    ...overrides,
  };
}

function expectSpread(starts: Date[]) {
  for (let i = 0; i < starts.length; i++) {
    for (let j = i + 1; j < starts.length; j++) {
      expect(Math.abs(starts[i].getTime() - starts[j].getTime())).toBeGreaterThanOrEqual(60 * 60_000);
    }
  }
}

describe('SchedulingService.findSlots', () => {
  it('finds well-placed, spread-out slots on a free day, sorted by time', () => {
    const result = findSlots(input());
    expect(result.slots.map((s) => iso(s.start))).toEqual([
      '2026-11-19T09:30:00.000Z',
      '2026-11-19T10:30:00.000Z',
      '2026-11-19T15:00:00.000Z',
    ]);
    expect(iso(result.slots[0].end)).toBe('2026-11-19T10:30:00.000Z');
    expect(result.slots[0].reason).toBe('Everyone is free; nobody has a meeting right before or after');
    expect(result.slots[0].backToBack).toEqual([]);
    expect(result.unknown).toEqual([]);
    expect(result.closest).toBeNull();
  });

  it('never returns a slot that overlaps a required attendee being busy', () => {
    const busyList = [busy('2026-11-19T10:00:00Z', '2026-11-19T11:00:00Z'), busy('2026-11-19T14:30:00Z', '2026-11-19T16:00:00Z')];
    const result = findSlots(input({ attendees: [person({ name: 'Asha' }), person({ name: 'Raj', busy: busyList })] }));
    expect(result.slots).toHaveLength(3);
    for (const slot of result.slots) {
      for (const b of busyList) {
        expect(slot.start < b.end && slot.end > b.start).toBe(false);
      }
    }
  });

  it('allows a slot to end exactly when the working day ends', () => {
    const result = findSlots(
      input({ attendees: [person({ name: 'Asha', workingHours: { days: WEEKDAYS, start: '16:00', end: '17:00' } })] }),
    );
    expect(result.slots.map((s) => [iso(s.start), iso(s.end)])).toEqual([
      ['2026-11-19T16:00:00.000Z', '2026-11-19T17:00:00.000Z'],
    ]);
  });

  it('ranks slots without back-to-back meetings first', () => {
    const raj = person({ name: 'Raj', busy: [busy('2026-11-19T10:00:00Z', '2026-11-19T10:30:00Z')] });
    // Without Raj's meeting, 10:30 (earlier, same focus distance) would beat 15:00.
    expect(iso(findSlots(input({ limit: 1 })).slots[0].start)).toBe('2026-11-19T10:30:00.000Z');
    const result = findSlots(input({ attendees: [person({ name: 'Asha' }), raj], limit: 1 }));
    expect(iso(result.slots[0].start)).toBe('2026-11-19T15:00:00.000Z');
  });

  it('names who has a meeting right before when that is the only option', () => {
    const raj = person({
      name: 'Raj',
      workingHours: { days: WEEKDAYS, start: '10:00', end: '12:00' },
      busy: [busy('2026-11-19T10:00:00Z', '2026-11-19T11:00:00Z')],
    });
    const result = findSlots(input({ attendees: [raj] }));
    expect(result.slots).toHaveLength(1);
    expect(iso(result.slots[0].start)).toBe('2026-11-19T11:00:00.000Z');
    expect(result.slots[0].backToBack).toEqual(['Raj']);
    expect(result.slots[0].reason).toBe('Everyone is free; Raj has a meeting right before');
  });

  it('only offers the overlap of working hours across two timezones', () => {
    // Kolkata 09:00-18:00 IST = 03:30-12:30Z; London 09:00-17:00 GMT (November) = 09:00-17:00Z.
    const result = findSlots(
      input({
        organizerTimeZone: 'Asia/Kolkata',
        attendees: [
          person({ name: 'Priya', timeZone: 'Asia/Kolkata', workingHours: { days: WEEKDAYS, start: '09:00', end: '18:00' } }),
          person({ name: 'Tom', timeZone: 'Europe/London' }),
        ],
      }),
    );
    for (const slot of result.slots) {
      expect(slot.start.getTime()).toBeGreaterThanOrEqual(t('2026-11-19T09:00:00Z').getTime());
      expect(slot.end.getTime()).toBeLessThanOrEqual(t('2026-11-19T12:30:00Z').getTime());
    }
    // 09:30Z is 15:00 IST (a focus time) and clear of both day edges.
    expect(result.slots.map((s) => iso(s.start))).toEqual([
      '2026-11-19T09:30:00.000Z',
      '2026-11-19T10:30:00.000Z',
      '2026-11-19T11:30:00.000Z',
    ]);
  });

  it('never lets an unknown calendar block a slot, and lists it', () => {
    const result = findSlots(
      input({ attendees: [person({ name: 'Asha' }), person({ name: 'Raj', userId: 'u-raj', busy: null })] }),
    );
    expect(result.slots).toHaveLength(3);
    expect(result.unknown).toEqual([{ userId: 'u-raj', name: 'Raj' }]);
    expect(result.slots[0].reason).toBe(
      'Everyone with a known calendar is free; nobody has a meeting right before or after',
    );
  });

  it('does not let a busy optional attendee block, but ranks those slots lower', () => {
    const meera = person({
      name: 'Meera',
      required: false,
      busy: [busy('2026-11-19T10:00:00Z', '2026-11-19T11:00:00Z'), busy('2026-11-19T14:30:00Z', '2026-11-19T15:30:00Z')],
    });
    const ranked = findSlots(input({ attendees: [person({ name: 'Asha' }), meera], limit: 1 }));
    const top = ranked.slots[0];
    expect(top.start >= t('2026-11-19T11:00:00Z') || top.end <= t('2026-11-19T10:00:00Z')).toBe(true);
    expect(top.backToBack).toEqual([]);

    const onlyOption = findSlots(
      input({
        attendees: [
          person({ name: 'Asha', workingHours: { days: WEEKDAYS, start: '10:00', end: '11:00' } }),
          person({ name: 'Meera', required: false, busy: [busy('2026-11-19T10:00:00Z', '2026-11-19T11:00:00Z')] }),
        ],
      }),
    );
    expect(onlyOption.slots).toHaveLength(1);
    expect(onlyOption.slots[0].reason).toBe(
      'Free for all required people; Meera (optional) is busy; nobody has a meeting right before or after',
    );
  });

  it('offers the closest option and names who is busy when nothing fits', () => {
    const result = findSlots(
      input({
        attendees: [
          person({ name: 'Asha', busy: [busy('2026-11-19T09:00:00Z', '2026-11-19T17:00:00Z')] }),
          person({ name: 'Raj', busy: [busy('2026-11-19T09:00:00Z', '2026-11-19T12:00:00Z')] }),
          person({ name: 'Meera' }),
        ],
      }),
    );
    expect(result.slots).toEqual([]);
    expect(result.closest).toEqual({
      start: t('2026-11-19T12:00:00Z'),
      end: t('2026-11-19T13:00:00Z'),
      busy: ['Asha'],
    });
  });

  it('returns no closest option when no candidate is even inside working hours', () => {
    // 2026-11-21 is a Saturday.
    const result = findSlots(
      input({ rangeStart: t('2026-11-21T00:00:00Z'), rangeEnd: t('2026-11-22T00:00:00Z') }),
    );
    expect(result).toEqual({ slots: [], unknown: [], closest: null });
  });

  it('excludes past times using now (rounded up to the step)', () => {
    const result = findSlots(input({ now: t('2026-11-19T13:07:00Z'), limit: 5 }));
    expect(result.slots.length).toBeGreaterThan(0);
    for (const slot of result.slots) {
      expect(slot.start.getTime()).toBeGreaterThanOrEqual(t('2026-11-19T13:15:00Z').getTime());
    }
  });

  it('keeps returned slots at least 60 minutes apart', () => {
    const result = findSlots(input({ limit: 6 }));
    expect(result.slots).toHaveLength(6);
    expectSpread(result.slots.map((s) => s.start));
    const starts = result.slots.map((s) => s.start.getTime());
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });

  it('finds nothing when the duration does not fit the working day', () => {
    const result = findSlots(
      input({
        durationMin: 180,
        attendees: [person({ name: 'Asha', workingHours: { days: WEEKDAYS, start: '09:00', end: '11:00' } })],
      }),
    );
    expect(result.slots).toEqual([]);
    expect(result.closest).toBeNull();
  });

  it('respects local working hours across the New York DST change (2026-03-08)', () => {
    const range = dayRangeInZone('2026-03-07', '2026-03-09', 'America/New_York');
    const result = findSlots({
      attendees: [
        person({ name: 'Dana', timeZone: 'America/New_York', workingHours: { days: EVERY_DAY, start: '09:00', end: '10:00' } }),
      ],
      organizerTimeZone: 'America/New_York',
      durationMin: 60,
      rangeStart: range.start,
      rangeEnd: range.end,
      now: t('2026-03-01T00:00:00Z'),
    });
    // 09:00 EST = 14:00Z before the change; 09:00 EDT = 13:00Z from 8 March.
    expect(result.slots.map((s) => iso(s.start))).toEqual([
      '2026-03-07T14:00:00.000Z',
      '2026-03-08T13:00:00.000Z',
      '2026-03-09T13:00:00.000Z',
    ]);
  });

  it('respects local working hours across the London DST change (2026-03-29)', () => {
    const range = dayRangeInZone('2026-03-28', '2026-03-29', 'Europe/London');
    const result = findSlots({
      attendees: [
        person({ name: 'Tom', timeZone: 'Europe/London', workingHours: { days: EVERY_DAY, start: '09:00', end: '10:00' } }),
      ],
      organizerTimeZone: 'Europe/London',
      durationMin: 60,
      rangeStart: range.start,
      rangeEnd: range.end,
      now: t('2026-03-01T00:00:00Z'),
    });
    expect(result.slots.map((s) => iso(s.start))).toEqual(['2026-03-28T09:00:00.000Z', '2026-03-29T08:00:00.000Z']);
  });

  it('rejects invalid input', () => {
    expect(() => findSlots(input({ durationMin: 5 }))).toThrow(RangeError);
    expect(() => findSlots(input({ durationMin: 481 }))).toThrow(RangeError);
    expect(() =>
      findSlots(input({ attendees: [person({ name: 'Asha', workingHours: { days: WEEKDAYS, start: '17:00', end: '09:00' } })] })),
    ).toThrow(RangeError);
  });
});

describe('SchedulingService.dayRangeInZone', () => {
  it('handles a 23-hour DST day in New York', () => {
    const { start, end } = dayRangeInZone('2026-03-08', '2026-03-08', 'America/New_York');
    expect(iso(start)).toBe('2026-03-08T05:00:00.000Z');
    expect(iso(end)).toBe('2026-03-09T04:00:00.000Z');
    expect(end.getTime() - start.getTime()).toBe(23 * 3600_000);
  });

  it('handles a 23-hour DST day in London', () => {
    const { start, end } = dayRangeInZone('2026-03-29', '2026-03-29', 'Europe/London');
    expect(iso(start)).toBe('2026-03-29T00:00:00.000Z');
    expect(iso(end)).toBe('2026-03-29T23:00:00.000Z');
  });

  it('handles a half-hour offset (Asia/Kolkata, +05:30) over several days', () => {
    const { start, end } = dayRangeInZone('2026-11-19', '2026-11-21', 'Asia/Kolkata');
    expect(iso(start)).toBe('2026-11-18T18:30:00.000Z');
    expect(iso(end)).toBe('2026-11-21T18:30:00.000Z');
  });

  it('rolls over month and year ends', () => {
    const { end } = dayRangeInZone('2026-12-31', '2026-12-31', 'UTC');
    expect(iso(end)).toBe('2027-01-01T00:00:00.000Z');
  });

  it('rejects malformed or reversed dates', () => {
    expect(() => dayRangeInZone('2026-02-30', '2026-03-01', 'UTC')).toThrow(RangeError);
    expect(() => dayRangeInZone('2026-03-02', '2026-03-01', 'UTC')).toThrow(RangeError);
  });
});

describe('SchedulingService.localParts', () => {
  it('returns wall-clock parts in the given zone', () => {
    expect(localParts(t('2026-11-19T20:00:00Z'), 'Asia/Kolkata')).toEqual({
      year: 2026,
      month: 11,
      day: 20,
      weekday: 5,
      hour: 1,
      minute: 30,
      dateKey: '2026-11-20',
    });
    expect(localParts(t('2026-11-19T00:00:00Z'), 'UTC').hour).toBe(0);
  });
});
