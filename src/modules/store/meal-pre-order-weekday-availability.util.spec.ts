import {
  defaultMealPreOrderWeekdaySchedule,
  isMealPreOrderWeekdayAvailable,
  normalizeMealPreOrderWeekdayAvailability,
  normalizeUnavailableDateKeys,
  serializeMealPreOrderWeekdayAvailabilityForApi,
} from './meal-pre-order-weekday-availability.util';

describe('meal-pre-order-weekday-availability.util', () => {
  describe('normalizeMealPreOrderWeekdayAvailability', () => {
    it('retourne undefined pour null/undefined', () => {
      expect(normalizeMealPreOrderWeekdayAvailability(null)).toBeUndefined();
      expect(normalizeMealPreOrderWeekdayAvailability(undefined)).toBeUndefined();
    });

    it('enabled false par défaut sauf true explicite ; 7 jours fail-open', () => {
      const out = normalizeMealPreOrderWeekdayAvailability({ schedule: [] });
      expect(out?.enabled).toBe(false);
      expect(out?.schedule).toHaveLength(7);
      expect(out?.schedule.every((d) => d.available)).toBe(true);
      expect(out?.unavailableDates).toEqual([]);
    });

    it('enabled true + jour disponible false', () => {
      const out = normalizeMealPreOrderWeekdayAvailability({
        enabled: true,
        schedule: [
          { dayOfWeek: 2, available: false },
          { dayOfWeek: 1, available: true },
        ],
      });
      expect(out?.enabled).toBe(true);
      expect(out?.schedule.find((d) => d.dayOfWeek === 2)?.available).toBe(false);
      expect(out?.schedule.find((d) => d.dayOfWeek === 1)?.available).toBe(true);
      // Jour non fourni → disponible
      expect(out?.schedule.find((d) => d.dayOfWeek === 0)?.available).toBe(true);
    });

    it('normalise unavailableDates triées et dédupliquées', () => {
      const out = normalizeMealPreOrderWeekdayAvailability({
        enabled: false,
        unavailableDates: ['2026-12-26', '2026-12-25', '2026-12-25'],
      });
      expect(out?.unavailableDates).toEqual(['2026-12-25', '2026-12-26']);
    });

    it('rejette dayOfWeek invalide', () => {
      expect(() =>
        normalizeMealPreOrderWeekdayAvailability({
          enabled: true,
          schedule: [{ dayOfWeek: 9, available: true }],
        }),
      ).toThrow();
    });

    it('rejette date exception invalide', () => {
      expect(() => normalizeUnavailableDateKeys(['2026-02-31'])).toThrow();
      expect(() => normalizeUnavailableDateKeys(['25/12/2026'])).toThrow();
    });
  });

  describe('serializeMealPreOrderWeekdayAvailabilityForApi', () => {
    it('undefined si doc vide', () => {
      expect(serializeMealPreOrderWeekdayAvailabilityForApi(null)).toBeUndefined();
      expect(serializeMealPreOrderWeekdayAvailabilityForApi({})).toBeUndefined();
    });

    it('sérialise enabled + schedule + unavailableDates', () => {
      const out = serializeMealPreOrderWeekdayAvailabilityForApi({
        enabled: true,
        schedule: [{ dayOfWeek: 3, available: false }],
        unavailableDates: ['2026-12-25'],
      });
      expect(out?.enabled).toBe(true);
      expect(out?.schedule.find((d) => d.dayOfWeek === 3)?.available).toBe(false);
      expect(out?.unavailableDates).toEqual(['2026-12-25']);
    });

    it('sérialise si seules des dates exception', () => {
      const out = serializeMealPreOrderWeekdayAvailabilityForApi({
        unavailableDates: ['2026-01-01'],
      });
      expect(out?.enabled).toBe(false);
      expect(out?.unavailableDates).toEqual(['2026-01-01']);
    });
  });

  describe('isMealPreOrderWeekdayAvailable', () => {
    it('autorise si calendrier absent ou disabled sans blackout', () => {
      const at = new Date('2026-03-03T12:00:00.000Z'); // mardi UTC
      expect(isMealPreOrderWeekdayAvailable(undefined, at, 'UTC')).toBe(true);
      expect(
        isMealPreOrderWeekdayAvailable(
          {
            enabled: false,
            schedule: defaultMealPreOrderWeekdaySchedule(),
            unavailableDates: [],
          },
          at,
          'UTC',
        ),
      ).toBe(true);
    });

    it('refuse le jour marked unavailable', () => {
      // 2026-03-03 = mardi (dayOfWeek 2) en UTC
      const at = new Date('2026-03-03T15:00:00.000Z');
      const schedule = defaultMealPreOrderWeekdaySchedule().map((d) =>
        d.dayOfWeek === 2 ? { ...d, available: false } : d,
      );
      expect(
        isMealPreOrderWeekdayAvailable(
          { enabled: true, schedule, unavailableDates: [] },
          at,
          'UTC',
        ),
      ).toBe(false);
      expect(
        isMealPreOrderWeekdayAvailable(
          { enabled: true, schedule, unavailableDates: [] },
          new Date('2026-03-02T15:00:00.000Z'), // lundi
          'UTC',
        ),
      ).toBe(true);
    });

    it('refuse une date exception même si weekday disponible / enabled false', () => {
      const at = new Date('2026-12-25T15:00:00.000Z');
      const schedule = defaultMealPreOrderWeekdaySchedule();
      expect(
        isMealPreOrderWeekdayAvailable(
          {
            enabled: true,
            schedule,
            unavailableDates: ['2026-12-25'],
          },
          at,
          'UTC',
        ),
      ).toBe(false);
      expect(
        isMealPreOrderWeekdayAvailable(
          {
            enabled: false,
            schedule,
            unavailableDates: ['2026-12-25'],
          },
          at,
          'UTC',
        ),
      ).toBe(false);
      expect(
        isMealPreOrderWeekdayAvailable(
          {
            enabled: false,
            schedule,
            unavailableDates: ['2026-12-25'],
          },
          new Date('2026-12-26T15:00:00.000Z'),
          'UTC',
        ),
      ).toBe(true);
    });
  });
});
