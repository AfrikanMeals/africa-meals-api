import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { computePayoutFeeSplit } from '@modules/platform-fees/platform-fees.service';
import { PlatformFeesService } from '@modules/platform-fees/platform-fees.service';
import { PartnerAffiliationEarningsService } from '@modules/partner-subscriptions/partner-affiliation-earnings.service';
import { computePartnerPlanFeeAmount } from '@modules/partner-subscriptions/partner-plan-fee.util';
import { SubscriptionPlanOrderCommissionService } from '@modules/subscriptions/subscription-plan-order-commission.service';

/** Mappe une ligne plan Partner → settings payout fee plateforme. */
function partnerPayoutFeeSettingsFromRow(row: {
  mode?: string;
  fixed?: number;
  percent?: number;
  fallbackMode?: string;
  fallbackFixed?: number;
  fallbackPercent?: number;
}) {
  const fee = computePartnerPlanFeeAmount(row as never, 100);
  return {
    payoutFeeMode: fee.feeMode as 'fixed' | 'percent',
    payoutFeeFixed: fee.feeFixed,
    payoutFeePercent: fee.feePercent,
  };
}
import { resolvePortalAppBaseUrl, portalAudienceForUserType } from '@common/portal/portal-app-base-url.util';
import { AddressModel } from '@schemas/address.schema';
import {
  PartnerProfileModel,
} from '@schemas/partner-profile.schema';
import { StoreModel } from '@schemas/store.schema';
import { UserModel, UserTypeEnum } from '@schemas/user.schema';
import { Model, Types } from 'mongoose';
import {  type CountryCode,
  parsePhoneNumberFromString,
} from 'libphonenumber-js';
import { WsStripeConnectNotifyService } from '@modules/ws-notify/ws-stripe-connect-notify.service';
import { VendorStatusEmailService } from '@modules/vendor-emails/vendor-status-email.service';
import { StoreLaunchNotifierService } from '@modules/store/store-launch-notifier.service';
import { isStripeConnectOnboardingCompleteUser } from '@modules/billing/stripe/stripe-connect-visibility';
import {
  getPartnerBadgeDefinition,
  partnerBadgePayoutMethod,
  PartnerBadgeCode,
  resolveEffectivePartnerBadgeCode,
  resolvePartnerBadgePayoutPresentation,
  serializePartnerBadge,
  type PartnerBadgeSnapshot,
} from '@common/partner-badges/partner-badge.constants';
import {
  isStripePayoutNoBalanceError,
  parseStripeMinDelayDaysFromError,
  resolveStripePayoutDelayDays,
} from '@common/partner-badges/partner-badge-payout-schedule.util';
import { partnerPlanPayoutTimingLabel } from '@modules/partner-subscriptions/partner-plan-fee.util';
import {
  resolveStorePublicUrl,
} from '@common/catalog-public-url.util';
import {
  isStripeConnectRecipientType,
} from '@modules/billing/stripe/stripe-connect-recipient.util';
import { canSettleDeliveryConnectPayout } from '@modules/billing/stripe/stripe-connect-dual-role.util';
import {
  parsePlatformPayoutNumber,
  planMissingPayoutNumberAssignments,
  PLATFORM_PAYOUT_NUMBER_META_KEY,
} from '@modules/billing/stripe/stripe-connect-payout-number.util';
import {
  normalizeStripeConnectBusinessType,
  resolveConnectBusinessType,
  STRIPE_CONNECT_BUSINESS_TYPE_COMPANY,
  STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL,
  type StripeConnectBusinessType,
} from '@modules/billing/stripe/stripe-connect-business-type.util';
import Stripe = require('stripe');

type StripeClient = InstanceType<typeof Stripe>;

/** Alias locaux — même contrat que l’util (company / individual). */
const VENDOR_CONNECT_BUSINESS_TYPE = STRIPE_CONNECT_BUSINESS_TYPE_COMPANY;
const DELIVERY_CONNECT_BUSINESS_TYPE = STRIPE_CONNECT_BUSINESS_TYPE_INDIVIDUAL;

type ConnectBusinessType = StripeConnectBusinessType;

/**
 * Résout le type Express pour un user (+ fiche partenaire / préférence vendeur).
 * Wrapper mince autour de l’util pur (conservé pour call-sites internes).
 */
function resolveConnectBusinessTypeForUser(
  user: UserModel,
  partnerAccountType?: string | null,
  vendorPreferredBusinessType?: string | null,
): ConnectBusinessType {
  return resolveConnectBusinessType({
    userType: user.type,
    partnerAccountType,
    vendorPreferredBusinessType,
    persistedBusinessType: user.stripeConnectBusinessType,
  });
}

/** Pays Stripe Connect — plateforme opère au Canada (évite CM/SN + numéros hors CA). */
const STRIPE_CONNECT_ACCOUNT_COUNTRY = 'CA' as const;

/** MCC « Restaurants » (repas sur place / à emporter). */
const DEFAULT_RESTAURANT_MCC = '5812';
/** MCC « Courier Services » (livraison). */
const DEFAULT_DELIVERY_MCC = '4215';
/** MCC « Miscellaneous Business Services » (affiliation / partenaire). */
const DEFAULT_PARTNER_MCC = '7399';

/** Snapshot fiche partenaire pour prefill Connect. */
type PartnerProfilePrefill = {
  accountType?: string | null;
  individualName?: string | null;
  companyName?: string | null;
  taxNumber?: string | null;
  address?: string | null;
};

export type StripeConnectLifecycleStatus =
  | 'not_created'
  | 'incomplete'
  | 'pending_verification'
  | 'active'
  | 'restricted'
  | 'rejected';

export type StripeConnectStatus = {
  accountId: string | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  onboardingComplete: boolean;
  status: StripeConnectLifecycleStatus;
  businessType: ConnectBusinessType;
  country: string | null;
  defaultCurrency: string | null;
  requirementsDue: string[];
  requirementsPastDue: string[];
  disabledReason: string | null;
};

export type StripeConnectPayoutRow = {
  id: string;
  /** Numéro d’affichage plateforme (1, 2, 3…) — libellé UI « Payout #N ». */
  number: number | null;
  amount: number;
  currency: string;
  status: string;
  arrivalDate: string | null;
  createdAt: string;
  method: string;
  description: string | null;
};

export type StripeConnectBalance = {
  available: number;
  pending: number;
  currency: string;
};

export type StripeConnectPayoutEstimate = {
  available: number;
  pending: number;
  payoutFee: number;
  netPayout: number;
  currency: string;
  feeMode: 'fixed' | 'percent';
  feePercent: number;
  feeFixed: number;
  canRequestPayout: boolean;
  partnerBadge: PartnerBadgeSnapshot;
  payoutDelayDays: number;
  payoutMethod: 'instant' | 'standard';
  payoutTimingLabel: string;
  /** Présent si badge Diamond : Stripe autorise-t-il `method=instant` sur le compte bancaire ? */
  instantPayoutAvailable?: boolean;
};

type StripeAddressBlock = {
  line1: string;
  city?: string;
  postal_code?: string;
  state?: string;
  country: string;
};

type RepresentativePrefill = {
  email: string;
  first_name: string;
  last_name: string;
  phone?: string;
  address?: StripeAddressBlock;
};

type ConnectPrefill = {
  businessType: ConnectBusinessType;
  accountCountry: string;
  company: Record<string, unknown>;
  business_profile: Record<string, unknown>;
  /** Compte `individual` (livreur) — envoyé à `accounts.create`. */
  individual?: Record<string, unknown>;
  /** Représentant légal — via API Persons, comptes `company` uniquement. */
  representative: RepresentativePrefill;
};

/** Compte Connect Express tel que renvoyé par l’API Stripe (sans namespace `Stripe.Account`). */
type StripeConnectAccountRecord = {
  id: string;
  business_type?: string | null;
  country?: string | null;
  default_currency?: string | null;
  details_submitted?: boolean;
  payouts_enabled?: boolean;
  charges_enabled?: boolean;
  requirements?: {
    disabled_reason?: string | null;
    currently_due?: string[] | null;
    past_due?: string[] | null;
  } | null;
};

function splitFullName(fullName: string): {
  firstName: string;
  lastName: string;
} {
  const parts = String(fullName ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length <= 1) {
    const n = parts[0] || 'Propriétaire';
    return { firstName: n, lastName: n };
  }
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

function normalizeCountryCode(raw: string | undefined): string {
  const c = String(raw ?? 'CA')
    .trim()
    .toUpperCase();
  if (c.length === 2) return c;
  if (c === 'CANADA') return 'CA';
  if (c === 'USA' || c === 'UNITED STATES') return 'US';
  return 'CA';
}

/** Numéro E.164 valide pour Stripe, ou `undefined` (ne jamais envoyer un numéro rejeté par Stripe). */
function phoneToE164(
  raw: string | undefined,
  defaultRegion?: string,
): string | undefined {
  if (!raw?.trim()) return undefined;
  const s = raw.trim();
  const region = defaultRegion
    ? (normalizeCountryCode(defaultRegion) as CountryCode)
    : undefined;

  const candidates: string[] = [s];
  if (s.includes('_')) {
    const head = s.split('-')[0];
    const sep = head.indexOf('_');
    if (sep !== -1) {
      const cc = head.slice(0, sep).replace(/\D/g, '');
      const national = head.slice(sep + 1).replace(/\D/g, '');
      if (cc && national) candidates.push(`+${cc}${national}`);
    }
  }
  if (!s.startsWith('+')) {
    const digits = s.replace(/\D/g, '');
    if (digits) candidates.push(`+${digits}`);
  }

  for (const candidate of candidates) {
    let parsed = parsePhoneNumberFromString(candidate);
    if (!parsed?.isValid() && region) {
      parsed = parsePhoneNumberFromString(candidate, region);
    }
    if (parsed?.isValid()) {
      return parsed.format('E.164');
    }
  }
  return undefined;
}

/** Téléphone prérempli Stripe : uniquement numéros canadiens valides (E.164). */
function phoneToE164ForStripeConnect(
  raw: string | undefined,
): string | undefined {
  const e164 = phoneToE164(raw, STRIPE_CONNECT_ACCOUNT_COUNTRY);
  if (!e164) return undefined;
  const parsed = parsePhoneNumberFromString(e164);
  if (parsed?.country !== STRIPE_CONNECT_ACCOUNT_COUNTRY) {
    return undefined;
  }
  return e164;
}

const CA_PROVINCE_CODES = new Set([
  'AB',
  'BC',
  'MB',
  'NB',
  'NL',
  'NS',
  'NT',
  'NU',
  'ON',
  'PE',
  'QC',
  'SK',
  'YT',
]);

const CA_PROVINCE_NAMES: Record<string, string> = {
  alberta: 'AB',
  'british columbia': 'BC',
  colombiebritannique: 'BC',
  manitoba: 'MB',
  'new brunswick': 'NB',
  'nouveau-brunswick': 'NB',
  'newfoundland and labrador': 'NL',
  terreneuve: 'NL',
  'nova scotia': 'NS',
  'nouvelle-ecosse': 'NS',
  'northwest territories': 'NT',
  'northwest territory': 'NT',
  nunavut: 'NU',
  ontario: 'ON',
  'prince edward island': 'PE',
  quebec: 'QC',
  québec: 'QC',
  saskatchewan: 'SK',
  yukon: 'YT',
};

function resolveCanadianProvinceCode(text: string): string | undefined {
  const lower = text.toLowerCase();
  for (const [name, code] of Object.entries(CA_PROVINCE_NAMES)) {
    if (lower.includes(name)) return code;
  }
  const codeMatch = text.match(/\b(AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT)\b/i);
  if (codeMatch && CA_PROVINCE_CODES.has(codeMatch[1].toUpperCase())) {
    return codeMatch[1].toUpperCase();
  }
  return undefined;
}

/** Code postal canadien (A1A 1A1). Retourne undefined si invalide (ex. adresse hors CA). */
function normalizeCanadianPostalCode(
  raw: string | undefined | null,
): string | undefined {
  if (raw == null || typeof raw !== 'string') return undefined;
  const compact = raw.trim().replace(/\s+/g, '').toUpperCase();
  if (
    !/^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/.test(
      compact,
    )
  ) {
    return undefined;
  }
  return `${compact.slice(0, 3)} ${compact.slice(3)}`;
}

/** Adresse Express Connect (toujours CA) — retire code postal / province invalides. */
function sanitizeCanadianConnectAddress(
  block: StripeAddressBlock,
): StripeAddressBlock | undefined {
  const line1 = block.line1?.trim();
  if (!line1) return undefined;

  const postal_code = normalizeCanadianPostalCode(block.postal_code);
  let state = block.state?.trim().toUpperCase();
  if (state && !CA_PROVINCE_CODES.has(state)) {
    state = undefined;
  }

  return {
    line1: line1.slice(0, 200),
    country: STRIPE_CONNECT_ACCOUNT_COUNTRY,
    ...(block.city?.trim()
        ? { city: block.city.trim().slice(0, 100) }
        : {}),
    ...(postal_code ? { postal_code } : {}),
    ...(state ? { state } : {}),
  };
}

/** URL publique du site (Stripe `business_profile.url`) — doit être https://… */
function normalizeStripeBusinessUrl(raw: unknown): string | undefined {
  if (raw == null || typeof raw !== 'string') return undefined;
  const t = raw.trim();
  if (!t) return undefined;
  if (!/^https?:\/\//i.test(t)) return `https://${t.replace(/^\/+/, '')}`;
  return t;
}

/** Adresse boutique → champs Stripe (rue, ville, province QC, code postal). */
function buildAddressBlock(
  addr: AddressModel | undefined,
  storeLine?: string,
  countryFallback = 'CA',
  forceAccountCountry?: string,
): StripeAddressBlock | undefined {
  const rawLine =
    (typeof addr?.address === 'string' && addr.address.trim()) ||
    (typeof storeLine === 'string' && storeLine.trim()) ||
    undefined;
  if (!rawLine) return undefined;

  const accountCountry = normalizeCountryCode(
    forceAccountCountry ?? addr?.countryCode ?? countryFallback,
  );
  let city = typeof addr?.city === 'string' ? addr.city.trim() : undefined;
  let postal_code = addr?.zipCode?.trim();
  let state: string | undefined;
  let street = rawLine;

  if (accountCountry === 'CA') {
    state = resolveCanadianProvinceCode(rawLine);
    const postalMatch = rawLine.match(/([A-Za-z]\d[A-Za-z])\s*(\d[A-Za-z]\d)/i);
    if (postalMatch) {
      postal_code = `${postalMatch[1].toUpperCase()} ${postalMatch[2].toUpperCase()}`;
    }

    let work = rawLine.replace(/,?\s*Canada\s*$/i, '').trim();
    if (postal_code) {
      work = work
        .replace(new RegExp(postal_code.replace(' ', '\\s*'), 'i'), '')
        .trim();
    }
    if (state) {
      for (const [name, code] of Object.entries(CA_PROVINCE_NAMES)) {
        work = work.replace(new RegExp(`\\b${name}\\b`, 'gi'), ' ');
      }
      work = work.replace(new RegExp(`\\b${state}\\b`, 'gi'), ' ');
    }
    work = work.replace(/\s+/g, ' ').replace(/,\s*,/g, ',').trim();

    const segments = work
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (segments.length >= 1) {
      street = segments[0];
      if (!city && segments.length >= 2) {
        const candidate = segments[1];
        if (!resolveCanadianProvinceCode(candidate)) {
          city = candidate;
        }
      }
    }
    street = street.replace(/\s+/g, ' ').trim();
    if (!state) {
      state = resolveCanadianProvinceCode(rawLine);
    }
    postal_code = normalizeCanadianPostalCode(postal_code);
  } else {
    street = rawLine;
  }

  return {
    line1: street.slice(0, 200),
    ...(city ? { city: city.slice(0, 100) } : {}),
    ...(postal_code ? { postal_code } : {}),
    ...(state ? { state } : {}),
    country: accountCountry,
  };
}

function buildVendorPrefill(
  user: UserModel,
  store: (StoreModel & { address?: AddressModel }) | null,
  businessWebsiteUrl?: string,
  userAddress?: AddressModel | null,
  partnerProfile?: PartnerProfilePrefill | null,
  /** Choix vendeur au create — ignoré si compte déjà existant (caller). */
  vendorPreferredBusinessType?: string | null,
): ConnectPrefill {
  const isDelivery = user.type === UserTypeEnum.DELIVERY;
  const isPartner = user.type === UserTypeEnum.PARTNER;
  const businessType = resolveConnectBusinessTypeForUser(
    user,
    partnerProfile?.accountType,
    vendorPreferredBusinessType,
  );
  const partnerDisplay =
    String(partnerProfile?.companyName ?? '').trim() ||
    String(partnerProfile?.individualName ?? '').trim();
  const businessName = isDelivery
    ? user.fullName?.trim() || 'Livreur Wise Eat'
    : isPartner
      ? partnerDisplay || user.fullName?.trim() || 'Partenaire Wise Eat'
      : store?.name?.trim() || user.fullName?.trim() || 'Restaurant Wise Eat';
  const accountEmail = user.email?.trim() || '';
  const phoneE164 =
    phoneToE164ForStripeConnect(user.phoneNumber) ||
    phoneToE164ForStripeConnect(store?.phoneNumber);
  const { firstName, lastName } = splitFullName(
    isPartner && partnerProfile?.individualName?.trim()
      ? partnerProfile.individualName.trim()
      : user.fullName,
  );
  // Adresse : boutique → fiche partenaire (texte) → adresse user.
  const partnerAddressAsModel = partnerProfile?.address?.trim()
    ? ({ address: partnerProfile.address.trim() } as AddressModel)
    : null;
  const addressBlockRaw = buildAddressBlock(
    (store?.address as AddressModel | undefined) ??
      partnerAddressAsModel ??
      userAddress ??
      undefined,
    undefined,
    STRIPE_CONNECT_ACCOUNT_COUNTRY,
    STRIPE_CONNECT_ACCOUNT_COUNTRY,
  );
  const addressBlock = addressBlockRaw
    ? sanitizeCanadianConnectAddress(addressBlockRaw)
    : undefined;
  const accountCountry = STRIPE_CONNECT_ACCOUNT_COUNTRY;

  const productDescription = isDelivery
    ? 'Livraison de repas pour la plateforme Wise Eat. Versements liés aux courses effectuées.'
    : isPartner
      ? 'Affiliation et partenariats Wise Eat. Versements liés aux collaborations partenaires.'
      : store?.bio?.trim()
        ? `Restaurant et livraison de repas. ${store.bio.trim()} Les clients sont débités lors du passage de commande sur Wise Eat.`.slice(
            0,
            1000,
          )
        : 'Restaurant et livraison de repas sur Wise Eat. Les clients sont débités lors du passage de commande en ligne.';

  const company: Record<string, unknown> = {
    name: businessName.slice(0, 100),
    ...(phoneE164 ? { phone: phoneE164 } : {}),
    ...(addressBlock ? { address: addressBlock } : {}),
    ...(isPartner && partnerProfile?.taxNumber?.trim()
      ? { tax_id: partnerProfile.taxNumber.trim().slice(0, 20) }
      : {}),
  };

  const websiteUrl = normalizeStripeBusinessUrl(businessWebsiteUrl);

  const business_profile: Record<string, unknown> = {
    name: businessName.slice(0, 100),
    mcc: isDelivery
      ? DEFAULT_DELIVERY_MCC
      : isPartner
        ? DEFAULT_PARTNER_MCC
        : DEFAULT_RESTAURANT_MCC,
    product_description: productDescription,
    ...(websiteUrl ? { url: websiteUrl } : {}),
    ...(phoneE164 ? { support_phone: phoneE164 } : {}),
    ...(accountEmail ? { support_email: accountEmail } : {}),
  };

  const representative: RepresentativePrefill = {
    email: accountEmail,
    first_name: firstName,
    last_name: lastName,
    ...(phoneE164 ? { phone: phoneE164 } : {}),
    ...(addressBlock ? { address: addressBlock } : {}),
  };

  const useIndividual =
    businessType === DELIVERY_CONNECT_BUSINESS_TYPE;
  const individual: Record<string, unknown> | undefined = useIndividual
    ? {
        first_name: firstName,
        last_name: lastName,
        email: accountEmail,
        ...(phoneE164 ? { phone: phoneE164 } : {}),
        ...(addressBlock ? { address: addressBlock } : {}),
      }
    : undefined;

  return {
    businessType,
    accountCountry,
    company,
    business_profile,
    individual,
    representative,
  };
}

/** Message client (FR) — jamais de clé API ni message Stripe brut. */
function userFacingStripeConnectError(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const lower = msg.toLowerCase();
  if (/individual.*parameters.*business_type/i.test(msg)) {
    return 'stripe_connect_company_prefill_error';
  }
  if (
    /business_type|company|individual/i.test(lower) &&
    /invalid/i.test(lower)
  ) {
    return 'stripe_connect_company_prefill_error';
  }
  if (isStripeConnectAccountUnavailableError(error)) {
    return 'stripe_connect_account_unavailable';
  }
  return 'stripe_connect_create_failed';
}

function resolveConnectLifecycleStatus(
  account: StripeConnectAccountRecord | null,
): StripeConnectLifecycleStatus {
  if (!account) return 'not_created';
  const r = account.requirements;
  const disabled = r?.disabled_reason?.trim() || null;
  const currentlyDue = r?.currently_due ?? [];
  const pastDue = r?.past_due ?? [];

  if (disabled) {
    if (
      disabled.startsWith('rejected') ||
      disabled === 'listed' ||
      disabled.includes('rejected')
    ) {
      return 'rejected';
    }
    return 'restricted';
  }
  if (!account.details_submitted) return 'incomplete';
  if (pastDue.length > 0) {
    return !account.payouts_enabled ? 'restricted' : 'pending_verification';
  }
  if (currentlyDue.length > 0) {
    return !account.payouts_enabled ? 'restricted' : 'pending_verification';
  }
  if (isConnectFullyActive(account)) return 'active';
  if (account.details_submitted && !account.payouts_enabled) {
    return 'pending_verification';
  }
  return 'incomplete';
}

/** Compte Connect supprimé, révoqué ou inaccessible (sans exposer la clé API au client). */
function isStripeConnectAccountUnavailableError(error: unknown): boolean {
  const e = error as {
    type?: string;
    code?: string;
    statusCode?: number;
    message?: string;
    raw?: { code?: string };
  };
  const msg = typeof e?.message === 'string' ? e.message.toLowerCase() : '';
  const code = String(e?.code ?? e?.raw?.code ?? '').toLowerCase();
  if (e?.statusCode === 404) return true;
  if (code === 'account_invalid' || code === 'resource_missing') return true;
  if (msg.includes('does not have access to account')) return true;
  if (msg.includes('does not exist')) return true;
  if (msg.includes('application access may have been revoked')) return true;
  if (msg.includes('no such destination')) return true;
  if (msg.includes('no such account')) return true;
  return false;
}

function isConnectFullyActive(account: {
  details_submitted?: boolean;
  payouts_enabled?: boolean;
  charges_enabled?: boolean;
  requirements?: {
    disabled_reason?: string | null;
    currently_due?: string[] | null;
    past_due?: string[] | null;
  } | null;
}): boolean {
  const r = account.requirements;
  const noBlockingDue = !r?.currently_due?.length && !r?.past_due?.length;
  return !!(
    account.details_submitted &&
    account.payouts_enabled &&
    account.charges_enabled &&
    !r?.disabled_reason &&
    noBlockingDue
  );
}

/** Stripe refuse souvent `method=instant` sur comptes bancaires CAD / Express. */
function isInstantPayoutUnsupportedError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e);
  if (!/instant/i.test(msg)) return false;
  return (
    /not supported/i.test(msg) ||
    /unavailable/i.test(msg) ||
    /does not support/i.test(msg)
  );
}

@Injectable()
export class StripeConnectService {
  private readonly logger = new Logger(StripeConnectService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly platformFees: PlatformFeesService,
    private readonly planRegionalFees: SubscriptionPlanOrderCommissionService,
    @InjectModel(UserModel.name)
    private readonly userModel: Model<UserModel>,
    @InjectModel(StoreModel.name)
    private readonly storeModel: Model<StoreModel>,
    @InjectModel(PartnerProfileModel.name)
    private readonly partnerProfileModel: Model<PartnerProfileModel>,
    private readonly wsStripeConnectNotify: WsStripeConnectNotifyService,
    private readonly vendorStatusEmail: VendorStatusEmailService,
    @Inject(forwardRef(() => StoreLaunchNotifierService))
    private readonly storeLaunchNotifier: StoreLaunchNotifierService,
    @Inject(forwardRef(() => PartnerAffiliationEarningsService))
    private readonly partnerAffiliation: PartnerAffiliationEarningsService,
  ) {}

  private stripe(): StripeClient {
    const key = this.config.get<string>('STRIPE_SECRET_KEY')?.trim();
    if (!key) {
      throw new BadRequestException('stripe_not_configured');
    }
    return new Stripe(key);
  }

  /** Clé secrète Stripe présente (API utilisable). */
  isConfigured(): boolean {
    return Boolean(this.config.get<string>('STRIPE_SECRET_KEY')?.trim());
  }

  async retrieveAccount(
    accountId: string,
  ): Promise<StripeConnectAccountRecord> {
    return (await this.stripe().accounts.retrieve(
      accountId.trim(),
    )) as StripeConnectAccountRecord;
  }

  async createExpressAccount(params: {
    email: string;
    country: string;
    businessName: string;
  }): Promise<{ id: string }> {
    const country =
      params.country.trim().toUpperCase().slice(0, 2) ||
      STRIPE_CONNECT_ACCOUNT_COUNTRY;
    const account = (await this.stripe().accounts.create({
      type: 'express',
      country,
      email: params.email.trim(),
      business_type: VENDOR_CONNECT_BUSINESS_TYPE,
      capabilities: {
        card_payments: { requested: true },
        transfers: { requested: true },
      },
      business_profile: {
        name: params.businessName.trim() || 'Restaurant',
        mcc: DEFAULT_RESTAURANT_MCC,
      },
      company: {
        name: params.businessName.trim() || 'Restaurant',
      },
      metadata: { platform: 'wise-eat' },
    })) as StripeConnectAccountRecord;
    return { id: account.id };
  }

  async createAccountOnboardingLink(
    accountId: string,
    refreshUrl: string,
    returnUrl: string,
  ): Promise<{ url: string }> {
    const link = await this.stripe().accountLinks.create({
      account: accountId.trim(),
      type: 'account_onboarding',
      refresh_url: refreshUrl,
      return_url: returnUrl,
      collect: 'eventually_due',
    });
    if (!link.url) {
      throw new BadRequestException('stripe_onboarding_link_failed');
    }
    return { url: link.url };
  }

  /**
   * Rafraîchit les flags Connect en cache sur `users` depuis Stripe
   * (utile juste après l’onboarding avant webhook `account.updated`).
   */
  async refreshUserConnectFlagsFromStripe(
    ownerId: Types.ObjectId | string,
  ): Promise<void> {
    if (!this.isConfigured()) return;
    const oid =
      ownerId instanceof Types.ObjectId
        ? ownerId
        : new Types.ObjectId(String(ownerId));
    const doc = await this.userModel
      .findById(oid)
      .select('stripeConnectAccountId')
      .lean()
      .exec();
    const accountId = doc?.stripeConnectAccountId?.trim();
    if (!accountId) return;
    try {
      const account = (await this.stripe().accounts.retrieve(
        accountId,
      )) as StripeConnectAccountRecord;
      await this.syncAccountFlags(oid, account);
    } catch (e) {
      this.logger.warn(
        `Stripe Connect refresh skipped for user ${oid.toString()}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }

  async listBalanceTransactions(
    connectAccountId: string,
    opts: { limit?: number; startingAfter?: string },
  ) {
    const id = connectAccountId.trim();
    if (!id) {
      throw new BadRequestException('stripe_account_required');
    }
    const limit = Math.min(Math.max(opts.limit ?? 25, 1), 100);
    const startingAfter = opts.startingAfter?.trim();
    return this.stripe().balanceTransactions.list(
      {
        limit,
        ...(startingAfter ? { starting_after: startingAfter } : {}),
      },
      { stripeAccount: id },
    );
  }

  /** Vendeur, livreur ou partenaire (versements Stripe Connect user-scoped). */
  private assertConnectRecipient(user: UserModel) {
    if (!isStripeConnectRecipientType(user.type)) {
      throw new ForbiddenException('connect_recipient_only');
    }
  }

  private userId(user: UserModel): Types.ObjectId {
    const raw =
      (user as UserModel & { _id?: Types.ObjectId | string })._id ?? user.id;
    if (raw instanceof Types.ObjectId) return raw;
    return new Types.ObjectId(String(raw));
  }

  /**
   * Site web affiché sur l’onboarding Stripe (« Business website »).
   * Vendeur : page vitrine publique de la boutique (`PUBLIC_WEB_URL/stores/…`).
   * Livreur : URL plateforme (fallback env).
   */
  private resolveConnectBusinessWebsiteUrl(
    user: UserModel,
    store: (StoreModel & { address?: AddressModel }) | null,
  ): string | undefined {
    if (user.type === UserTypeEnum.VENDOR && store) {
      const storeId = String(
        (store as StoreModel & { _id?: Types.ObjectId | string })._id ?? '',
      ).trim();
      if (storeId) {
        return normalizeStripeBusinessUrl(
          resolveStorePublicUrl(
            this.resolvePublicWebUrl(),
            storeId,
            store.name,
          ),
        );
      }
    }

    const raw =
      this.config.get<string>('DASHBOARD_BASE_URL')?.trim() ||
      this.config.get<string>('STRIPE_CONNECT_BUSINESS_WEBSITE_URL')?.trim() ||
      this.config.get<string>('PUBLIC_WEB_URL')?.trim() ||
      this.config.get<string>('FRONTEND_URL')?.trim();
    return normalizeStripeBusinessUrl(raw);
  }

  /** Base vitrine catalogue (ex. https://wise-eat.com). */
  private resolvePublicWebUrl(): string {
    const url =
      this.config.get<string>('PUBLIC_WEB_URL')?.trim() ||
      this.config.get<string>('DASHBOARD_BASE_URL')?.trim() ||
      this.config.get<string>('FRONTEND_URL')?.trim() ||
      'https://wise-eat.com';
    return url.replace(/\/+$/, '');
  }

  /**
   * Return / refresh Connect selon le rôle (ADMIN → admin host, sinon business).
   * Overrides : audience-specific d’abord ; legacy STRIPE_CONNECT_*_URL uniquement pour admin
   * (évite de forcer tous les vendeurs vers admin.wise-eat.com).
   */
  private connectReturnUrls(
    userType?: string | null,
  ): { returnUrl: string; refreshUrl: string } {
    const getEnv = (key: string) => this.config.get<string>(key);
    const base = resolvePortalAppBaseUrl({ getEnv, userType });
    const audience = portalAudienceForUserType(userType);
    const pathReturn = `${base}/finances/versements?connect=return`;
    const pathRefresh = `${base}/finances/versements?connect=refresh`;
    // 1. Overrides dédiés par portail.
    if (audience === 'business') {
      return {
        returnUrl:
          getEnv('STRIPE_CONNECT_BUSINESS_RETURN_URL')?.trim() || pathReturn,
        refreshUrl:
          getEnv('STRIPE_CONNECT_BUSINESS_REFRESH_URL')?.trim() || pathRefresh,
      };
    }
    return {
      returnUrl:
        getEnv('STRIPE_CONNECT_ADMIN_RETURN_URL')?.trim() ||
        getEnv('STRIPE_CONNECT_RETURN_URL')?.trim() ||
        pathReturn,
      refreshUrl:
        getEnv('STRIPE_CONNECT_ADMIN_REFRESH_URL')?.trim() ||
        getEnv('STRIPE_CONNECT_REFRESH_URL')?.trim() ||
        pathRefresh,
    };
  }

  /** Retire un `stripeConnectAccountId` obsolète (compte supprimé côté Stripe). */
  private async clearStaleConnectAccount(
    userId: Types.ObjectId,
  ): Promise<void> {
    // Reset aussi le type d’entité pour permettre un nouveau choix Entreprise/Particulier.
    await this.userModel
      .updateOne(
        { _id: userId },
        {
          $set: {
            stripeConnectAccountId: null,
            stripeConnectChargesEnabled: false,
            stripeConnectPayoutsEnabled: false,
            stripeConnectDetailsSubmitted: false,
            stripeConnectDisabledReason: null,
            stripeConnectRequirementsDue: [],
            stripeConnectRequirementsPastDue: [],
            stripeConnectBusinessType: null,
          },
        },
      )
      .exec();
  }

  /**
   * Livreur avec compte Express créé en `company` (legacy) : supprime le compte
   * Stripe incomplet et repart sur `individual` à la prochaine création.
   */
  private async resetMisconfiguredDeliveryConnectAccount(
    user: UserModel,
    userId: Types.ObjectId,
    account: StripeConnectAccountRecord,
  ): Promise<boolean> {
    if (user.type !== UserTypeEnum.DELIVERY) return false;
    if (account.business_type === DELIVERY_CONNECT_BUSINESS_TYPE) return false;
    if (isConnectFullyActive(account)) return false;

    const accountId = account.id?.trim();
    if (!accountId) return false;

    this.logger.warn(
      `Resetting delivery Connect account ${accountId} (was business_type=${
        account.business_type ?? 'unknown'
      }) for user ${userId.toString()}`,
    );

    try {
      await this.stripe().accounts.del(accountId);
    } catch (e) {
      this.logger.warn(
        `Stripe Connect account delete skipped for ${accountId}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }

    await this.clearStaleConnectAccount(userId);
    return true;
  }

  private async primaryStoreForVendor(
    userId: Types.ObjectId,
  ): Promise<(StoreModel & { address?: AddressModel }) | null> {
    const store = await this.storeModel
      .findOne({ owner: userId })
      .populate<{ address: AddressModel }>('address')
      .sort({ createdAt: 1 })
      .lean()
      .exec();
    return store as (StoreModel & { address?: AddressModel }) | null;
  }

  private async computePayoutFeeForUser(
    user: UserModel,
    grossCents: number,
    fallbackCurrency = 'cad',
  ) {
    // Partner : barème payoutFeesByRegion du plan d’abonnement actif.
    if (user.type === UserTypeEnum.PARTNER) {
      const region =
        (
          await this.defaultAddressForUser(this.userId(user))
        )?.countryCode?.trim()
          .toUpperCase() || null;
      const row = await this.partnerAffiliation.resolvePayoutFeeRowForPartner(
        String(user._id),
        region,
      );
      if (row) {
        const fee = partnerPayoutFeeSettingsFromRow(row as never);
        return computePayoutFeeSplit(
          grossCents,
          fee,
          fallbackCurrency.toUpperCase(),
        );
      }
      return this.platformFees.computePayoutFeeFromSettings(
        grossCents,
        fallbackCurrency.toUpperCase(),
      );
    }
    const store = await this.primaryStoreForVendor(this.userId(user));
    const storeId = store?._id ? String(store._id) : '';
    if (storeId) {
      return this.planRegionalFees.computePayoutFeeSplitForStore(
        storeId,
        grossCents,
      );
    }
    return this.platformFees.computePayoutFeeFromSettings(
      grossCents,
      fallbackCurrency.toUpperCase(),
    );
  }

  private async defaultAddressForUser(
    userId: Types.ObjectId,
  ): Promise<AddressModel | null> {
    const doc = await this.userModel
      .findById(userId)
      .populate<{ addresses: AddressModel[] }>('addresses')
      .lean()
      .exec();
    const list = doc?.addresses;
    if (!Array.isArray(list) || list.length === 0) return null;
    const picked =
      list.find((a) => a && typeof a === 'object' && a.isDefault) ?? list[0];
    return picked && typeof picked === 'object' ? picked : null;
  }

  private async resolveConnectPrefillContext(user: UserModel): Promise<{
    store: (StoreModel & { address?: AddressModel }) | null;
    userAddress: AddressModel | null;
    partnerProfile: PartnerProfilePrefill | null;
  }> {
    const uid = this.userId(user);
    const store = await this.primaryStoreForVendor(uid);
    const userAddress =
      (user.type === UserTypeEnum.DELIVERY ||
        user.type === UserTypeEnum.PARTNER) &&
      !store
        ? await this.defaultAddressForUser(uid)
        : null;
    let partnerProfile: PartnerProfilePrefill | null = null;
    if (user.type === UserTypeEnum.PARTNER) {
      const doc = await this.partnerProfileModel
        .findOne({ user: uid })
        .select('accountType individualName companyName taxNumber address')
        .lean()
        .exec();
      if (doc) {
        partnerProfile = {
          accountType: (doc as { accountType?: string }).accountType ?? null,
          individualName:
            (doc as { individualName?: string }).individualName ?? null,
          companyName: (doc as { companyName?: string }).companyName ?? null,
          taxNumber: (doc as { taxNumber?: string }).taxNumber ?? null,
          address: (doc as { address?: string }).address ?? null,
        };
      }
    }
    return { store, userAddress, partnerProfile };
  }

  private buildPrefillForUser(
    user: UserModel,
    store: (StoreModel & { address?: AddressModel }) | null,
    userAddress: AddressModel | null,
    partnerProfile?: PartnerProfilePrefill | null,
    vendorPreferredBusinessType?: string | null,
  ): ConnectPrefill {
    return buildVendorPrefill(
      user,
      store,
      this.resolveConnectBusinessWebsiteUrl(user, store),
      userAddress,
      partnerProfile,
      vendorPreferredBusinessType,
    );
  }

  private async syncAccountFlags(
    userId: Types.ObjectId,
    account: StripeConnectAccountRecord,
  ): Promise<void> {
    const requirements = account.requirements;
    // Persiste le type Stripe réel pour status / prefill sans retrieve.
    const businessType =
      normalizeStripeConnectBusinessType(account.business_type) ?? undefined;
    await this.userModel
      .updateOne(
        { _id: userId },
        {
          $set: {
            stripeConnectAccountId: account.id,
            stripeConnectChargesEnabled: Boolean(account.charges_enabled),
            stripeConnectPayoutsEnabled: Boolean(account.payouts_enabled),
            stripeConnectDetailsSubmitted: Boolean(account.details_submitted),
            stripeConnectDisabledReason:
              requirements?.disabled_reason?.trim() || null,
            stripeConnectRequirementsDue: requirements?.currently_due ?? [],
            stripeConnectRequirementsPastDue: requirements?.past_due ?? [],
            ...(businessType ? { stripeConnectBusinessType: businessType } : {}),
          },
        },
      )
      .exec();

    if (account.payouts_enabled && account.id?.trim()) {
      const user = await this.userModel.findById(userId).exec();
      if (user) {
        await this.ensurePartnerBadgePayoutScheduleForUser(user);
      }
    }
  }

  /**
   * Comptes Express : après création, Stripe n’autorise plus que
   * `business_profile` (pas `company`, `email`, `business_type`).
   * Ces champs sont envoyés uniquement à `accounts.create`.
   */
  private buildExpressSafeUpdateBody(
    prefill: ConnectPrefill,
  ): Record<string, unknown> {
    return {
      business_profile: prefill.business_profile,
    };
  }

  /** Représentant légal (comptes `company` uniquement). */
  private async syncRepresentativePerson(
    accountId: string,
    prefill: ConnectPrefill,
  ): Promise<void> {
    if (prefill.businessType !== VENDOR_CONNECT_BUSINESS_TYPE) return;
    const rep = prefill.representative;
    if (!rep.email?.trim()) return;

    const stripe = this.stripe();
    const personPayload: Record<string, unknown> = {
      email: rep.email.trim(),
      first_name: rep.first_name,
      last_name: rep.last_name,
      ...(rep.phone ? { phone: rep.phone } : {}),
      ...(rep.address ? { address: rep.address } : {}),
      relationship: {
        representative: true,
        title: 'Propriétaire',
      },
    };

    try {
      const existing = await stripe.accounts.listPersons(accountId, {
        limit: 20,
      });
      const current = existing.data.find(
        (p) => p.relationship?.representative === true,
      );
      if (current?.id) {
        await stripe.accounts.updatePerson(
          accountId,
          current.id,
          personPayload,
        );
      } else {
        await stripe.accounts.createPerson(accountId, personPayload);
      }
    } catch (e) {
      this.logger.warn(
        `Stripe Connect representative person skipped for ${accountId}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }

  /** Pousse société, site web et adresse sur Stripe avant l’Account Link. */
  private async flushPrefillBeforeOnboardingLink(
    accountId: string,
    account: StripeConnectAccountRecord,
    user: UserModel,
    store: (StoreModel & { address?: AddressModel }) | null,
    userAddress: AddressModel | null,
    partnerProfile?: PartnerProfilePrefill | null,
  ): Promise<void> {
    const prefill = this.buildPrefillForUser(
      user,
      store,
      userAddress,
      partnerProfile,
    );
    const websiteUrl = prefill.business_profile.url as string | undefined;
    if (!websiteUrl) {
      this.logger.warn(
        'Stripe Connect: configure PUBLIC_WEB_URL (or store landing page) to prefill Business website',
      );
    }
    await this.stripe().accounts.update(
      accountId,
      this.buildExpressSafeUpdateBody(prefill),
    );
    // Persons API souvent indisponible sur Express — adresse société via onboarding Stripe.
    const addr = prefill.company.address as StripeAddressBlock | undefined;
    this.logger.log(
      `Stripe Connect prefill flushed for ${accountId} (website=${
        websiteUrl ?? 'none'
      }, province=${addr?.state ?? 'n/a'})`,
    );
  }

  private async syncPrefillToAccount(
    accountId: string,
    account: StripeConnectAccountRecord,
    user: UserModel,
    store: (StoreModel & { address?: AddressModel }) | null,
    userAddress: AddressModel | null,
    partnerProfile?: PartnerProfilePrefill | null,
  ): Promise<StripeConnectAccountRecord> {
    if (isConnectFullyActive(account)) {
      return account;
    }
    try {
      await this.flushPrefillBeforeOnboardingLink(
        accountId,
        account,
        user,
        store,
        userAddress,
        partnerProfile,
      );
      const refreshed = (await this.stripe().accounts.retrieve(
        accountId,
      )) as StripeConnectAccountRecord;
      return refreshed;
    } catch (e) {
      this.logger.warn(
        `Stripe Connect prefill update skipped: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      return account;
    }
  }

  private statusFromAccount(
    account: StripeConnectAccountRecord | null,
    user?: UserModel,
  ): StripeConnectStatus {
    const defaultBusinessType = user
      ? resolveConnectBusinessTypeForUser(user)
      : VENDOR_CONNECT_BUSINESS_TYPE;
    if (!account) {
      return {
        accountId: null,
        chargesEnabled: false,
        payoutsEnabled: false,
        detailsSubmitted: false,
        onboardingComplete: false,
        status: 'not_created',
        businessType: defaultBusinessType,
        country: null,
        defaultCurrency: null,
        requirementsDue: [],
        requirementsPastDue: [],
        disabledReason: null,
      };
    }
    const requirements = account.requirements;
    return {
      accountId: account.id,
      chargesEnabled: Boolean(account.charges_enabled),
      payoutsEnabled: Boolean(account.payouts_enabled),
      detailsSubmitted: Boolean(account.details_submitted),
      onboardingComplete: isConnectFullyActive(account),
      status: resolveConnectLifecycleStatus(account),
      businessType:
        account.business_type === DELIVERY_CONNECT_BUSINESS_TYPE ||
        account.business_type === VENDOR_CONNECT_BUSINESS_TYPE
          ? account.business_type
          : defaultBusinessType,
      country: account.country ?? null,
      defaultCurrency: account.default_currency ?? null,
      requirementsDue: requirements?.currently_due ?? [],
      requirementsPastDue: requirements?.past_due ?? [],
      disabledReason: requirements?.disabled_reason?.trim() || null,
    };
  }

  private pushConnectStatusRealtime(
    userId: Types.ObjectId,
    status: StripeConnectStatus,
  ): void {
    this.wsStripeConnectNotify.notifyVendorConnectStatus(
      userId.toString(),
      status as unknown as Record<string, unknown>,
    );
  }

  /** Webhook `account.updated` — synchronise le statut vendeur + push WS + e-mail. */
  async handleAccountUpdated(
    account: StripeConnectAccountRecord,
  ): Promise<void> {
    const accountId = account.id;
    const user = await this.userModel
      .findOne({ stripeConnectAccountId: accountId })
      .exec();
    if (!user) return;
    const uid = this.userId(user);
    const wasOnboarded = isStripeConnectOnboardingCompleteUser(user);
    const previousStatus = this.statusFromAccount(
      this.cachedConnectAccountFromUser(user, accountId),
      user,
    ).status;
    await this.syncAccountFlags(uid, account);
    const status = this.statusFromAccount(account, user);
    this.pushConnectStatusRealtime(uid, status);
    this.logger.log(
      `Stripe Connect account.updated synced for user ${uid} (status=${status.status})`,
    );
    const isOnboarded = isConnectFullyActive(account);
    if (
      !wasOnboarded &&
      isOnboarded &&
      user.type === UserTypeEnum.VENDOR
    ) {
      this.storeLaunchNotifier.scheduleNotifyForOwnerStores(uid.toString());
    }
    if (previousStatus !== status.status) {
      void this.emailConnectStatusChange(
        user,
        previousStatus,
        status,
        account,
      ).catch((e) =>
        this.logger.warn(
          `stripe connect status email: ${
            e instanceof Error ? e.message : String(e)
          }`,
        ),
      );
    }
  }

  private cachedConnectAccountFromUser(
    user: UserModel,
    accountId: string,
  ): StripeConnectAccountRecord {
    return {
      id: accountId,
      charges_enabled: user.stripeConnectChargesEnabled,
      payouts_enabled: user.stripeConnectPayoutsEnabled,
      details_submitted: user.stripeConnectDetailsSubmitted,
      requirements: {
        disabled_reason: user.stripeConnectDisabledReason ?? null,
        currently_due: user.stripeConnectRequirementsDue ?? [],
        past_due: user.stripeConnectRequirementsPastDue ?? [],
      },
    };
  }

  private async emailConnectStatusChange(
    user: UserModel,
    previousStatus: StripeConnectLifecycleStatus,
    status: StripeConnectStatus,
    account: StripeConnectAccountRecord,
  ): Promise<void> {
    const action = await this.createConnectEmailActionLink(account, user.type);
    await this.vendorStatusEmail.notifyStripeConnectStatusChange({
      userId: this.userId(user).toString(),
      recipientRole:
        user.type === UserTypeEnum.DELIVERY ? 'delivery' : 'vendor',
      previousStatus,
      newStatus: status.status,
      actionUrl: action?.url ?? null,
      actionLabel: action?.label ?? null,
      disabledReason: status.disabledReason,
    });
  }

  private async createConnectEmailActionLink(
    account: StripeConnectAccountRecord,
    userType?: string | null,
  ): Promise<{ url: string; label: string } | null> {
    const accountId = account.id?.trim();
    if (!accountId) return null;
    if (resolveConnectLifecycleStatus(account) === 'rejected') return null;

    const stripe = this.stripe();
    const { returnUrl, refreshUrl } = this.connectReturnUrls(userType);

    if (isConnectFullyActive(account)) {
      try {
        const login = await stripe.accounts.createLoginLink(accountId);
        if (login.url) {
          return {
            url: login.url,
            label: 'Ouvrir mon tableau de bord Stripe',
          };
        }
      } catch (e) {
        this.logger.warn(
          `Stripe Connect email login link failed for ${accountId}: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
      return null;
    }

    const linkType: 'account_onboarding' | 'account_update' =
      account.details_submitted ? 'account_update' : 'account_onboarding';
    try {
      const link = await stripe.accountLinks.create({
        account: accountId,
        type: linkType,
        return_url: returnUrl,
        refresh_url: refreshUrl,
        collect: 'eventually_due',
      });
      if (!link.url) return null;
      return {
        url: link.url,
        label:
          linkType === 'account_onboarding'
            ? 'Configurer mon compte de paiement'
            : 'Mettre à jour mon compte Stripe',
      };
    } catch (linkErr) {
      if (linkType === 'account_update') {
        try {
          const fallback = await stripe.accountLinks.create({
            account: accountId,
            type: 'account_onboarding',
            return_url: returnUrl,
            refresh_url: refreshUrl,
            collect: 'eventually_due',
          });
          if (fallback.url) {
            return {
              url: fallback.url,
              label: 'Configurer mon compte de paiement',
            };
          }
        } catch {
          /* ignore */
        }
      }
      this.logger.warn(
        `Stripe Connect email onboarding link failed for ${accountId}: ${
          linkErr instanceof Error ? linkErr.message : String(linkErr)
        }`,
      );
      return null;
    }
  }

  /** Webhook versement Connect (`payout.*`) — e-mail vendeur / livreur. */
  async handlePayoutUpdated(
    connectAccountId: string,
    payout: {
      id: string;
      amount?: number | null;
      currency?: string | null;
      status?: string | null;
      arrival_date?: number | null;
    },
  ): Promise<void> {
    const accountId = connectAccountId.trim();
    if (!accountId || !payout.id?.trim()) return;
    const user = await this.userModel
      .findOne({ stripeConnectAccountId: accountId })
      .select('_id')
      .lean()
      .exec();
    if (!user?._id) return;
    const status = String(payout.status ?? '').trim().toLowerCase();
    if (!status || status === 'pending') return;
    void this.vendorStatusEmail
      .notifyPayoutStatusChange({
        userId: String(user._id),
        payoutId: payout.id.trim(),
        amount: (payout.amount ?? 0) / 100,
        currency: String(payout.currency ?? 'cad').toUpperCase(),
        status,
        arrivalDate: payout.arrival_date
          ? new Date(payout.arrival_date * 1000).toISOString()
          : null,
      })
      .catch((e) =>
        this.logger.warn(
          `payout status email: ${e instanceof Error ? e.message : String(e)}`,
        ),
      );
  }

  async getConnectStatus(user: UserModel): Promise<StripeConnectStatus> {
    this.assertConnectRecipient(user);
    const uid = this.userId(user);
    const doc = await this.userModel
      .findById(uid)
      .select(
        'stripeConnectAccountId stripeConnectBusinessType stripeConnectChargesEnabled stripeConnectPayoutsEnabled stripeConnectDetailsSubmitted stripeConnectDisabledReason stripeConnectRequirementsDue stripeConnectRequirementsPastDue email fullName phoneNumber',
      )
      .exec();
    // Preférence persistée pour status not_created (choix Entreprise/Particulier).
    if (doc?.stripeConnectBusinessType) {
      user.stripeConnectBusinessType = doc.stripeConnectBusinessType;
    }
    const accountId = doc?.stripeConnectAccountId?.trim() || null;
    if (!accountId) {
      return this.statusFromAccount(null, user);
    }
    try {
      const account = await this.stripe().accounts.retrieve(accountId);
      await this.syncAccountFlags(uid, account);
      return this.statusFromAccount(account, user);
    } catch (e) {
      this.logger.warn(
        `Stripe account retrieve failed for ${accountId}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      if (isStripeConnectAccountUnavailableError(e)) {
        await this.clearStaleConnectAccount(uid);
        const reset = this.statusFromAccount(null, user);
        this.pushConnectStatusRealtime(uid, reset);
        return reset;
      }
      const cachedAccount: StripeConnectAccountRecord = {
        id: accountId,
        charges_enabled: doc?.stripeConnectChargesEnabled,
        payouts_enabled: doc?.stripeConnectPayoutsEnabled,
        details_submitted: doc?.stripeConnectDetailsSubmitted,
        requirements: {
          disabled_reason: doc?.stripeConnectDisabledReason ?? null,
          currently_due: doc?.stripeConnectRequirementsDue ?? [],
          past_due: doc?.stripeConnectRequirementsPastDue ?? [],
        },
      };
      return this.statusFromAccount(cachedAccount, user);
    }
  }

  /**
   * Onboarding / update Express — **réutilise** `user.stripeConnectAccountId`
   * s’il existe (Partner · Livreur · Vendeur = même compte). Crée seulement si absent.
   * `opts.businessType` (vendeur) n’est appliqué qu’à la **création** — type figé ensuite.
   */
  async createOnboardingLink(
    user: UserModel,
    opts?: { businessType?: 'company' | 'individual' },
  ): Promise<{ url: string; accountId: string }> {
    this.assertConnectRecipient(user);
    const uid = this.userId(user);
    const { store, userAddress, partnerProfile } =
      await this.resolveConnectPrefillContext(user);
    const stripe = this.stripe();
    const { returnUrl, refreshUrl } = this.connectReturnUrls(user.type);

    // 1. Compte déjà lié → retrieve (pas de second Express par mode).
    // Charge aussi le type persisté pour prefill si create après reset.
    const userConnectDoc = await this.userModel
      .findById(uid)
      .select('stripeConnectAccountId stripeConnectBusinessType')
      .lean()
      .exec();
    let accountId = userConnectDoc?.stripeConnectAccountId?.trim();
    // Enrichit le user JWT avec la préférence persistée (souvent absente du token).
    if (userConnectDoc?.stripeConnectBusinessType) {
      user.stripeConnectBusinessType =
        userConnectDoc.stripeConnectBusinessType;
    }

    let account: StripeConnectAccountRecord | null = null;

    if (accountId) {
      try {
        account = await stripe.accounts.retrieve(accountId);
        if (
          account &&
          (await this.resetMisconfiguredDeliveryConnectAccount(
            user,
            uid,
            account,
          ))
        ) {
          accountId = undefined;
          account = null;
        }
      } catch (retrieveErr) {
        if (isStripeConnectAccountUnavailableError(retrieveErr)) {
          await this.clearStaleConnectAccount(uid);
        }
        accountId = undefined;
        account = null;
      }
    }

    // Type vendeur : body seulement si aucun compte (Stripe ne change pas business_type).
    const vendorPreferredForCreate = !accountId
      ? opts?.businessType
      : undefined;
    const prefill = this.buildPrefillForUser(
      user,
      store,
      userAddress,
      partnerProfile,
      vendorPreferredForCreate,
    );

    if (!accountId) {
      try {
        const createBody: Record<string, unknown> = {
          type: 'express',
          country: prefill.accountCountry,
          email: user.email?.trim(),
          business_type: prefill.businessType,
          capabilities: {
            card_payments: { requested: true },
            transfers: { requested: true },
          },
          metadata: {
            platform: 'wise-eat',
            userId: uid.toString(),
            recipientRole:
              prefill.businessType === DELIVERY_CONNECT_BUSINESS_TYPE
                ? 'delivery'
                : 'vendor',
          },
          business_profile: prefill.business_profile,
        };
        if (prefill.businessType === VENDOR_CONNECT_BUSINESS_TYPE) {
          createBody.company = prefill.company;
        } else if (prefill.individual) {
          createBody.individual = prefill.individual;
        }
        account = (await stripe.accounts.create(
          createBody,
        )) as StripeConnectAccountRecord;
        accountId = account.id;
        if (prefill.businessType === VENDOR_CONNECT_BUSINESS_TYPE) {
          await this.syncRepresentativePerson(accountId, prefill);
        }
        await this.syncAccountFlags(uid, account);
      } catch (createErr) {
        this.logger.error(
          `Stripe Connect account create failed: ${
            createErr instanceof Error ? createErr.message : String(createErr)
          }`,
        );
        throw new BadRequestException(userFacingStripeConnectError(createErr));
      }
    } else if (account) {
      account = await this.syncPrefillToAccount(
        accountId,
        account,
        user,
        store,
        userAddress,
        partnerProfile,
      );
    }

    if (!accountId || !account) {
      throw new BadRequestException('stripe_connect_create_failed');
    }

    if (isConnectFullyActive(account)) {
      const login = await stripe.accounts.createLoginLink(accountId);
      if (!login.url) {
        throw new BadRequestException('stripe_dashboard_link_failed');
      }
      return { url: login.url, accountId };
    }

    const linkType: 'account_onboarding' | 'account_update' =
      account.details_submitted ? 'account_update' : 'account_onboarding';

    try {
      await this.flushPrefillBeforeOnboardingLink(
        accountId,
        account,
        user,
        store,
        userAddress,
        partnerProfile,
      );
      const link = await stripe.accountLinks.create({
        account: accountId,
        type: linkType,
        return_url: returnUrl,
        refresh_url: refreshUrl,
        collect: 'eventually_due',
      });
      if (!link.url) {
        throw new BadRequestException('stripe_onboarding_link_failed');
      }
      return { url: link.url, accountId };
    } catch (linkErr) {
      if (linkType === 'account_update') {
        const fallback = await stripe.accountLinks.create({
          account: accountId,
          type: 'account_onboarding',
          return_url: returnUrl,
          refresh_url: refreshUrl,
          collect: 'eventually_due',
        });
        if (!fallback.url) {
          throw new BadRequestException('stripe_onboarding_link_failed');
        }
        return { url: fallback.url, accountId };
      }
      if (isStripeConnectAccountUnavailableError(linkErr)) {
        await this.clearStaleConnectAccount(uid);
        throw new BadRequestException('stripe_connect_account_unavailable');
      }
      throw new BadRequestException('stripe_onboarding_link_failed');
    }
  }

  /** Mise à jour légère autorisée sur Express (sans Persons API). */
  private async syncBusinessProfileOnly(
    accountId: string,
    user: UserModel,
    store: (StoreModel & { address?: AddressModel }) | null,
    userAddress: AddressModel | null,
    partnerProfile?: PartnerProfilePrefill | null,
  ): Promise<void> {
    const prefill = this.buildPrefillForUser(
      user,
      store,
      userAddress,
      partnerProfile,
    );
    try {
      await this.stripe().accounts.update(
        accountId,
        this.buildExpressSafeUpdateBody(prefill),
      );
    } catch (e) {
      this.logger.warn(
        `Stripe Connect business_profile sync skipped: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }

  async createDashboardLink(
    user: UserModel,
  ): Promise<{ url: string; status: 'complete' | 'incomplete' }> {
    this.assertConnectRecipient(user);
    const uid = this.userId(user);
    const accountId = (
      await this.userModel.findById(uid).select('stripeConnectAccountId').lean()
    )?.stripeConnectAccountId?.trim();
    if (!accountId) {
      throw new BadRequestException('stripe_connect_not_linked');
    }

    const { store, userAddress, partnerProfile } =
      await this.resolveConnectPrefillContext(user);
    const stripe = this.stripe();
    const { returnUrl, refreshUrl } = this.connectReturnUrls(user.type);

    let account: StripeConnectAccountRecord;
    try {
      account = (await stripe.accounts.retrieve(
        accountId,
      )) as StripeConnectAccountRecord;
    } catch (e) {
      if (isStripeConnectAccountUnavailableError(e)) {
        await this.clearStaleConnectAccount(uid);
        throw new BadRequestException('stripe_connect_account_unavailable');
      }
      throw new BadRequestException('stripe_dashboard_link_failed');
    }

    try {
      await this.syncBusinessProfileOnly(
        accountId,
        user,
        store,
        userAddress,
        partnerProfile,
      );
      account = (await stripe.accounts.retrieve(
        accountId,
      )) as StripeConnectAccountRecord;
      await this.syncAccountFlags(uid, account);

      const canOpenExpressDashboard =
        Boolean(account.details_submitted) &&
        (isConnectFullyActive(account) ||
          Boolean(account.charges_enabled) ||
          Boolean(account.payouts_enabled));

      if (canOpenExpressDashboard) {
        try {
          const login = await stripe.accounts.createLoginLink(accountId);
          if (login.url) {
            this.logger.log(
              `Stripe Express login link created for ${accountId}`,
            );
            return { url: login.url, status: 'complete' };
          }
        } catch (loginErr) {
          this.logger.warn(
            `Stripe Express login link unavailable for ${accountId}: ${
              loginErr instanceof Error ? loginErr.message : String(loginErr)
            }`,
          );
        }
      }

      const linkType: 'account_onboarding' | 'account_update' =
        account.details_submitted ? 'account_update' : 'account_onboarding';

      const link = await stripe.accountLinks.create({
        account: accountId,
        refresh_url: refreshUrl,
        return_url: returnUrl,
        type: linkType,
        collect: 'eventually_due',
      });
      if (!link.url) {
        throw new BadRequestException('stripe_onboarding_link_failed');
      }
      this.logger.log(
        `Stripe ${linkType} link for dashboard (incomplete) account ${accountId}`,
      );
      return { url: link.url, status: 'incomplete' };
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      if (isStripeConnectAccountUnavailableError(e)) {
        await this.clearStaleConnectAccount(uid);
        throw new BadRequestException('stripe_connect_account_unavailable');
      }
      this.logger.error(
        `Stripe dashboard link failed: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      throw new BadRequestException('stripe_dashboard_link_failed');
    }
  }

  /**
   * Mappe un payout Stripe → DTO API (inclut `number` d’affichage).
   * `numberById` permet d’injecter un numéro après backfill metadata.
   * Fix: typage structurel — `Stripe.Payout` n’est pas exposé via `import Stripe = require`.
   */
  private mapStripePayoutRow(
    p: {
      id: string;
      amount?: number | null;
      currency?: string | null;
      status: string;
      arrival_date?: number | null;
      created?: number | null;
      method?: string | null;
      description?: string | null;
      metadata?: Record<string, string> | null;
    },
    numberById?: Map<string, number>,
  ): StripeConnectPayoutRow {
    const fromMeta = parsePlatformPayoutNumber(
      (p.metadata ?? undefined) as Record<string, string> | undefined,
    );
    const number = numberById?.get(p.id) ?? fromMeta;
    return {
      id: p.id,
      number,
      amount: (p.amount ?? 0) / 100,
      currency: String(p.currency ?? 'cad').toUpperCase(),
      status: p.status,
      arrivalDate: p.arrival_date
        ? new Date(p.arrival_date * 1000).toISOString()
        : null,
      createdAt: new Date((p.created ?? 0) * 1000).toISOString(),
      method: p.method ?? 'standard',
      description: p.description ?? null,
    };
  }

  /**
   * Alloue le prochain « Payout #N » (incrément atomique).
   * Le champ user stocke le **dernier** numéro alloué (0 = aucun).
   */
  private async allocateNextPayoutNumber(
    uid: Types.ObjectId,
  ): Promise<number> {
    const updated = await this.userModel
      .findByIdAndUpdate(
        uid,
        { $inc: { stripeConnectNextPayoutNumber: 1 } },
        { new: true },
      )
      .select('stripeConnectNextPayoutNumber')
      .lean()
      .exec();
    return Math.max(1, Number(updated?.stripeConnectNextPayoutNumber ?? 1));
  }

  /**
   * Backfill metadata `platformPayoutNumber` pour les payouts legacy sans numéro.
   * Plus ancien = plus petit numéro libre ; ne renumérote jamais un existant.
   */
  private async ensurePayoutNumbersForAccount(
    accountId: string,
    uid: Types.ObjectId,
  ): Promise<Map<string, number>> {
    const numberById = new Map<string, number>();
    const seeds: Array<{
      id: string;
      created: number;
      number: number | null;
    }> = [];
    // 1. Paginer tout l’historique Connect (pages de 100).
    let startingAfter: string | undefined;
    for (let page = 0; page < 50; page += 1) {
      const listParams: { limit: number; starting_after?: string } = {
        limit: 100,
      };
      if (startingAfter) listParams.starting_after = startingAfter;
      // Fix: éviter Stripe.ApiList / Stripe.Payout (namespace require).
      let list: {
        data: Array<{
          id: string;
          created?: number | null;
          metadata?: Record<string, string> | null;
        }>;
        has_more: boolean;
      };
      try {
        list = await this.stripe().payouts.list(listParams, {
          stripeAccount: accountId,
        });
      } catch (e) {
        this.logger.warn(
          `ensurePayoutNumbers list failed for ${accountId}: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
        break;
      }
      for (const p of list.data) {
        const n = parsePlatformPayoutNumber(
          (p.metadata ?? undefined) as Record<string, string> | undefined,
        );
        seeds.push({
          id: p.id,
          created: p.created ?? 0,
          number: n,
        });
        if (n != null) numberById.set(p.id, n);
      }
      if (!list.has_more || list.data.length === 0) break;
      startingAfter = list.data[list.data.length - 1]?.id;
      if (!startingAfter) break;
    }

    const plan = planMissingPayoutNumberAssignments(seeds);
    // 2. Exposer le numéro dans la réponse même si l’update metadata Stripe échoue
    // (sinon l’UI retombe sur po_… alors que le plan #N est déjà stable).
    for (const a of plan.assignments) {
      numberById.set(a.id, a.number);
      try {
        await this.stripe().payouts.update(
          a.id,
          {
            metadata: {
              [PLATFORM_PAYOUT_NUMBER_META_KEY]: String(a.number),
            },
          },
          { stripeAccount: accountId },
        );
      } catch (e) {
        this.logger.warn(
          `ensurePayoutNumbers update ${a.id} failed: ${
            e instanceof Error ? e.message : String(e)
          }`,
        );
      }
    }

    // 3. Aligner le dernier numéro alloué (ne jamais baisser via $max).
    const maxUsed = Math.max(0, plan.nextNumber - 1);
    if (maxUsed > 0) {
      await this.userModel
        .updateOne(
          { _id: uid },
          { $max: { stripeConnectNextPayoutNumber: maxUsed } },
        )
        .exec();
    }
    return numberById;
  }

  async listPayouts(
    user: UserModel,
    limit = 25,
    startingAfter?: string,
  ): Promise<{ payouts: StripeConnectPayoutRow[]; hasMore: boolean }> {
    this.assertConnectRecipient(user);
    const status = await this.getConnectStatus(user);
    if (!status.accountId) {
      return { payouts: [], hasMore: false };
    }
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const uid = this.userId(user);
    let list;
    try {
      const listParams: { limit: number; starting_after?: string } = {
        limit: safeLimit,
      };
      const cursor = startingAfter?.trim();
      if (cursor) {
        listParams.starting_after = cursor;
      }
      list = await this.stripe().payouts.list(listParams, {
        stripeAccount: status.accountId,
      });
    } catch (e) {
      this.logger.warn(
        `Stripe payouts list failed: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      if (isStripeConnectAccountUnavailableError(e)) {
        await this.clearStaleConnectAccount(uid);
      }
      return { payouts: [], hasMore: false };
    }

    // Backfill lazy : seulement si un payout de la page n’a pas encore de numéro.
    const pageNeedsBackfill = list.data.some(
      (p) =>
        parsePlatformPayoutNumber(
          (p.metadata ?? undefined) as Record<string, string> | undefined,
        ) == null,
    );
    let numberById: Map<string, number> | undefined;
    if (pageNeedsBackfill) {
      numberById = await this.ensurePayoutNumbersForAccount(
        status.accountId,
        uid,
      );
    }

    const payouts: StripeConnectPayoutRow[] = list.data.map((p) =>
      this.mapStripePayoutRow(p, numberById),
    );
    return { payouts, hasMore: list.has_more };
  }

  /** Détail d’un transfer Connect plateforme → compte livreur/vendeur. */
  async retrievePlatformTransfer(transferId: string): Promise<{
    id: string;
    amount: number;
    currency: string;
    createdAt: string;
    destination: string | null;
    reversed: boolean;
    description: string | null;
    sourceTransaction: string | null;
  }> {
    const id = String(transferId ?? '').trim();
    if (!id.startsWith('tr_')) {
      throw new BadRequestException('invalid_stripe_transfer_id');
    }
    if (!this.isConfigured()) {
      throw new BadRequestException('stripe_not_configured');
    }
    try {
      const tr = await this.stripe().transfers.retrieve(id);
      return {
        id: tr.id,
        amount: (tr.amount ?? 0) / 100,
        currency: String(tr.currency ?? 'cad').toUpperCase(),
        createdAt: new Date((tr.created ?? 0) * 1000).toISOString(),
        destination:
          typeof tr.destination === 'string'
            ? tr.destination
            : tr.destination &&
                typeof tr.destination === 'object' &&
                'id' in tr.destination
              ? String((tr.destination as { id: string }).id)
              : null,
        reversed: Boolean(tr.reversed),
        description: tr.description ?? null,
        sourceTransaction:
          typeof tr.source_transaction === 'string'
            ? tr.source_transaction
            : null,
      };
    } catch (e) {
      this.logger.warn(
        `Stripe transfer retrieve failed ${id}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      throw new BadRequestException('stripe_transfer_not_found');
    }
  }

  async getConnectBalance(user: UserModel): Promise<StripeConnectBalance> {
    this.assertConnectRecipient(user);
    const status = await this.getConnectStatus(user);
    if (!status.accountId || !status.payoutsEnabled) {
      return { available: 0, pending: 0, currency: 'CAD' };
    }
    const currency = (status.defaultCurrency ?? 'cad').toLowerCase();
    try {
      const balance = await this.stripe().balance.retrieve(
        {},
        { stripeAccount: status.accountId },
      );
      const pick = (rows: { amount?: number; currency?: string }[]) =>
        rows.find((b) => b.currency === currency) ??
        rows.find((b) => b.currency === 'cad') ??
        rows[0];
      const avail = pick(balance.available ?? []);
      const pend = pick(balance.pending ?? []);
      return {
        available: (avail?.amount ?? 0) / 100,
        pending: (pend?.amount ?? 0) / 100,
        currency: (avail?.currency ?? currency).toUpperCase(),
      };
    } catch (e) {
      this.logger.warn(
        `Stripe balance retrieve failed: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      if (isStripeConnectAccountUnavailableError(e)) {
        await this.clearStaleConnectAccount(this.userId(user));
      }
      return { available: 0, pending: 0, currency: currency.toUpperCase() };
    }
  }

  private async connectInstantPayoutAvailable(
    accountId: string,
  ): Promise<boolean> {
    try {
      const list = await this.stripe().accounts.listExternalAccounts(
        accountId,
        { object: 'bank_account', limit: 10 },
      );
      return list.data.some((ext) => {
        if (ext.object !== 'bank_account') return false;
        const methods = (
          ext as { available_payout_methods?: string[] }
        ).available_payout_methods;
        return Array.isArray(methods) && methods.includes('instant');
      });
    } catch (e) {
      this.logger.warn(
        `connectInstantPayoutAvailable ${accountId}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      return false;
    }
  }

  private async resolvePayoutPresentationForUser(
    partnerBadgeCode: string,
    accountId: string | null | undefined,
  ): Promise<{
    payoutMethod: 'instant' | 'standard';
    payoutTimingLabel: string;
    instantPayoutAvailable?: boolean;
  }> {
    const badgeMethod = partnerBadgePayoutMethod(partnerBadgeCode);
    if (badgeMethod !== 'instant' || !accountId?.trim()) {
      return resolvePartnerBadgePayoutPresentation({
        badgeCode: partnerBadgeCode,
        instantPayoutAvailable: true,
      });
    }

    const instantPayoutAvailable = await this.connectInstantPayoutAvailable(
      accountId.trim(),
    );
    return resolvePartnerBadgePayoutPresentation({
      badgeCode: partnerBadgeCode,
      instantPayoutAvailable,
    });
  }

  async getPayoutEstimate(
    user: UserModel,
  ): Promise<StripeConnectPayoutEstimate> {
    this.assertConnectRecipient(user);
    const status = await this.getConnectStatus(user);
    const currency = (status.defaultCurrency ?? 'cad').toLowerCase();
    const partnerBadgeCode = await this.resolvePartnerBadgeCodeForUser(user);
    const partnerBadge = serializePartnerBadge(partnerBadgeCode);
    // Partner abo : délai du plan (0=instant) ; livreur/vendeur : badge.
    const planPayoutDelayDays =
      user.type === UserTypeEnum.PARTNER
        ? await this.partnerAffiliation.resolvePayoutDelayDaysForPartner(
            String(user._id),
          )
        : null;
    const effectiveDelayDays =
      planPayoutDelayDays != null
        ? planPayoutDelayDays
        : partnerBadge.payoutDelayDays;
    const payoutPresentation =
      planPayoutDelayDays != null
        ? {
            payoutMethod:
              planPayoutDelayDays === 0
                ? ('instant' as const)
                : ('standard' as const),
            payoutTimingLabel: partnerPlanPayoutTimingLabel(planPayoutDelayDays),
            instantPayoutAvailable:
              planPayoutDelayDays === 0
                ? await this.connectInstantPayoutAvailable(
                    status.accountId ?? '',
                  )
                : undefined,
          }
        : await this.resolvePayoutPresentationForUser(
            partnerBadgeCode,
            status.accountId,
          );

    const emptyEstimate = (): StripeConnectPayoutEstimate => ({
      available: 0,
      pending: 0,
      payoutFee: 0,
      netPayout: 0,
      currency: currency.toUpperCase(),
      feeMode: 'fixed',
      feePercent: 0,
      feeFixed: 0,
      canRequestPayout: false,
      partnerBadge,
      payoutDelayDays: effectiveDelayDays,
      payoutMethod: payoutPresentation.payoutMethod,
      payoutTimingLabel: payoutPresentation.payoutTimingLabel,
      instantPayoutAvailable: payoutPresentation.instantPayoutAvailable,
    });

    if (
      !status.accountId ||
      !status.payoutsEnabled ||
      !status.onboardingComplete
    ) {
      return emptyEstimate();
    }

    let availableCents = 0;
    let pendingCents = 0;
    let payoutCurrency = currency;
    try {
      const balance = await this.stripe().balance.retrieve(
        {},
        { stripeAccount: status.accountId },
      );
      const row = balanceAvailableRow(balance, currency);
      availableCents = row?.amount ?? 0;
      payoutCurrency = row?.currency ?? currency;
      const pendingRow = balancePendingRow(balance, currency);
      pendingCents = pendingRow?.amount ?? 0;
    } catch {
      return emptyEstimate();
    }

    const split = await this.computePayoutFeeForUser(
      user,
      availableCents,
      payoutCurrency,
    );
    const payoutFeeCents = Math.max(0, split.platformFeeCents);
    const netPayoutCents = Math.max(0, split.payoutCents);

    return {
      available: availableCents / 100,
      pending: pendingCents / 100,
      payoutFee: payoutFeeCents / 100,
      netPayout: netPayoutCents / 100,
      currency: payoutCurrency.toUpperCase(),
      feeMode: split.feeMode,
      feePercent: split.feePercent,
      feeFixed: split.feeFixedCad,
      canRequestPayout: netPayoutCents >= 100,
      partnerBadge,
      payoutDelayDays: effectiveDelayDays,
      payoutMethod: payoutPresentation.payoutMethod,
      payoutTimingLabel: payoutPresentation.payoutTimingLabel,
      instantPayoutAvailable: payoutPresentation.instantPayoutAvailable,
    };
  }

  /**
   * Versement manuel du solde disponible vers le compte bancaire (Express).
   * `forceInstant` : ignore le badge partenaire et tente un payout `instant`
   * (repli `standard` si non supporté) — réservé aux actions admin.
   */
  async requestPayout(
    user: UserModel,
    opts?: { forceInstant?: boolean },
  ): Promise<StripeConnectPayoutRow> {
    this.assertConnectRecipient(user);
    const uid = this.userId(user);
    const status = await this.getConnectStatus(user);
    if (!status.accountId) {
      throw new BadRequestException('stripe_connect_not_linked');
    }
    if (!status.payoutsEnabled || !status.onboardingComplete) {
      throw new BadRequestException('stripe_payouts_not_enabled');
    }

    const partnerBadgeCode = await this.resolvePartnerBadgeCodeForUser(user);
    const forceInstant = opts?.forceInstant === true;
    // Partner abo : délai plan ; sinon badge livreur/vendeur.
    const planPayoutDelayDays =
      user.type === UserTypeEnum.PARTNER
        ? await this.partnerAffiliation.resolvePayoutDelayDaysForPartner(
            String(uid),
          )
        : null;
    if (!forceInstant) {
      await this.ensurePartnerBadgePayoutScheduleForUser(user);
    } else {
      // Admin force : calendrier manuel pour autoriser un payout immédiat.
      const accountIdForSchedule = status.accountId;
      await this.applyPayoutScheduleByDelayDays(accountIdForSchedule, 0);
    }

    const accountId = status.accountId;
    const currency = (status.defaultCurrency ?? 'cad').toLowerCase();

    let availableCents = 0;
    let payoutCurrency = currency;
    try {
      const balance = await this.stripe().balance.retrieve(
        {},
        { stripeAccount: accountId },
      );
      const row = balanceAvailableRow(balance, currency);
      availableCents = row?.amount ?? 0;
      payoutCurrency = row?.currency ?? currency;
    } catch (e) {
      if (isStripeConnectAccountUnavailableError(e)) {
        await this.clearStaleConnectAccount(uid);
        throw new BadRequestException('stripe_connect_account_unavailable');
      }
      throw new BadRequestException('stripe_balance_unavailable');
    }

    if (availableCents < 100) {
      throw new BadRequestException('stripe_payout_no_balance');
    }

    const payoutSplit = await this.computePayoutFeeForUser(
      user,
      availableCents,
      payoutCurrency,
    );
    const payoutFeeCents = Math.max(0, payoutSplit.platformFeeCents);
    const payoutCents = Math.max(0, payoutSplit.payoutCents);
    if (payoutCents < 100) {
      throw new BadRequestException('stripe_payout_no_balance_after_fee');
    }

    const badge = getPartnerBadgeDefinition(partnerBadgeCode);
    const effectiveDelayDays =
      planPayoutDelayDays != null
        ? planPayoutDelayDays
        : (badge?.payoutDelayDays ?? 7);
    const useInstantPayout = forceInstant || effectiveDelayDays === 0;

    // Numéro d’affichage stable : backfill legacy puis allouer #N.
    await this.ensurePayoutNumbersForAccount(accountId, uid);
    const payoutNumber = await this.allocateNextPayoutNumber(uid);

    const payoutBase = {
      amount: payoutCents,
      currency: payoutCurrency,
      description: forceInstant
        ? 'Versement admin (forcé, hors délai)'
        : useInstantPayout
          ? user.type === UserTypeEnum.PARTNER
            ? 'Versement instantané (plan Partner)'
            : 'Versement instantané (badge Diamond)'
          : user.type === UserTypeEnum.PARTNER
            ? `Versement demandé (plan · ${effectiveDelayDays}j)`
            : `Versement demandé (badge ${badge?.name ?? 'SILVER'})`,
      metadata: {
        platformPayoutFeeCents: String(payoutFeeCents),
        platformPayoutFeeMode: payoutSplit.feeMode,
        platformPayoutFeePercent: String(payoutSplit.feePercent),
        platformPayoutFeeFixed: String(payoutSplit.feeFixedCad),
        partnerBadgeCode: badge?.code ?? resolveEffectivePartnerBadgeCode(null),
        partnerBadgePayoutDelayDays: String(badge?.payoutDelayDays ?? 7),
        partnerPlanPayoutDelayDays: String(effectiveDelayDays),
        adminForceInstant: forceInstant ? 'true' : 'false',
        [PLATFORM_PAYOUT_NUMBER_META_KEY]: String(payoutNumber),
      },
    };

    try {
      let payout;
      let methodUsed: 'instant' | 'standard' =
        useInstantPayout ? 'instant' : 'standard';

      if (useInstantPayout) {
        try {
          payout = await this.stripe().payouts.create(
            { ...payoutBase, method: 'instant' },
            { stripeAccount: accountId },
          );
        } catch (instantErr) {
          if (!isInstantPayoutUnsupportedError(instantErr)) {
            throw instantErr;
          }
          this.logger.warn(
            `Instant payout unavailable for ${accountId}, falling back to standard: ${
              instantErr instanceof Error ? instantErr.message : String(instantErr)
            }`,
          );
          methodUsed = 'standard';
          payout = await this.stripe().payouts.create(payoutBase, {
            stripeAccount: accountId,
          });
        }
      } else {
        payout = await this.stripe().payouts.create(payoutBase, {
          stripeAccount: accountId,
        });
      }

      this.logger.log(
        `Stripe payout ${payout.id} for ${accountId} badge=${
          badge?.code ?? 'SILVER'
        } method=${methodUsed} forceInstant=${forceInstant}: gross=${
          availableCents / 100
        } ${currency}, fee=${payoutFeeCents / 100}, net=${payoutCents / 100}`,
      );
      const row: StripeConnectPayoutRow = {
        id: payout.id,
        number:
          parsePlatformPayoutNumber(
            (payout.metadata ?? undefined) as Record<string, string> | undefined,
          ) ?? payoutNumber,
        amount: (payout.amount ?? payoutCents) / 100,
        currency: String(payout.currency ?? currency).toUpperCase(),
        status: payout.status ?? 'pending',
        arrivalDate: payout.arrival_date
          ? new Date(payout.arrival_date * 1000).toISOString()
          : null,
        createdAt: new Date((payout.created ?? 0) * 1000).toISOString(),
        method: payout.method ?? 'standard',
        description: payout.description ?? null,
      };
      void this.vendorStatusEmail
        .notifyPayoutStatusChange({
          userId: uid.toString(),
          payoutId: row.id,
          amount: row.amount,
          currency: row.currency,
          status: row.status,
          arrivalDate: row.arrivalDate,
        })
        .catch((e) =>
          this.logger.warn(
            `payout pending email: ${
              e instanceof Error ? e.message : String(e)
            }`,
          ),
        );

      // Restaure le calendrier badge après un force admin.
      if (forceInstant) {
        void this.ensurePartnerBadgePayoutScheduleForUser(user).catch((e) =>
          this.logger.warn(
            `restore badge payout schedule after admin force: ${
              e instanceof Error ? e.message : String(e)
            }`,
          ),
        );
      }
      return row;
    } catch (e) {
      if (forceInstant) {
        void this.ensurePartnerBadgePayoutScheduleForUser(user).catch(() => undefined);
      }
      this.logger.error(
        `Stripe payout create failed: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      if (isStripeConnectAccountUnavailableError(e)) {
        await this.clearStaleConnectAccount(uid);
        throw new BadRequestException('stripe_connect_account_unavailable');
      }
      const msg = e instanceof Error ? e.message : String(e);
      if (/insufficient/i.test(msg)) {
        throw new BadRequestException('stripe_payout_no_balance');
      }
      throw new BadRequestException('stripe_payout_request_failed');
    }
  }

  /** Synchronise le calendrier Stripe (badge livreur/vendeur ou plan Partner). */
  async ensurePartnerBadgePayoutScheduleForUser(
    user: UserModel,
  ): Promise<void> {
    const accountId = String(user.stripeConnectAccountId ?? '').trim();
    if (!accountId) return;
    // Compte PARTNER : délai du plan d’abonnement (pas le badge livreur).
    if (user.type === UserTypeEnum.PARTNER) {
      const days =
        await this.partnerAffiliation.resolvePayoutDelayDaysForPartner(
          String(user._id),
        );
      await this.applyPayoutScheduleByDelayDays(accountId, days);
      return;
    }
    const badgeCode = await this.resolvePartnerBadgeCodeForUser(user);
    await this.applyPartnerBadgePayoutSchedule(accountId, badgeCode);
  }

  /**
   * Après un transfer Connect livraison réussi, aligne le **versement bancaire**
   * sur le badge partenaire du livreur :
   * - SILVER / GOLD → calendrier automatique Stripe (délai `payoutDelayDays`),
   *   aucun payout manuel n'est nécessaire ;
   * - DIAMOND → calendrier « manuel » côté Stripe : on déclenche un versement
   *   instantané best-effort dès que le solde est disponible.
   *
   * Best-effort : ne lève jamais (ne doit pas bloquer la complétion de commande).
   * Retourne l'id du payout déclenché le cas échéant (DIAMOND uniquement).
   */
  async settlePartnerBadgePayoutAfterTransfer(
    user: UserModel,
    opts?: { scheduleRetry?: boolean },
  ): Promise<string | null> {
    const scheduleRetry = opts?.scheduleRetry !== false;
    try {
      if (!this.isConfigured()) return null;
      // Garantit que le compte Connect suit le calendrier du badge courant.
      await this.ensurePartnerBadgePayoutScheduleForUser(user);

      const badgeCode = await this.resolvePartnerBadgeCodeForUser(user);
      if (partnerBadgePayoutMethod(badgeCode) !== 'instant') {
        // SILVER / GOLD : Stripe verse automatiquement selon `delay_days`.
        return null;
      }

      // DIAMOND : calendrier manuel → versement instantané immédiat.
      const payout = await this.requestPayout(user);
      this.clearDiamondPayoutRetry(String(this.userId(user)));
      return payout.id;
    } catch (e) {
      // Solde encore en attente juste après le transfer → retries différés + cron.
      if (scheduleRetry && isStripePayoutNoBalanceError(e)) {
        this.scheduleDiamondPayoutRetry(String(this.userId(user)));
      }
      this.logger.warn(
        `Delivery badge payout settle skipped user=${this.userId(user)}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
      return null;
    }
  }

  /**
   * Cron / retry — tente un settle DIAMOND pour tous les livreurs Connect
   * dont le badge effectif est instantané et qui ont un solde disponible.
   */
  async runDiamondPayoutSettlePass(opts?: {
    limit?: number;
  }): Promise<{ scanned: number; settled: number; skipped: number }> {
    if (!this.isConfigured()) {
      return { scanned: 0, settled: 0, skipped: 0 };
    }
    const limit = Math.max(1, Math.min(opts?.limit ?? 40, 100));
    // Dual-role : PARTNER/VENDOR peuvent aussi détenir le Connect livreur.
    const users = await this.userModel
      .find({
        type: {
          $in: [
            UserTypeEnum.DELIVERY,
            UserTypeEnum.PARTNER,
            UserTypeEnum.VENDOR,
          ],
        },
        stripeConnectAccountId: { $exists: true, $nin: [null, ''] },
        stripeConnectPayoutsEnabled: true,
      })
      .limit(limit * 3)
      .exec();

    let scanned = 0;
    let settled = 0;
    let skipped = 0;
    for (const user of users) {
      if (settled + skipped >= limit) break;
      const badgeCode = await this.resolvePartnerBadgeCodeForUser(user);
      if (partnerBadgePayoutMethod(badgeCode) !== 'instant') continue;
      scanned += 1;
      const payoutId = await this.settlePartnerBadgePayoutAfterTransfer(user, {
        scheduleRetry: false,
      });
      if (payoutId) settled += 1;
      else skipped += 1;
    }
    return { scanned, settled, skipped };
  }

  private readonly diamondPayoutRetryTimers = new Map<
    string,
    ReturnType<typeof setTimeout>[]
  >();

  private clearDiamondPayoutRetry(userId: string): void {
    const timers = this.diamondPayoutRetryTimers.get(userId);
    if (!timers?.length) return;
    for (const t of timers) clearTimeout(t);
    this.diamondPayoutRetryTimers.delete(userId);
  }

  /** Retries différés quand le solde Connect est encore `pending` après transfer. */
  private scheduleDiamondPayoutRetry(userId: string): void {
    const uid = String(userId ?? '').trim();
    if (!uid || !Types.ObjectId.isValid(uid)) return;
    if (this.diamondPayoutRetryTimers.has(uid)) return;

    const delaysMs = [60_000, 5 * 60_000, 30 * 60_000];
    const timers: ReturnType<typeof setTimeout>[] = [];
    for (const delayMs of delaysMs) {
      timers.push(
        setTimeout(() => {
          void this.userModel
            .findById(uid)
            .exec()
            .then(async (user) => {
              // Dual-role : type peut être PARTNER — même Connect.
              if (!user || !canSettleDeliveryConnectPayout(user.type)) return;
              await this.settlePartnerBadgePayoutAfterTransfer(user, {
                scheduleRetry: false,
              });
            })
            .catch((e) =>
              this.logger.warn(
                `Diamond payout retry failed user=${uid}: ${
                  e instanceof Error ? e.message : String(e)
                }`,
              ),
            );
        }, delayMs),
      );
    }
    this.diamondPayoutRetryTimers.set(uid, timers);
  }

  /**
   * Calendrier Stripe selon un délai en jours (0 = manual/instant).
   * Partagé badge livreur + plan Partner.
   */
  async applyPayoutScheduleByDelayDays(
    accountId: string,
    desiredDelayDays: number,
  ): Promise<void> {
    const trimmedAccount = String(accountId ?? '').trim();
    if (!trimmedAccount) return;
    const want = Math.max(0, Math.trunc(Number(desiredDelayDays) || 0));

    try {
      if (want <= 0) {
        await this.stripe().accounts.update(trimmedAccount, {
          settings: {
            payouts: {
              schedule: { interval: 'manual' },
            },
          },
        });
        return;
      }

      const delayDays = resolveStripePayoutDelayDays(want, null);
      try {
        await this.stripe().accounts.update(trimmedAccount, {
          settings: {
            payouts: {
              schedule: {
                interval: 'daily',
                delay_days: delayDays,
              },
            },
          },
        });
      } catch (firstErr) {
        const msg =
          firstErr instanceof Error ? firstErr.message : String(firstErr);
        const stripeMin = parseStripeMinDelayDaysFromError(msg) ?? 7;
        const clamped = resolveStripePayoutDelayDays(want, stripeMin);
        if (clamped === delayDays) throw firstErr;
        this.logger.warn(
          `Stripe payout schedule delay_days=${delayDays} rejected for ${trimmedAccount}; retrying with ${clamped}`,
        );
        await this.stripe().accounts.update(trimmedAccount, {
          settings: {
            payouts: {
              schedule: {
                interval: 'daily',
                delay_days: clamped,
              },
            },
          },
        });
      }
    } catch (e) {
      this.logger.warn(
        `Stripe payout schedule update failed for ${trimmedAccount} delay=${want}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }
  }

  /**
   * Applique le calendrier de versement Stripe selon le badge partenaire.
   * Diamond → versements manuels + instant à la demande ; Silver/Gold → délai en jours.
   */
  async applyPartnerBadgePayoutSchedule(
    accountId: string,
    badgeCode: string | null | undefined,
  ): Promise<void> {
    const effectiveCode = resolveEffectivePartnerBadgeCode(badgeCode);
    const badge = getPartnerBadgeDefinition(effectiveCode)!;
    await this.applyPayoutScheduleByDelayDays(
      accountId,
      badge.payoutDelayDays,
    );
  }

  /**
   * Recalcule le calendrier Stripe pour tous les comptes Connect dont le badge
   * effectif correspond au code donné (ex. après modification du délai admin).
   */
  async resyncPayoutSchedulesForBadgeCode(
    badgeCode: PartnerBadgeCode,
  ): Promise<{ synced: number; skipped: number }> {
    const users = await this.userModel
      .find({
        type: { $in: [UserTypeEnum.DELIVERY, UserTypeEnum.VENDOR] },
        stripeConnectAccountId: { $exists: true, $nin: [null, ''] },
      })
      .exec();

    let synced = 0;
    const seenAccounts = new Set<string>();

    for (const user of users) {
      const accountId = String(user.stripeConnectAccountId ?? '').trim();
      if (!accountId || seenAccounts.has(accountId)) continue;

      const effectiveCode = await this.resolvePartnerBadgeCodeForUser(user);
      if (effectiveCode !== badgeCode) continue;

      seenAccounts.add(accountId);
      await this.applyPartnerBadgePayoutSchedule(accountId, effectiveCode);
      synced += 1;
    }

    const skipped = users.length - synced;

    this.logger.log(
      `Partner badge payout resync badge=${badgeCode} synced=${synced} skipped=${skipped}`,
    );
    return { synced, skipped };
  }

  /** Badge livreur sur l’utilisateur ; badge vendeur sur la boutique active la plus récente. */
  private async resolvePartnerBadgeCodeForUser(
    user: UserModel,
  ): Promise<string> {
    if (user.type === UserTypeEnum.DELIVERY) {
      return resolveEffectivePartnerBadgeCode(user.partnerBadgeCode);
    }
    if (user.type !== UserTypeEnum.VENDOR) {
      return resolveEffectivePartnerBadgeCode(user.partnerBadgeCode);
    }
    const ownerId = this.userId(user);
    const store = await this.storeModel
      .findOne({ owner: ownerId, status: 'ACTIVE' })
      .sort({ updatedAt: -1 })
      .select('partnerBadgeCode')
      .lean()
      .exec();
    return resolveEffectivePartnerBadgeCode(
      store?.partnerBadgeCode ?? user.partnerBadgeCode,
    );
  }

  /**
   * Admin : lie manuellement un compte Stripe Connect existant au propriétaire
   * d’une boutique, puis synchronise les flags depuis Stripe.
   */
  async assignConnectAccountForAdmin(params: {
    userId: Types.ObjectId;
    storeId: Types.ObjectId;
    stripeAccountId: string;
  }): Promise<StripeConnectStatus> {
    if (!this.isConfigured()) {
      throw new BadRequestException('stripe_not_configured');
    }

    const accountId = params.stripeAccountId.trim();
    if (!/^acct_[A-Za-z0-9]+$/.test(accountId)) {
      throw new BadRequestException('invalid_stripe_account_id');
    }

    const conflict = await this.userModel
      .findOne({
        stripeConnectAccountId: accountId,
        _id: { $ne: params.userId },
      })
      .select('_id')
      .lean()
      .exec();
    if (conflict) {
      throw new BadRequestException('stripe_account_already_linked');
    }

    let account: StripeConnectAccountRecord;
    try {
      account = await this.retrieveAccount(accountId);
    } catch (e) {
      if (isStripeConnectAccountUnavailableError(e)) {
        throw new BadRequestException('stripe_account_not_found');
      }
      throw new BadRequestException('stripe_error_generic');
    }

    await this.syncAccountFlags(params.userId, account);
    await this.storeModel
      .updateOne(
        { _id: params.storeId },
        { $set: { stripeConnectAccountId: accountId } },
      )
      .exec();

    const user = await this.userModel.findById(params.userId).exec();
    if (!user) {
      throw new BadRequestException('user_not_found');
    }

    const status = this.statusFromAccount(account, user);
    this.pushConnectStatusRealtime(params.userId, status);

    if (isConnectFullyActive(account) && user.type === UserTypeEnum.VENDOR) {
      this.storeLaunchNotifier.scheduleNotifyForOwnerStores(
        params.userId.toString(),
      );
    }

    return status;
  }

  /**
   * Admin : lie un compte Stripe Connect existant à un utilisateur (livreur, etc.)
   * sans boutique associée.
   */
  async assignConnectAccountForUserAdmin(params: {
    userId: Types.ObjectId;
    stripeAccountId: string;
  }): Promise<StripeConnectStatus> {
    if (!this.isConfigured()) {
      throw new BadRequestException('stripe_not_configured');
    }

    const accountId = params.stripeAccountId.trim();
    if (!/^acct_[A-Za-z0-9]+$/.test(accountId)) {
      throw new BadRequestException('invalid_stripe_account_id');
    }

    const conflict = await this.userModel
      .findOne({
        stripeConnectAccountId: accountId,
        _id: { $ne: params.userId },
      })
      .select('_id')
      .lean()
      .exec();
    if (conflict) {
      throw new BadRequestException('stripe_account_already_linked');
    }

    let account: StripeConnectAccountRecord;
    try {
      account = await this.retrieveAccount(accountId);
    } catch (e) {
      if (isStripeConnectAccountUnavailableError(e)) {
        throw new BadRequestException('stripe_account_not_found');
      }
      throw new BadRequestException('stripe_error_generic');
    }

    await this.syncAccountFlags(params.userId, account);

    const user = await this.userModel.findById(params.userId).exec();
    if (!user) {
      throw new BadRequestException('user_not_found');
    }

    const status = this.statusFromAccount(account, user);
    this.pushConnectStatusRealtime(params.userId, status);

    if (isConnectFullyActive(account) && user.type === UserTypeEnum.VENDOR) {
      this.storeLaunchNotifier.scheduleNotifyForOwnerStores(
        params.userId.toString(),
      );
    }

    return status;
  }

  /**
   * Admin : resynchronise le statut Connect depuis Stripe (utilisateur sans boutique).
   */
  async syncConnectAccountForUserAdmin(params: {
    userId: Types.ObjectId;
  }): Promise<StripeConnectStatus> {
    if (!this.isConfigured()) {
      throw new BadRequestException('stripe_not_configured');
    }

    const user = await this.userModel.findById(params.userId).exec();
    if (!user) {
      throw new BadRequestException('user_not_found');
    }

    const accountId = String(user.stripeConnectAccountId ?? '').trim();
    if (!accountId) {
      throw new BadRequestException('stripe_connect_not_linked');
    }

    try {
      const account = await this.retrieveAccount(accountId);
      await this.syncAccountFlags(params.userId, account);
      const status = this.statusFromAccount(account, user);
      this.pushConnectStatusRealtime(params.userId, status);
      return status;
    } catch (e) {
      if (isStripeConnectAccountUnavailableError(e)) {
        await this.clearStaleConnectAccount(params.userId);
        const status = this.statusFromAccount(null, user);
        this.pushConnectStatusRealtime(params.userId, status);
        throw new BadRequestException('stripe_account_not_found');
      }
      throw new BadRequestException('stripe_error_generic');
    }
  }

  /**
   * Admin : resynchronise le statut Connect depuis Stripe pour le propriétaire
   * d’une boutique déjà liée.
   */
  async syncConnectAccountForAdmin(params: {
    userId: Types.ObjectId;
    storeId: Types.ObjectId;
  }): Promise<StripeConnectStatus> {
    if (!this.isConfigured()) {
      throw new BadRequestException('stripe_not_configured');
    }

    const user = await this.userModel.findById(params.userId).exec();
    if (!user) {
      throw new BadRequestException('user_not_found');
    }

    const accountId = String(user.stripeConnectAccountId ?? '').trim();
    if (!accountId) {
      throw new BadRequestException('stripe_connect_not_linked');
    }

    try {
      const account = await this.retrieveAccount(accountId);
      await this.syncAccountFlags(params.userId, account);
      await this.storeModel
        .updateOne(
          { _id: params.storeId },
          { $set: { stripeConnectAccountId: accountId } },
        )
        .exec();
      const status = this.statusFromAccount(account, user);
      this.pushConnectStatusRealtime(params.userId, status);
      return status;
    } catch (e) {
      if (isStripeConnectAccountUnavailableError(e)) {
        await this.clearStaleConnectAccount(params.userId);
        await this.storeModel
          .updateOne(
            { _id: params.storeId },
            { $set: { stripeConnectAccountId: null } },
          )
          .exec();
        const status = this.statusFromAccount(null, user);
        this.pushConnectStatusRealtime(params.userId, status);
        throw new BadRequestException('stripe_account_not_found');
      }
      throw new BadRequestException('stripe_error_generic');
    }
  }

  /**
   * Admin : déconnecte Stripe Connect (suppression du compte Express si possible)
   * pour permettre un nouvel onboarding vendeur.
   */
  async resetConnectForReonboarding(params: {
    userId: Types.ObjectId;
    storeId?: Types.ObjectId;
  }): Promise<{
    previousAccountId: string;
    deletedOnStripe: boolean;
  }> {
    const user = await this.userModel.findById(params.userId).exec();
    if (!user) {
      throw new BadRequestException('user_not_found');
    }

    const accountId = String(user.stripeConnectAccountId ?? '').trim();
    if (!accountId) {
      throw new BadRequestException('stripe_connect_not_linked');
    }

    let deletedOnStripe = false;
    try {
      await this.stripe().accounts.del(accountId);
      deletedOnStripe = true;
    } catch (e) {
      this.logger.warn(
        `Stripe Connect account delete skipped for ${accountId}: ${
          e instanceof Error ? e.message : String(e)
        }`,
      );
    }

    await this.clearStaleConnectAccount(params.userId);

    if (params.storeId) {
      await this.storeModel
        .updateOne(
          { _id: params.storeId },
          { $set: { stripeConnectAccountId: null } },
        )
        .exec();
    }

    // Préférence effacée avec le compte — status « not_created » sans type figé.
    user.stripeConnectBusinessType = undefined;
    this.pushConnectStatusRealtime(params.userId, {
      accountId: null,
      chargesEnabled: false,
      payoutsEnabled: false,
      detailsSubmitted: false,
      onboardingComplete: false,
      status: 'not_created',
      businessType: resolveConnectBusinessTypeForUser(user),
      country: null,
      defaultCurrency: null,
      requirementsDue: [],
      requirementsPastDue: [],
      disabledReason: null,
    });

    return { previousAccountId: accountId, deletedOnStripe };
  }
}

function balanceAvailableRow(
  balance: { available?: { amount?: number; currency?: string }[] },
  currency: string,
): { amount?: number; currency?: string } | undefined {
  return (
    balance.available?.find((b) => b.currency === currency) ??
    balance.available?.find((b) => b.currency === 'cad') ??
    balance.available?.[0]
  );
}

function balancePendingRow(
  balance: { pending?: { amount?: number; currency?: string }[] },
  currency: string,
): { amount?: number; currency?: string } | undefined {
  return (
    balance.pending?.find((b) => b.currency === currency) ??
    balance.pending?.find((b) => b.currency === 'cad') ??
    balance.pending?.[0]
  );
}
