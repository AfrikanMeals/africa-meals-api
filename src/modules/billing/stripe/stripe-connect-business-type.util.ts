/**
 * Util pur — pas d’import `user.schema` (évite bcrypt / Nest au load Jest).
 * Aligné sur `UserTypeEnum.DELIVERY` / `PARTNER`.
 */
const USER_TYPE_DELIVERY = 'DELIVERY';
const USER_TYPE_PARTNER = 'PARTNER';

/** Comptes vendeurs / partenaires société : entreprise. */
export const STRIPE_CONNECT_BUSINESS_TYPE_COMPANY = 'company' as const;
/** Comptes livreurs / partenaires individu / vendeur particulier. */
export const STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL = 'individual' as const;

export type StripeConnectBusinessType =
  | typeof STRIPE_CONNECT_BUSINESS_TYPE_COMPANY
  | typeof STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL;

/**
 * Normalise une valeur client/API vers `company` | `individual`.
 * Retourne null si hors contrat (évite d’écrire un type Stripe invalide).
 */
export function normalizeStripeConnectBusinessType(
  raw?: string | null,
): StripeConnectBusinessType | null {
  const t = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (t === STRIPE_CONNECT_BUSINESS_TYPE_COMPANY) {
    return STRIPE_CONNECT_BUSINESS_TYPE_COMPANY;
  }
  if (t === STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL) {
    return STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL;
  }
  return null;
}

export type ResolveConnectBusinessTypeInput = {
  userType: string | null | undefined;
  /** Fiche partenaire `INDIVIDUAL` | `COMPANY`. */
  partnerAccountType?: string | null;
  /**
   * Choix vendeur au premier onboarding (body).
   * Ignoré par le caller si un compte Stripe existe déjà (type figé).
   */
  vendorPreferredBusinessType?: string | null;
  /** Persistance `user.stripeConnectBusinessType`. */
  persistedBusinessType?: string | null;
};

/**
 * Type Express Stripe selon rôle (+ choix vendeur Entreprise/Particulier).
 * Delivery → individual ; Partner → fiche ; Vendor → preferred → persisted → company.
 */
export function resolveConnectBusinessType(
  input: ResolveConnectBusinessTypeInput,
): StripeConnectBusinessType {
  const userType = String(input.userType ?? '')
    .trim()
    .toUpperCase();

  if (userType === USER_TYPE_DELIVERY) {
    return STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL;
  }

  // Partner Individu → Express individual ; Société / défaut → company.
  if (userType === USER_TYPE_PARTNER) {
    const t = String(input.partnerAccountType ?? '')
      .trim()
      .toUpperCase();
    if (t === 'INDIVIDUAL') return STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL;
    return STRIPE_CONNECT_BUSINESS_TYPE_COMPANY;
  }

  // Vendeur (et repli) : body onboarding → champ user → entreprise par défaut.
  return (
    normalizeStripeConnectBusinessType(input.vendorPreferredBusinessType) ??
    normalizeStripeConnectBusinessType(input.persistedBusinessType) ??
    STRIPE_CONNECT_BUSINESS_TYPE_COMPANY
  );
}
