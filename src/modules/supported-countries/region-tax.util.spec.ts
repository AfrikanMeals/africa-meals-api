import {
  countryCodeFromOrderDeliverySnapshot,
  countryCodeFromUserDefaultAddress,
  extractStoreTaxRules,
  resolveEffectiveTaxRules,
  resolveOrderOperatingRegionCode,
  resolveStoreTaxCountryCode,
} from './region-tax.util';
import type { RegionTaxRule } from './region-tax.constants';

const regionTps: RegionTaxRule = {
  name: 'TPS',
  feeType: 'percent',
  feeValue: 5,
  modules: ['order'],
};

const storeTva: RegionTaxRule = {
  name: 'TVA boutique',
  feeType: 'percent',
  feeValue: 19.25,
  modules: ['order'],
};

describe('region-tax.util', () => {
  it('resolveEffectiveTaxRules uses store rules when non-empty', () => {
    expect(
      resolveEffectiveTaxRules({
        storeTaxes: [storeTva],
        regionTaxes: [regionTps],
      }),
    ).toEqual([storeTva]);
  });

  it('resolveEffectiveTaxRules falls back to region when store taxes empty', () => {
    expect(
      resolveEffectiveTaxRules({
        storeTaxes: [],
        regionTaxes: [regionTps],
      }),
    ).toEqual([regionTps]);
  });

  it('resolveEffectiveTaxRules keeps a 0% store rule as override', () => {
    const zero: RegionTaxRule = {
      name: 'Exonération',
      feeType: 'percent',
      feeValue: 0,
      modules: ['order'],
    };
    expect(
      resolveEffectiveTaxRules({
        storeTaxes: [zero],
        regionTaxes: [regionTps],
      }),
    ).toEqual([zero]);
  });

  it('extractStoreTaxRules normalizes store.taxes', () => {
    expect(
      extractStoreTaxRules({
        taxes: [
          {
            name: 'TVA',
            feeType: 'percent',
            feeValue: 10,
            modules: ['order'],
          },
        ],
      }),
    ).toEqual([
      {
        name: 'TVA',
        feeType: 'percent',
        feeValue: 10,
        modules: ['order'],
      },
    ]);
    expect(extractStoreTaxRules({})).toEqual([]);
  });

  it('resolveStoreTaxCountryCode falls back to store phone', () => {
    expect(
      resolveStoreTaxCountryCode({
        phoneNumber: '+237651796157',
        currency: 'XAF',
      }),
    ).toBe('CM');
  });

  it('countryCodeFromOrderDeliverySnapshot reads delivery snapshot', () => {
    expect(
      countryCodeFromOrderDeliverySnapshot({
        deliveryAddressSnapshot: { countryCode: 'CM' },
      }),
    ).toBe('CM');
  });

  it('countryCodeFromUserDefaultAddress picks default address', () => {
    expect(
      countryCodeFromUserDefaultAddress({
        addresses: [
          { countryCode: 'CA' },
          { isDefault: true, countryCode: 'CM' },
        ],
      }),
    ).toBe('CM');
  });

  it('resolveOrderOperatingRegionCode uses delivery snapshot when store region missing', () => {
    expect(
      resolveOrderOperatingRegionCode({
        store: { currency: 'XAF' },
        deliveryAddressSnapshot: { countryCode: 'CM' },
      }),
    ).toBe('CM');
  });

  it('resolveOrderOperatingRegionCode prefers store region when set', () => {
    expect(
      resolveOrderOperatingRegionCode({
        store: { region: 'CA' },
        deliveryAddressSnapshot: { countryCode: 'CM' },
      }),
    ).toBe('CA');
  });
});
