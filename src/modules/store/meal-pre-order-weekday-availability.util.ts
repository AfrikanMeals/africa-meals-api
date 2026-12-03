import { BadRequestException } from '@nestjs/common';
import { zonedClock } from './store-working-hours.util';

export type MealPreOrderWeekdayDayInput = {
  dayOfWeek: number;
  available?: boolean;
};

export type MealPreOrderWeekdayAvailabilityInput = {
  enabled?: boolean;
  schedule?: MealPreOrderWeekdayDayInput[];
};

export type NormalizedMealPreOrderWeekdayAvailability = {
  enabled: boolean;
  schedule: Array<{
    dayOfWeek: number;
    available: boolean;
  }>;
};

/** Planning par défaut : 7 jours disponibles (rétrocompat avant restriction vendeur). */
export function defaultMealPreOrderWeekdaySchedule(): NormalizedMealPreOrderWeekdayAvailability['schedule'] {
  return Array.from({ length: 7 }, (_, dayOfWeek) => ({
    dayOfWeek,
    available: true,
  }));
}

/**
 * Normalise le calendrier précommande (0=dim … 6=sam).
 * Jour absent → `available: true` (fail-open tant que le vendeur n’a pas restreint).
 */
export function normalizeMealPreOrderWeekdayAvailability(
  input: MealPreOrderWeekdayAvailabilityInput | undefined | null,
): NormalizedMealPreOrderWeekdayAvailability | undefined {
  if (input === undefined || input === null) return undefined;
  const enabled = input.enabled === true;
  const scheduleInput = Array.isArray(input.schedule) ? input.schedule : [];
  const byDay = new Map<number, MealPreOrderWeekdayDayInput>();
  for (const row of scheduleInput) {
    const dow = Number(row.dayOfWeek);
    // Valider chaque entrée avant merge (évite dayOfWeek hors 0–6 silencieux).
    if (!Number.isInteger(dow) || dow < 0 || dow > 6) {
      throw new BadRequestException('invalid_pre_order_weekday');
    }
    byDay.set(dow, row);
  }
  const schedule = Array.from({ length: 7 }, (_, dayOfWeek) => {
    const row = byDay.get(dayOfWeek);
    if (!row) {
      return { dayOfWeek, available: true };
    }
    return {
      dayOfWeek,
      // Explicit false only ; undefined/null → disponible
      available: row.available !== false,
    };
  });
  return { enabled, schedule };
}

/** Sérialisation lecture API (meta / summary) — absent si doc vide. */
export function serializeMealPreOrderWeekdayAvailabilityForApi(
  doc: Record<string, unknown> | undefined | null,
): NormalizedMealPreOrderWeekdayAvailability | undefined {
  if (!doc || typeof doc !== 'object') return undefined;
  // Pas de schedule et enabled non défini → champ jamais configuré
  const rawSchedule = Array.isArray(doc.schedule) ? doc.schedule : [];
  if (rawSchedule.length === 0 && doc.enabled === undefined) {
    return undefined;
  }
  const enabled = doc.enabled === true;
  const schedule = Array.from({ length: 7 }, (_, dayOfWeek) => {
    const row = rawSchedule.find(
      (r) => Number((r as { dayOfWeek?: number }).dayOfWeek) === dayOfWeek,
    ) as Record<string, unknown> | undefined;
    if (!row) {
      return { dayOfWeek, available: true };
    }
    return {
      dayOfWeek,
      available: row.available !== false,
    };
  });
  return { enabled, schedule };
}

/**
 * Si le calendrier est activé, le jour civil boutique de `at` doit être `available`.
 * Calendrier absent / désactivé → toujours autorisé (fallback horaires côté client).
 */
export function isMealPreOrderWeekdayAvailable(
  availability: NormalizedMealPreOrderWeekdayAvailability | null | undefined,
  at: Date,
  timezone?: string | null,
): boolean {
  if (!availability?.enabled) return true;
  const { dayOfWeek } = zonedClock(at, timezone);
  const day = availability.schedule.find((row) => row.dayOfWeek === dayOfWeek);
  if (!day) return false;
  return day.available !== false;
}
