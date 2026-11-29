/**
 * Gate « pré-commande sans paiement immédiat ».
 * Désactivé globalement : le client doit payer au checkout (Stripe).
 * Les pré-commandes déjà `created` restent payables via le flux groupé / payment-intent.
 */
export const PRE_ORDER_PAYMENT_REQUIRED_CODE = 'pre_order_payment_required';

/** `false` = `POST /billing/pre-order-checkout` doit être rejeté. */
export function isDeferredPreOrderCheckoutEnabled(): boolean {
  return false;
}
