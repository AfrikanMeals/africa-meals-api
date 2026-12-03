import {
  buildImpersonationExchangeUrl,
  hasImpersonationClaims,
} from './auth-impersonation.util';

describe('auth-impersonation.util', () => {
  it('buildImpersonationExchangeUrl encode le token', () => {
    expect(
      buildImpersonationExchangeUrl(
        'https://business.wise-eat.com/',
        'abc+/=',
      ),
    ).toBe(
      'https://business.wise-eat.com/auth/impersonation?token=abc%2B%2F%3D',
    );
  });

  it('buildImpersonationExchangeUrl refuse base ou token vide', () => {
    expect(() => buildImpersonationExchangeUrl('', 't')).toThrow(
      'invalid_impersonation_exchange_url',
    );
  });

  it('hasImpersonationClaims exige imp + ids', () => {
    expect(
      hasImpersonationClaims({
        imp: true,
        impersonatorId: 'a',
        impStoreId: 's',
      }),
    ).toBe(true);
    expect(
      hasImpersonationClaims({
        imp: true,
        impersonatorId: '',
        impStoreId: 's',
      }),
    ).toBe(false);
    expect(hasImpersonationClaims({ imp: false })).toBe(false);
  });
});
