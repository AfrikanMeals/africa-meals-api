import {
  defaultMealPreOrderWeekdaySchedule,
  isMealPreOrderWeekdayAvailable,
  normalizeMealPreOrderWeekdayAvailability,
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

    it('rejette dayOfWeek invalide', () => {
      expect(() =>
        normalizeMealPreOrderWeekdayAvailability({
          enabled: true,
          schedule: [{ dayOfWeek: 9, available: true }],
        }),
      ).toThrow();
    });
  });

  describe('serializeMealPreOrderWeekdayAvailabilityForApi', () => {
    it('undefined si doc vide', () => {
      expect(serializeMealPreOrderWeekdayAvailabilityForApi(null)).toBeUndefined();
      expect(serializeMealPreOrderWeekdayAvailabilityForApi({})).toBeUndefined();
    });

    it('sérialise enabled + schedule', () => {
      const out = serializeMealPreOrderWeekdayAvailabilityForApi({
        enabled: true,
        schedule: [{ dayOfWeek: 3, available: false }],
      });
      expect(out?.enabled).toBe(true);
      expect(out?.schedule.find((d) => d.dayOfWeek === 3)?.available).toBe(false);
    });
  });

  describe('isMealPreOrderWeekdayAvailable', () => {
    it('autorise si calendrier absent ou disabled', () => {
      const at = new Date('2026-03-03T12:00:00.000Z'); // mardi UTC
      expect(isMealPreOrderWeekdayAvailable(undefined, at, 'UTC')).toBe(true);
      expect(
        isMealPreOrderWeekdayAvailable(
          { enabled: false, schedule: defaultMealPreOrderWeekdaySchedule() },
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
        isMealPreOrderWeekdayAvailable({ enabled: true, schedule }, at, 'UTC'),
      ).toBe(false);
      expect(
        isMealPreOrderWeekdayAvailable(
          { enabled: true, schedule },
          new Date('2026-03-02T15:00:00.000Z'), // lundi
          'UTC',
        ),
      ).toBe(true);
    });
  });
});
