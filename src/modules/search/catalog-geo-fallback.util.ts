/**
 * Catalogue geo : les hors-rayon restent listés (`outOfRange`).
 * Fallback découverte seulement si aucun résultat **dans** le rayon (+ geo actif).
 */

export type CatalogGeoDiscoveryFallbackInput = {
  /** GPS plausible pour la région catalogue (après strip hors-marché). */
  geoActive: boolean;
  /** Total dans le rayon (hors-rayon exclus du compte ; 0 → fallback ranking). */
  nearbyTotal: number;
};

/** Active le repli « best sales / rated / visited » quand le rayon est vide. */
export function shouldUseCatalogGeoDiscoveryFallback(
  input: CatalogGeoDiscoveryFallbackInput,
): boolean {
  return Boolean(input.geoActive) && Number(input.nearbyTotal ?? 0) <= 0;
}

/**
 * Flag catalogue : distance connue et strictement au-delà du rayon.
 * Distance inconnue → false (pas de badge « hors rayon »).
 */
export function isCatalogOutOfRange(
  distanceKm: number | null | undefined,
  maxKm: number,
): boolean {
  if (distanceKm == null || !Number.isFinite(Number(distanceKm))) return false;
  const max = Number(maxKm);
  if (!Number.isFinite(max) || max <= 0) return false;
  return Number(distanceKm) > max;
}

/** Taille max du pool découverte (évite lookup orders sur tout le parc). */
export const CATALOG_GEO_DISCOVERY_CANDIDATE_LIMIT = 300;

/**
 * Score découverte (aligné reco trending stores) :
 * ventes × 2.2 + likes (visites/engagement) + note × 3.
 */
export function catalogDiscoveryRankScore(args: {
  orderCount: number;
  likeCount: number;
  averageRating: number;
}): number {
  const sales = Math.max(0, Number(args.orderCount) || 0);
  const likes = Math.max(0, Number(args.likeCount) || 0);
  const rating = Math.max(0, Number(args.averageRating) || 0);
  return sales * 2.2 + likes + rating * 3;
}
