import {
  isDeferredPreOrderCheckoutEnabled,
  PRE_ORDER_PAYMENT_REQUIRED_CODE,
} from './pre-order-deferred-checkout.util';

describe('pre-order-deferred-checkout.util', () => {
  it('désactive la réservation sans paiement', () => {
    expect(isDeferredPreOrderCheckoutEnabled()).toBe(false);
  });

  it('expose le code d’erreur API stable', () => {
    expect(PRE_ORDER_PAYMENT_REQUIRED_CODE).toBe('pre_order_payment_required');
  });
});
