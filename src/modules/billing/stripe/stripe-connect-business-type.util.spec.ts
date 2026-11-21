import {
  normalizeStripeConnectBusinessType,
  resolveConnectBusinessType,
  STRIPE_CONNECT_BUSINESS_TYPE_COMPANY,
  STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL,
} from './stripe-connect-business-type.util';

describe('stripe-connect-business-type.util', () => {
  describe('normalizeStripeConnectBusinessType', () => {
    it('accepte company / individual (case-insensitive)', () => {
      expect(normalizeStripeConnectBusinessType('company')).toBe(
        STRIPE_CONNECT_BUSINESS_TYPE_COMPANY,
      );
      expect(normalizeStripeConnectBusinessType('INDIVIDUAL')).toBe(
        STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL,
      );
      expect(normalizeStripeConnectBusinessType(' Individual ')).toBe(
        STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL,
      );
    });

    it('rejette les valeurs hors contrat', () => {
      expect(normalizeStripeConnectBusinessType('')).toBeNull();
      expect(normalizeStripeConnectBusinessType(null)).toBeNull();
      expect(normalizeStripeConnectBusinessType('sole_prop')).toBeNull();
      expect(normalizeStripeConnectBusinessType('COMPANY_LLC')).toBeNull();
    });
  });

  describe('resolveConnectBusinessType', () => {
    it('livreur → always individual', () => {
      expect(
        resolveConnectBusinessType({
          userType: 'DELIVERY',
          vendorPreferredBusinessType: 'company',
          persistedBusinessType: 'company',
        }),
      ).toBe(STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL);
    });

    it('partner INDIVIDUAL → individual ; sinon company', () => {
      expect(
        resolveConnectBusinessType({
          userType: 'PARTNER',
          partnerAccountType: 'INDIVIDUAL',
        }),
      ).toBe(STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL);
      expect(
        resolveConnectBusinessType({
          userType: 'PARTNER',
          partnerAccountType: 'COMPANY',
        }),
      ).toBe(STRIPE_CONNECT_BUSINESS_TYPE_COMPANY);
      expect(
        resolveConnectBusinessType({
          userType: 'PARTNER',
          partnerAccountType: null,
        }),
      ).toBe(STRIPE_CONNECT_BUSINESS_TYPE_COMPANY);
    });

    it('vendeur défaut → company', () => {
      expect(
        resolveConnectBusinessType({
          userType: 'VENDOR',
        }),
      ).toBe(STRIPE_CONNECT_BUSINESS_TYPE_COMPANY);
    });

    it('vendeur preferred body → individual', () => {
      expect(
        resolveConnectBusinessType({
          userType: 'VENDOR',
          vendorPreferredBusinessType: 'individual',
        }),
      ).toBe(STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL);
    });

    it('vendeur preferred company écrase persisted individual', () => {
      expect(
        resolveConnectBusinessType({
          userType: 'VENDOR',
          vendorPreferredBusinessType: 'company',
          persistedBusinessType: 'individual',
        }),
      ).toBe(STRIPE_CONNECT_BUSINESS_TYPE_COMPANY);
    });

    it('vendeur sans preferred → persisted', () => {
      expect(
        resolveConnectBusinessType({
          userType: 'VENDOR',
          persistedBusinessType: 'individual',
        }),
      ).toBe(STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL);
    });

    it('preferred invalide → fallback persisted puis company', () => {
      expect(
        resolveConnectBusinessType({
          userType: 'VENDOR',
          vendorPreferredBusinessType: 'nope',
          persistedBusinessType: 'individual',
        }),
      ).toBe(STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL);
      expect(
        resolveConnectBusinessType({
          userType: 'VENDOR',
          vendorPreferredBusinessType: 'nope',
          persistedBusinessType: 'nope',
        }),
      ).toBe(STRIPE_CONNECT_BUSINESS_TYPE_COMPANY);
    });
  });
});
