import { BadRequestException } from '@nestjs/common';
import { isValidIanaTimezone, zonedClock } from './store-working-hours.util';

export type MealPreOrderWeekdayDayInput = {
  dayOfWeek: number;
  available?: boolean;
};

export type MealPreOrderWeekdayAvailabilityInput = {
  enabled?: boolean;
  schedule?: MealPreOrderWeekdayDayInput[];
  /** Dates civiles YYYY-MM-DD indisponibles (exceptions / jours fériés). */
  unavailableDates?: string[];
};

export type NormalizedMealPreOrderWeekdayAvailability = {
  enabled: boolean;
  schedule: Array<{
    dayOfWeek: number;
    available: boolean;
  }>;
  unavailableDates: string[];
};

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** Plafond anti-abus : ~1 an de blackouts. */
const MAX_UNAVAILABLE_DATES = 366;

/** Planning par défaut : 7 jours disponibles (rétrocompat avant restriction vendeur). */
export function defaultMealPreOrderWeekdaySchedule(): NormalizedMealPreOrderWeekdayAvailability['schedule'] {
  return Array.from({ length: 7 }, (_, dayOfWeek) => ({
    dayOfWeek,
    available: true,
  }));
}

/**
 * Valide et déduplique des clés YYYY-MM-DD (ordre croissant).
 * Rejette format invalide ou date calendaire impossible.
 */
export function normalizeUnavailableDateKeys(
  raw: unknown,
): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new BadRequestException('invalid_pre_order_unavailable_dates');
  }
  const seen = new Set<string>();
  for (const item of raw) {
    const key = String(item ?? '').trim();
    if (!DATE_KEY_RE.test(key)) {
      throw new BadRequestException('invalid_pre_order_unavailable_date');
    }
    const [ys, ms, ds] = key.split('-');
    const y = Number(ys);
    const m = Number(ms);
    const d = Number(ds);
    // Vérifie que la date existe (ex. 2026-02-31 invalide).
    const probe = new Date(Date.UTC(y, m - 1, d));
    if (
      probe.getUTCFullYear() !== y ||
      probe.getUTCMonth() !== m - 1 ||
      probe.getUTCDate() !== d
    ) {
      throw new BadRequestException('invalid_pre_order_unavailable_date');
    }
    seen.add(key);
  }
  if (seen.size > MAX_UNAVAILABLE_DATES) {
    throw new BadRequestException('pre_order_unavailable_dates_limit');
  }
  return Array.from(seen).sort();
}

/**
 * Date civile boutique (YYYY-MM-DD) pour un instant UTC.
 */
export function zonedLocalDateKey(
  at: Date,
  timezone?: string | null,
): string {
  const tz =
    timezone && isValidIanaTimezone(timezone) ? timezone.trim() : 'UTC';
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  // en-CA → YYYY-MM-DD
  return fmt.format(at);
}

/**
 * Normalise le calendrier précommande (0=dim … 6=sam) + dates exception.
 * Jour absent → `available: true` (fail-open tant que le vendeur n’a pas restreint).
 */
export function normalizeMealPreOrderWeekdayAvailability(
  input: MealPreOrderWeekdayAvailabilityInput | undefined | null,
): NormalizedMealPreOrderWeekdayAvailability | undefined {
  if (input === undefined || input === null) return undefined;
  const enabled = input.enabled === true;
  const unavailableDates = normalizeUnavailableDateKeys(input.unavailableDates);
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
  return { enabled, schedule, unavailableDates };
}

/** Sérialisation lecture API (meta / summary) — absent si doc vide. */
export function serializeMealPreOrderWeekdayAvailabilityForApi(
  doc: Record<string, unknown> | undefined | null,
): NormalizedMealPreOrderWeekdayAvailability | undefined {
  if (!doc || typeof doc !== 'object') return undefined;
  const rawSchedule = Array.isArray(doc.schedule) ? doc.schedule : [];
  let unavailableDates: string[] = [];
  try {
    unavailableDates = normalizeUnavailableDateKeys(doc.unavailableDates);
  } catch {
    // Doc legacy / corrompue : ignorer blackouts invalides en lecture
    unavailableDates = [];
  }
  // Pas de schedule, enabled non défini, aucune exception → jamais configuré
  if (
    rawSchedule.length === 0 &&
    doc.enabled === undefined &&
    unavailableDates.length === 0
  ) {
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
  return { enabled, schedule, unavailableDates };
}

/**
 * Autorise un `scheduledAt` pour précommande :
 * 1) dates `unavailableDates` bloquent toujours (même si enabled=false) ;
 * 2) si enabled, le jour de semaine boutique doit être `available`.
 * Absent → toujours autorisé (fallback horaires côté client).
 */
export function isMealPreOrderWeekdayAvailable(
  availability: NormalizedMealPreOrderWeekdayAvailability | null | undefined,
  at: Date,
  timezone?: string | null,
): boolean {
  if (!availability) return true;
  // Exceptions calendaires (fériés, fermeture ponctuelle)
  const dateKey = zonedLocalDateKey(at, timezone);
  if (availability.unavailableDates.includes(dateKey)) {
    return false;
  }
  if (!availability.enabled) return true;
  const { dayOfWeek } = zonedClock(at, timezone);
  const day = availability.schedule.find((row) => row.dayOfWeek === dayOfWeek);
  if (!day) return false;
  return day.available !== false;
}
