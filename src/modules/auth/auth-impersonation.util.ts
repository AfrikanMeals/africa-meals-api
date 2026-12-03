/**
 * Construit l’URL d’échange impersonation sur le portail business.
 * Token déjà émis (one-shot) — ne pas logger le token en clair côté appelants.
 */
export function buildImpersonationExchangeUrl(
  portalBaseUrl: string,
  token: string,
): string {
  const base = String(portalBaseUrl ?? '')
    .trim()
    .replace(/\/+$/, '');
  const t = String(token ?? '').trim();
  if (!base || !t) {
    throw new Error('invalid_impersonation_exchange_url');
  }
  return `${base}/auth/impersonation?token=${encodeURIComponent(t)}`;
}

/** True si le JWT access/refresh porte les claims support. */
export function hasImpersonationClaims(payload: {
  imp?: unknown;
  impersonatorId?: unknown;
  impStoreId?: unknown;
}): boolean {
  return (
    payload?.imp === true &&
    Boolean(String(payload?.impersonatorId ?? '').trim()) &&
    Boolean(String(payload?.impStoreId ?? '').trim())
  );
}
