import { CreateAddressDto } from '@modules/addresses/dto/addresses.dto';
import { AddressesService } from '@modules/addresses/addresses.service';
import { CartService } from '@modules/cart/cart.service';
import { AddItemToCartDto } from '@modules/cart/dto/cart.dto';
import { MediasService } from '@modules/medias/medias.service';
import { CreateOfferDto } from '@modules/offers/dto/offers.dto';
import { OffersService } from '@modules/offers/offers.service';
import { OrdersService } from '@modules/orders/orders.service';
import {
  CreateProductDto,
  CreateProductExtraDto,
  PatchProductDto,
} from '@modules/products/dto/products.dto';
import { ProductsService } from '@modules/products/products.service';
import { ProductCategoryService } from '@modules/products/product-category.service';
import { CreateRatingDto } from '@modules/ratings/dto/ratings.dto';
import { RatingsService } from '@modules/ratings/ratings.service';
import { MailerService } from '@modules/mailer/mailer.service';
import { EmailTemplateService } from '@modules/mailer/email-template.service';
import { SupportedCountriesService } from '@modules/supported-countries/supported-countries.service';
import {
  jsDayOfWeekInTimezone,
  resolveEffectiveTimezone,
} from '@modules/supported-countries/region-timezone.util';
import { normalizeCountryCode } from '@modules/supported-countries/client-market-region.util';
import { UsersService } from '@modules/users/users.service';
import { GraphSyncQueueService } from '@modules/graph/graph-sync-queue.service';
import {
  AppCacheKeys,
  apiPublicCacheTtlMs,
} from '@common/redis-app-cache';
import { ModuleCacheLayerService } from '@common/cache/module-cache-layer.service';
import { shouldApplyCatalogRegionFilter, isPlatformAdminUser } from '@common/catalog-public-id.util';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { AddressTypeEnum } from '@schemas/address.schema';
import { CartItemTypeEnum } from '@schemas/cart_item.schema';
import { AddressModel } from '@schemas/address.schema';
import { isDemoProductRaterEmail } from '@modules/ratings/demo-product-rating-users';
import { ProductRatingModel } from '@schemas/product_rating.schema';
import { ProductModel } from '@schemas/product.schema';
import { OrderModel, OrderStatusEnum } from '@schemas/order.schema';
import {
  VendorStripeResetOrderArchiveModel,
} from '@schemas/vendor-stripe-reset-order-archive.schema';
import {
  MealPreOrderCatalogScopeEnum,
  StoreDeliveryAssignmentModeEnum,
  StoreModel,
  StoreStatusEnum,
} from '@schemas/store.schema';
import { UserModel, UserTypeEnum } from '@schemas/user.schema';
import { VendorSubscriptionModel } from '@schemas/vendor-subscription.schema';
import { Model, Types } from 'mongoose';
import { randomUUID } from 'crypto';
import { normalizeStoreDeliveryAssignmentMode } from '@modules/store-delivery-drivers/store-delivery-assignment-mode.util';
import {
  CreateStoreDto,
  DailyMenuItemDto,
  DailyMenuSlotDto,
  PatchVendorCommissionStrategyDto,
  AdjustVendorCommissionCatalogPricesDto,
  PatchVendorShippingZonesDto,
  PatchVendorWorkingHoursDto,
  PatchVendorMealPreOrderWeekdayAvailabilityDto,
  PatchVendorTradingOverrideDto,
} from './dto/store.dto';
import { DrinkModel } from '@schemas/drink.schema';
import {
  ProductBundleModel,
  ProductBundleStatusEnum,
} from '@schemas/product-bundle.schema';
import { SubscriptionPlanOrderCommissionService } from '@modules/subscriptions/subscription-plan-order-commission.service';
import {
  adjustStoredCatalogComponentPrices,
  adjustStoredCatalogUnitPrices,
  applyCommissionMarkup,
  normalizeCommissionRetrieveStrategy,
  reverseCommissionMarkup,
} from '@modules/platform-fees/platform-order-commission.util';
import {
  endOfStoreLocalDayUtc,
  isWithinStoreWorkingHours,
  normalizeStoreTimezone,
  normalizeStoreWorkingHours,
  serializeStoreWorkingHoursForApi,
  storeHasFixedWorkingHours,
} from './store-working-hours.util';
import {
  isMealPreOrderWeekdayAvailable,
  normalizeMealPreOrderWeekdayAvailability,
  serializeMealPreOrderWeekdayAvailabilityForApi,
} from './meal-pre-order-weekday-availability.util';
import {
  normalizeTradingOverride,
  resolveStoreTradingOpen,
  resolveTradingFieldsForAdminPatch,
} from './store-trading-open.util';
import {
  docDefaultPickupPayOnPickup,
  normalizeDefaultPickupPayOnPickupFlag,
} from './store-pickup-pay-flags.util';
import { VendorInvitationDto } from './dto/vendor-invitation.dto';
import {
  AdminPatchVendorStoreDto,
  AdminVendorStoreTaxesUpdateDto,
} from './dto/admin-vendor-store.dto';
import { normalizeRegionTaxRules } from '@modules/supported-countries/region-tax.util';
import type { RegionTaxRule } from '@modules/supported-countries/region-tax.constants';
import {
  buildLocatorAdminHtml,
  parseLocatorEmbed,
  sanitizeLocatorPlusConfig,
  type LocatorPlusConfig,
} from './store-locator-embed.util';
import {
  DrinksService,
  maxDrinkOrderQuantity,
} from '@modules/drinks/drinks.service';
import {
  ProductBundlesService,
  maxBundleOrderQuantity,
} from '@modules/product-bundles/product-bundles.service';
import { planBundleCartLines } from '@modules/product-bundles/product-bundle-cart.util';
import { StripeConnectService } from '@modules/billing/stripe/stripe-connect.service';
import { VendorStatusEmailService } from '@modules/vendor-emails/vendor-status-email.service';
import {
  isStripeConnectOnboardingCompleteUser,
  resolveStripeOnboardingStatusLabel,
  type StripeOnboardingCachedUser,
} from '@modules/billing/stripe/stripe-connect-visibility';
import {
  isPartnerBadgeCode,
  PartnerBadgeCode,
  resolveEffectivePartnerBadgeCode,
  serializePartnerBadge,
} from '@common/partner-badges/partner-badge.constants';
import { WsInboxNotifyService } from '@modules/ws-notify/ws-inbox-notify.service';
import { StoreAccessService } from '@modules/teams/store-access.service';
import { TeamsService } from '@modules/teams/teams.service';
import { SubscriptionsService } from '@modules/subscriptions/subscriptions.service';
import { BusinessTypesService } from '@modules/business-types/business-types.service';
import { DashboardAuditService } from '@modules/dashboard-audit/dashboard-audit.service';
import { SitemapDispatchService } from '@modules/public-seo/sitemap-dispatch.service';
import { AuthService } from '@modules/auth/auth.service';
import { buildImpersonationExchangeUrl } from '@modules/auth/auth-impersonation.util';
import { resolvePortalAppBaseUrl } from '@common/portal/portal-app-base-url.util';
import { StoreLaunchNotifierService } from './store-launch-notifier.service';

/** Config Locator Plus sanitizée depuis un document boutique (ou undefined). */
function locatorPlusConfigFromDoc(
  doc: Record<string, unknown>,
): LocatorPlusConfig | undefined {
  return sanitizeLocatorPlusConfig(doc.locatorEmbedConfig);
}

/** HTML admin reconstruit (iframe ou page Locator Plus) — jamais le collage brut. */
function locatorAdminHtmlFromDoc(doc: Record<string, unknown>): string {
  return buildLocatorAdminHtml(
    String(doc.locatorEmbedSrc ?? '').trim(),
    locatorPlusConfigFromDoc(doc) ?? null,
  );
}

@Injectable()
export class StoreService {
  private readonly _logger = new Logger(StoreService.name);

  @Inject(GraphSyncQueueService)
  @Optional()
  private readonly _graphSyncQueue?: GraphSyncQueueService;

  private assertVendorStripeConnectReadyForWrites(user: UserModel): void {
    if (user.type !== UserTypeEnum.VENDOR) return;
    if (
      !isStripeConnectOnboardingCompleteUser(
        user as unknown as Record<string, unknown>,
      )
    ) {
      throw new ForbiddenException('stripe_connect_required');
    }
  }

  /**
   * Dossier vendeur : adresse textuelle complète + coordonnées réelles sur la carte
   * (requis pour la recherche par proximité et la validation du dossier).
   */
  private _assertVendorShopAddressForOnboarding(addr: CreateAddressDto): void {
    const street = (addr.address ?? '').trim();
    const city = (addr.city ?? '').trim();
    const zip = (addr.zipCode ?? '').trim();
    const country = (addr.country ?? '').trim();
    const cc = (addr.countryCode ?? '').trim();
    if (!street || !city || !zip || !country || !cc) {
      throw new BadRequestException('shop_address_incomplete');
    }
    const lat = addr.latitude;
    const lng = addr.longitude;
    if (
      typeof lat !== 'number' ||
      typeof lng !== 'number' ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      throw new BadRequestException('shop_coordinates_required');
    }
    if (Math.abs(lat) < 1e-5 && Math.abs(lng) < 1e-5) {
      throw new BadRequestException('shop_coordinates_invalid');
    }
  }

  /**
   * Met à jour l’adresse boutique du store, ou en crée une nouvelle si la référence
   * est absente ou pointe vers un document supprimé.
   */
  private async _upsertVendorStoreShopAddress(
    storeId: unknown,
    addressDto: CreateAddressDto,
    owner: UserModel,
  ): Promise<Record<string, unknown> | null> {
    const row = await this._storeModel
      .findById(storeId)
      .select('address')
      .lean()
      .exec();
    const refId = row?.address ? String(row.address) : null;

    if (refId) {
      const existing = await this._addressModel.findById(refId).exec();
      if (existing) {
        await this._addressesService.patchById(refId, {
          ...addressDto,
          latitude: addressDto.latitude,
          longitude: addressDto.longitude,
        });
        return (await this._addressModel.findById(refId).lean().exec()) as Record<
          string,
          unknown
        > | null;
      }
    }

    const created = await this._addressesService.create(
      {
        ...addressDto,
        type: AddressTypeEnum.SHOP,
      },
      owner,
    );
    if (!created?._id) {
      throw new ConflictException('address_not_found');
    }
    await this._storeModel.updateOne(
      { _id: storeId },
      { $set: { address: created._id } },
    );
    return (await this._addressModel
      .findById(created._id)
      .lean()
      .exec()) as Record<string, unknown> | null;
  }

  /** Devise imposée par le pays sélectionné (actif d’abord, sinon fiche région). */
  private async _resolveCurrencyForCountryCode(
    countryCode: string,
  ): Promise<string> {
    const code = String(countryCode ?? '').toUpperCase();
    if (!code) {
      throw new BadRequestException('address_country_required');
    }
    // Fix: getCurrency(active) null si région inactive → CAD legacy à tort (simulateur / fiche).
    const currency =
      (await this._supportedCountries.getCurrency(code)) ||
      (await this._supportedCountries.getCountryCurrency(code));
    if (!currency || !/^[A-Z]{3}$/.test(currency)) {
      throw new BadRequestException('country_currency_not_configured');
    }
    return currency;
  }

  /** Région enregistrée (ISO) : champ `region` ou repli `address.countryCode` (legacy). */
  private _resolveStoreRegion(dto: {
    region?: string;
    address?: { countryCode?: string };
  }): string {
    const fromField = String(dto.region ?? '')
      .trim()
      .toUpperCase();
    if (/^[A-Z]{2}$/.test(fromField)) return fromField;
    const fromAddress = String(dto.address?.countryCode ?? '')
      .trim()
      .toUpperCase();
    if (/^[A-Z]{2}$/.test(fromAddress)) return fromAddress;
    throw new BadRequestException('store_region_required');
  }

  @InjectModel(StoreModel.name)
  private readonly _storeModel: Model<StoreModel>;

  @InjectModel(UserModel.name)
  private readonly _userModel: Model<UserModel>;

  @InjectModel(AddressModel.name)
  private readonly _addressModel: Model<AddressModel>;

  @InjectModel(ProductModel.name)
  private readonly _productModel: Model<ProductModel>;

  @InjectModel(DrinkModel.name)
  private readonly _drinkModel: Model<DrinkModel>;

  // Injection pour valider les bundles dans le menu du jour.
  @InjectModel(ProductBundleModel.name)
  private readonly _productBundleModel: Model<ProductBundleModel>;

  @InjectModel(ProductRatingModel.name)
  private readonly _productRatingModel: Model<ProductRatingModel>;

  @InjectModel(OrderModel.name)
  private readonly _orderModel: Model<OrderModel>;

  @InjectModel(VendorStripeResetOrderArchiveModel.name)
  private readonly _stripeResetArchiveModel: Model<VendorStripeResetOrderArchiveModel>;

  @InjectModel(VendorSubscriptionModel.name)
  private readonly _vendorSubscriptionModel: Model<VendorSubscriptionModel>;

  @Inject(AddressesService)
  private readonly _addressesService: AddressesService;

  @Inject(MediasService)
  private readonly _mediasService: MediasService;

  @Inject(ProductsService)
  private readonly _productsService: ProductsService;

  @Inject(ProductCategoryService)
  private readonly _productCategoryService: ProductCategoryService;

  @Inject(UsersService)
  private readonly _usersService: UsersService;

  @Inject(SupportedCountriesService)
  private readonly _supportedCountries: SupportedCountriesService;

  private async resolveEffectiveTimezoneForStore(store: {
    timezone?: string | null;
    region?: string | null;
  }): Promise<string> {
    const regionCode = String(store.region ?? '')
      .trim()
      .toUpperCase();
    const regionTz = regionCode
      ? await this._supportedCountries.getTimezoneForCountry(regionCode)
      : undefined;
    return resolveEffectiveTimezone({
      storeTimezone: store.timezone,
      regionTimezone: regionTz,
      regionCode,
    });
  }

  @Inject(RatingsService)
  private readonly _ratingsService: RatingsService;

  @Inject(OffersService)
  private readonly _offersService: OffersService;

  @Inject(CartService)
  private readonly _cartService: CartService;

  @Inject(OrdersService)
  private readonly _ordersService: OrdersService;

  @Inject(ConfigService)
  private readonly _configService: ConfigService;

  @Inject(ModuleCacheLayerService)
  private readonly _cacheLayer: ModuleCacheLayerService;

  @Inject(MailerService)
  private readonly _mailerService: MailerService;

  @Inject(EmailTemplateService)
  private readonly _emailTpl: EmailTemplateService;

  @Inject(WsInboxNotifyService)
  private readonly _wsInboxNotify: WsInboxNotifyService;

  @Inject(DrinksService)
  private readonly _drinksService: DrinksService;

  // Stock catalogue bundles (quantite/seuil) — consommé au checkout.
  @Inject(ProductBundlesService)
  private readonly _productBundlesService: ProductBundlesService;

  @Inject(StoreAccessService)
  private readonly _storeAccess: StoreAccessService;

  @Inject(TeamsService)
  private readonly _teamsService: TeamsService;

  @Inject(StripeConnectService)
  private readonly _stripeConnect: StripeConnectService;

  @Inject(VendorStatusEmailService)
  private readonly _vendorStatusEmail: VendorStatusEmailService;

  @Inject(SubscriptionsService)
  private readonly _subscriptionsService: SubscriptionsService;

  @Inject(SubscriptionPlanOrderCommissionService)
  private readonly _planOrderCommission: SubscriptionPlanOrderCommissionService;

  @Inject(BusinessTypesService)
  private readonly _businessTypesService: BusinessTypesService;

  @Inject(StoreLaunchNotifierService)
  private readonly _storeLaunchNotifier: StoreLaunchNotifierService;

  private async _resolveVendorDeliveryDriverSettings(
    storeId: string | undefined,
    fallbackPlanName: string | undefined,
    args: {
      supportsShipping: boolean;
      vendorManagesDeliveryDrivers?: boolean;
      deliveryAssignmentMode?: string;
    },
  ): Promise<{
    vendorManagesDeliveryDrivers: boolean;
    deliveryAssignmentMode: StoreDeliveryAssignmentModeEnum;
  }> {
    const policy =
      storeId && Types.ObjectId.isValid(storeId)
        ? await this._subscriptionsService.resolveStoreDeliveryPolicy(storeId)
        : {
            selfDeliveryRequired: fallbackPlanName
              ? await this._subscriptionsService.isSelfDeliveryRequiredForPlanName(
                  fallbackPlanName,
                )
              : false,
            maxDeliveryAgents: fallbackPlanName
              ? await this._subscriptionsService.resolveMaxDeliveryAgentsForPlanName(
                  fallbackPlanName,
                )
              : 0,
            platformPoolEnabled: !(fallbackPlanName
              ? await this._subscriptionsService.isSelfDeliveryRequiredForPlanName(
                  fallbackPlanName,
                )
              : false),
          };
    const vendorManagesDeliveryDrivers = args.supportsShipping
      ? policy.selfDeliveryRequired ||
        args.vendorManagesDeliveryDrivers === true
      : false;
    // Flotte OFF → SEMI_AUTO stocké sans effet ; flotte ON → normaliser 3 modes.
    const deliveryAssignmentMode = vendorManagesDeliveryDrivers
      ? normalizeStoreDeliveryAssignmentMode(args.deliveryAssignmentMode)
      : StoreDeliveryAssignmentModeEnum.SEMI_AUTO;
    return { vendorManagesDeliveryDrivers, deliveryAssignmentMode };
  }

  private _normalizeMealPreOrdersFlag(
    acceptsMealPreOrders?: boolean,
  ): boolean {
    return acceptsMealPreOrders === true;
  }

  private _docAcceptsMealPreOrders(doc: Record<string, unknown>): boolean {
    return (
      doc.acceptsMealPreOrders === true ||
      doc.accepts_meal_pre_orders === true ||
      doc.acceptsPreProgrammedFoodDeliveries === true ||
      doc.accepts_pre_programmed_food_deliveries === true
    );
  }

  private async _mealPreOrderEnabledForStore(storeId: string): Promise<boolean> {
    return this._subscriptionsService.isMealPreOrderEnabledForStore(storeId);
  }

  private async _assertMealPreOrdersAllowedForStore(
    storeId: string,
    wantsPreOrders: boolean,
  ): Promise<void> {
    if (!wantsPreOrders) return;
    const allowed = await this._mealPreOrderEnabledForStore(storeId);
    if (!allowed) {
      throw new ForbiddenException('meal_pre_order_not_in_plan');
    }
  }

  private _effectiveAcceptsMealPreOrders(
    doc: Record<string, unknown>,
    planAllows: boolean,
  ): boolean {
    return planAllows && this._docAcceptsMealPreOrders(doc);
  }

  private _normalizePickupPayOnDeliveryFlag(
    acceptsPickupPayOnDelivery?: boolean,
  ): boolean {
    return acceptsPickupPayOnDelivery === true;
  }

  private _docAcceptsPickupPayOnDelivery(doc: Record<string, unknown>): boolean {
    return (
      doc.acceptsPickupPayOnDelivery === true ||
      doc.accepts_pickup_pay_on_delivery === true
    );
  }

  private _normalizeDefaultPickupPayOnPickupFlag(
    value: boolean | undefined,
    acceptsPickupPayOnDelivery: boolean,
  ): boolean {
    return normalizeDefaultPickupPayOnPickupFlag(
      value,
      acceptsPickupPayOnDelivery,
    );
  }

  private _docDefaultPickupPayOnPickup(doc: Record<string, unknown>): boolean {
    return docDefaultPickupPayOnPickup(doc);
  }

  private async _pickupPayOnDeliveryEnabledForStore(
    storeId: string,
  ): Promise<boolean> {
    return this._subscriptionsService.isPickupPayOnDeliveryEnabledForStore(
      storeId,
    );
  }

  private async _marketingToolsEnabledForStore(storeId: string): Promise<boolean> {
    return this._subscriptionsService.isMarketingToolsEnabledForStore(storeId);
  }

  private async _mapEngineSwitcherEnabledForStore(
    storeId: string,
  ): Promise<boolean> {
    return this._subscriptionsService.isMapEngineSwitcherEnabledForStore(storeId);
  }

  private async _deliveryPlanExtrasForStore(storeId: string): Promise<{
    selfDeliveryPlanRequired: boolean;
    maxDeliveryAgentsPlan: number;
    platformDeliveryPoolEnabled: boolean;
  }> {
    const policy =
      await this._subscriptionsService.resolveStoreDeliveryPolicy(storeId);
    return {
      selfDeliveryPlanRequired: policy.selfDeliveryRequired,
      maxDeliveryAgentsPlan: policy.maxDeliveryAgents,
      platformDeliveryPoolEnabled: policy.platformPoolEnabled,
    };
  }

  /** Boutique + formule : paiement à la collecte (pickup) actif pour les clients. */
  async isPickupPayOnDeliveryOfferedByStore(storeId: string): Promise<boolean> {
    const id = String(storeId ?? '').trim();
    if (!Types.ObjectId.isValid(id)) return false;
    const [doc, planAllows] = await Promise.all([
      this._storeModel
        .findById(id)
        .select('acceptsPickupPayOnDelivery')
        .lean()
        .exec(),
      this._pickupPayOnDeliveryEnabledForStore(id),
    ]);
    if (!doc) return false;
    return this._effectiveAcceptsPickupPayOnDelivery(
      doc as Record<string, unknown>,
      planAllows,
    );
  }

  private async _assertPickupPayOnDeliveryAllowedForStore(
    storeId: string,
    wantsPickupPayOnDelivery: boolean,
  ): Promise<void> {
    if (!wantsPickupPayOnDelivery) return;
    const allowed = await this._pickupPayOnDeliveryEnabledForStore(storeId);
    if (!allowed) {
      throw new ForbiddenException('pickup_pay_on_delivery_not_in_plan');
    }
  }

  private _effectiveAcceptsPickupPayOnDelivery(
    doc: Record<string, unknown>,
    planAllows: boolean,
  ): boolean {
    return planAllows && this._docAcceptsPickupPayOnDelivery(doc);
  }

  private _normalizeMealPreOrderCatalogScope(
    value?: string | MealPreOrderCatalogScopeEnum | null,
  ): MealPreOrderCatalogScopeEnum {
    return String(value ?? '').toUpperCase() ===
      MealPreOrderCatalogScopeEnum.CATALOG
      ? MealPreOrderCatalogScopeEnum.CATALOG
      : MealPreOrderCatalogScopeEnum.DAILY_MENU;
  }

  private _docMealPreOrderCatalogScope(
    doc: Record<string, unknown>,
  ): MealPreOrderCatalogScopeEnum {
    return this._normalizeMealPreOrderCatalogScope(
      String(
        doc.mealPreOrderCatalogScope ??
          doc.meal_pre_order_catalog_scope ??
          '',
      ),
    );
  }

  @Inject(DashboardAuditService)
  private readonly _dashboardAudit: DashboardAuditService;

  @Inject(SitemapDispatchService)
  private readonly _sitemapDispatch: SitemapDispatchService;

  @Inject(AuthService)
  private readonly _authService: AuthService;

  getStoreModel() {
    return this._storeModel;
  }

  /** Boutique ACTIVE — vitrine web publique (sans exiger Stripe Connect). */
  async isStoreVisibleOnPublicCatalog(storeId: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(storeId)) {
      return false;
    }
    const store = await this._storeModel
      .findById(storeId)
      .select('status')
      .lean()
      .exec();
    return store?.status === StoreStatusEnum.ACTIVE;
  }

  /**
   * Boutique visible dans l’app mobile client : ACTIVE + onboarding Stripe Connect du vendeur terminé.
   */
  async isStoreVisibleOnMobileApp(storeId: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(storeId)) {
      return false;
    }
    const store = await this._storeModel
      .findById(storeId)
      .select('status owner')
      .lean()
      .exec();
    if (!store || store.status !== StoreStatusEnum.ACTIVE) {
      return false;
    }
    if (!store.owner) {
      return false;
    }
    const ownerOid =
      store.owner instanceof Types.ObjectId
        ? store.owner
        : new Types.ObjectId(String(store.owner));
    const owner = await this._userModel
      .findById(ownerOid)
      .select(
        'stripeConnectAccountId stripeConnectChargesEnabled stripeConnectPayoutsEnabled stripeConnectDetailsSubmitted stripeConnectDisabledReason stripeConnectRequirementsDue stripeConnectRequirementsPastDue',
      )
      .lean()
      .exec();
    return isStripeConnectOnboardingCompleteUser(owner);
  }

  async matchesClientCatalogRegion(
    storeId: string,
    clientRegion: string,
  ): Promise<boolean> {
    if (!Types.ObjectId.isValid(storeId)) {
      return false;
    }
    const target = normalizeCountryCode(clientRegion);
    if (!target) {
      return true;
    }
    const store = await this._storeModel
      .findById(storeId)
      .select('region address')
      .lean()
      .exec();
    if (!store) {
      return false;
    }
    let code = normalizeCountryCode(store.region);
    if (!code && store.address) {
      const addr = await this._addressModel
        .findById(store.address)
        .select('countryCode')
        .lean()
        .exec();
      code = normalizeCountryCode(addr?.countryCode);
    }
    return code === target;
  }

  async isStoreVisibleForClient(
    storeId: string,
    clientPlatform?: string,
    clientRegion?: string,
    user?: UserModel,
  ): Promise<boolean> {
    if (isPlatformAdminUser(user)) {
      if (!Types.ObjectId.isValid(storeId)) {
        return false;
      }
      const store = await this._storeModel
        .findById(storeId)
        .select('status')
        .lean()
        .exec();
      return store?.status === StoreStatusEnum.ACTIVE;
    }
    const base =
      clientPlatform === 'web'
        ? await this.isStoreVisibleOnPublicCatalog(storeId)
        : await this.isStoreVisibleOnMobileApp(storeId);
    if (!base) {
      return false;
    }
    if (clientRegion) {
      return this.matchesClientCatalogRegion(storeId, clientRegion);
    }
    return true;
  }

  async assertStoreVisibleForClient(
    storeId: string,
    clientPlatform?: string,
    clientRegion?: string,
    user?: UserModel,
  ): Promise<void> {
    const ok = await this.isStoreVisibleForClient(
      storeId,
      clientPlatform,
      clientRegion,
      user,
    );
    if (!ok) {
      throw new NotFoundException('store_not_found');
    }
  }

  async findOneById(
    id: string,
    options?: {
      requireMobileVisibility?: boolean;
      clientPlatform?: string;
      countryCode?: string;
      user?: UserModel;
    },
  ) {
    if (options?.requireMobileVisibility) {
      const clientRegion = shouldApplyCatalogRegionFilter(
        options.clientPlatform,
        options.countryCode,
        options.user,
      )
        ? await this._supportedCountries.resolveClientCatalogRegion(
            options.user,
            options.countryCode,
          )
        : undefined;
      await this.assertStoreVisibleForClient(
        id,
        options.clientPlatform,
        clientRegion,
        options.user,
      );
    }
    const store = await this._storeModel
      .findOne({ _id: id })
      .populate('address')
      .populate('owner')
      .populate('ratings')
      .populate('likedBy')
      .exec();
    if (store?.dailyMenuByWeekday?.length) {
      const dailyMenuLimit =
        await this._subscriptionsService.resolveDailyMenuItemLimitForStore(id);
      (store as unknown as { dailyMenuByWeekday: unknown }).dailyMenuByWeekday =
        this.normalizeDailyMenuForApi(
          store.dailyMenuByWeekday as Record<string, unknown>[],
          dailyMenuLimit,
        );
    }
    return store;
  }

  /**
   * Note boutique affichée client : moyenne des avis plats
   * (somme des `rate` / nombre d’avis), hors comptes démo seed.
   */
  private async productReviewsAverageForStore(
    storeOid: Types.ObjectId,
  ): Promise<{ averageRating: number; reviewCount: number }> {
    const rows = await this._productRatingModel
      .aggregate<{ rate?: number; userEmail?: string }>([
        {
          $lookup: {
            from: 'products',
            localField: 'product',
            foreignField: '_id',
            as: 'p',
          },
        },
        { $unwind: '$p' },
        { $match: { 'p.store': storeOid } },
        {
          $lookup: {
            from: 'users',
            localField: 'user',
            foreignField: '_id',
            as: 'u',
          },
        },
        {
          $project: {
            rate: 1,
            userEmail: { $arrayElemAt: ['$u.email', 0] },
          },
        },
      ])
      .exec();

    let sum = 0;
    let count = 0;
    for (const row of rows) {
      if (isDemoProductRaterEmail(row.userEmail)) continue;
      const rate = Number(row.rate);
      if (!Number.isFinite(rate)) continue;
      sum += Math.min(5, Math.max(1, Math.round(rate)));
      count += 1;
    }
    if (count === 0) {
      return { averageRating: 0, reviewCount: 0 };
    }
    const averageRating = Math.round((sum / count) * 10) / 10;
    return { averageRating, reviewCount: count };
  }

  /**
   * Fiche minimale pour l’écran « menu boutique » app (sans populate) — beaucoup plus rapide que {@link findOneById}.
   */
  async findPublicStoreMenuMeta(
    id: string,
    options?: { clientPlatform?: string; countryCode?: string; user?: UserModel },
  ): Promise<Record<string, unknown> | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    const clientRegion = shouldApplyCatalogRegionFilter(
      options?.clientPlatform,
      options?.countryCode,
      options?.user,
    )
      ? await this._supportedCountries.resolveClientCatalogRegion(
          options?.user,
          options?.countryCode,
        )
      : undefined;
    if (
      !(await this.isStoreVisibleForClient(
        id,
        options?.clientPlatform,
        clientRegion,
        options?.user,
      ))
    ) {
      return null;
    }
    return this._cacheLayer.getOrSet(
      'publicCatalog',
      AppCacheKeys.storeMeta(id),
      apiPublicCacheTtlMs(),
      () => this._loadPublicStoreMenuMeta(id),
    );
  }

  private async _loadPublicStoreMenuMeta(
    id: string,
  ): Promise<Record<string, unknown> | null> {
    const storeOid = new Types.ObjectId(id);
    const doc = await this._storeModel
      .findById(storeOid)
      .select(
        'bio profileImage name status email phoneNumber currency region supportsShipping acceptsOrders tradingOverride tradingOverrideUntil acceptsMealPreOrders acceptsPickupPayOnDelivery defaultPickupPayOnPickup mealPreOrderCatalogScope mealPreOrderWeekdayAvailability timezone workingHours locatorEmbedSrc locatorEmbedConfig',
      )
      .populate({
        path: 'address',
        select: 'address city country countryCode zipCode label location',
      })
      .lean()
      .exec();
    if (doc == null) {
      return null;
    }
    const [{ averageRating, reviewCount }, ordersCount, planByStore] =
      await Promise.all([
        this.productReviewsAverageForStore(storeOid),
        this._orderModel
          .countDocuments({
            store: storeOid,
            status: { $ne: OrderStatusEnum.CANCELLED },
          })
          .exec(),
        this._resolveSubscriptionPlanByStoreIds([id]),
      ]);
    const planName =
      String(planByStore.get(id) ?? '').trim() || 'FREE';
    const storeSubscriptionEnabled =
      await this._subscriptionsService.isStoreSubscriptionEnabledForPlanName(
        planName,
      );
    const mealPreOrderPlanEnabled =
      await this._subscriptionsService.isMealPreOrderEnabledForPlanName(
        planName,
      );
    const pickupPayOnDeliveryPlanEnabled =
      await this._subscriptionsService.isPickupPayOnDeliveryEnabledForPlanName(
        planName,
      );
    const marketingToolsPlanEnabled =
      await this._subscriptionsService.isMarketingToolsEnabledForPlanName(
        planName,
      );
    const mapEngineSwitcherPlanEnabled =
      await this._subscriptionsService.isMapEngineSwitcherEnabledForPlanName(
        planName,
      );
    const deliveryPlanExtras = await this._deliveryPlanExtrasForStore(id);
    const o = doc as unknown as Record<string, unknown>;
    const effectiveTimezone = await this.resolveEffectiveTimezoneForStore(
      doc as { timezone?: string; region?: string },
    );
    const plain: Record<string, unknown> = {
      ...o,
      averageRating,
      reviewCount,
      ordersCount,
      subscriptionPlan: planName,
      storeSubscriptionEnabled,
      mealPreOrderPlanEnabled,
      pickupPayOnDeliveryPlanEnabled,
      marketingToolsPlanEnabled,
      mapEngineSwitcherPlanEnabled,
      ...deliveryPlanExtras,
      acceptsMealPreOrders: this._effectiveAcceptsMealPreOrders(
        o,
        mealPreOrderPlanEnabled,
      ),
      acceptsPickupPayOnDelivery: this._effectiveAcceptsPickupPayOnDelivery(
        o,
        pickupPayOnDeliveryPlanEnabled,
      ),
      defaultPickupPayOnPickup: this._docDefaultPickupPayOnPickup(
        o as Record<string, unknown>,
      ),
      mealPreOrderCatalogScope: this._docMealPreOrderCatalogScope(o),
      // Calendrier jours précommande pour le date picker mobile
      mealPreOrderWeekdayAvailability:
        serializeMealPreOrderWeekdayAvailabilityForApi(
          o['mealPreOrderWeekdayAvailability'] as
            | Record<string, unknown>
            | undefined,
        ),
      timezone: effectiveTimezone,
      workingHours: serializeStoreWorkingHoursForApi(
        o['workingHours'] as Record<string, unknown> | undefined,
      ),
    };
    const oid = o['_id'];
    if (
      oid != null &&
      typeof (oid as { toString?: () => string }).toString === 'function'
    ) {
      plain['id'] = (oid as { toString: () => string }).toString();
    }
    delete plain['_id'];
    delete plain['__v'];
    return plain;
  }

  async create(dto: CreateStoreDto, user: UserModel) {
    const { address, timezone, workingHours, ...args } = dto;
    this._assertVendorShopAddressForOnboarding(address);
    await this._businessTypesService.assertActiveSlug(args.businessType);
    const fullUser = await this._usersService.findById(
      (user._id as { toString(): string }).toString(),
    );
    await this._supportedCountries.assertVendorApplicationCompatible(
      fullUser,
      dto,
    );
    const storeRegion = this._resolveStoreRegion(dto);
    const derivedCurrency = await this._resolveCurrencyForCountryCode(
      storeRegion,
    );
    const ownerStoreCount = await this._storeModel
      .countDocuments({ owner: user._id })
      .exec();
    const creationLimit =
      await this._subscriptionsService.resolveStoreCreationLimitForOwner(
        user._id as Types.ObjectId,
      );
    if (creationLimit != null && ownerStoreCount >= creationLimit) {
      throw new ForbiddenException('store_limit_reached_for_plan');
    }
    const exists = await this._storeModel.findOne({ name: args.name }).exec();

    if (exists) {
      throw new ConflictException('store_already_exists');
    }

    const wantsPreOrders = this._normalizeMealPreOrdersFlag(
      args.acceptsMealPreOrders,
    );
    if (wantsPreOrders) {
      const allowed =
        await this._subscriptionsService.isMealPreOrderEnabledForPlanName(
          'FREE',
        );
      if (!allowed) {
        throw new ForbiddenException('meal_pre_order_not_in_plan');
      }
    }

    const wantsPickupPayOnDelivery = this._normalizePickupPayOnDeliveryFlag(
      args.acceptsPickupPayOnDelivery,
    );
    if (wantsPickupPayOnDelivery) {
      const allowed =
        await this._subscriptionsService.isPickupPayOnDeliveryEnabledForPlanName(
          'FREE',
        );
      if (!allowed) {
        throw new ForbiddenException('pickup_pay_on_delivery_not_in_plan');
      }
    }

    const addr = await this._addressesService.create(
      {
        ...address,
        type: AddressTypeEnum.SHOP,
      },
      user,
    );

    if (!addr) {
      throw new ConflictException('address_not_found');
    }

    const normalizedTimezone = normalizeStoreTimezone(timezone);
    const normalizedWorkingHours = normalizeStoreWorkingHours(workingHours);

    const store = await this._storeModel.create({
      ...args,
      region: storeRegion,
      currency: derivedCurrency,
      ...(normalizedTimezone ? { timezone: normalizedTimezone } : {}),
      ...(normalizedWorkingHours ? { workingHours: normalizedWorkingHours } : {}),
      address: addr._id,
      owner: user._id,
      ...(await this._resolveVendorDeliveryDriverSettings(undefined, 'FREE', args)),
      acceptsMealPreOrders: wantsPreOrders,
      mealPreOrderCatalogScope: this._normalizeMealPreOrderCatalogScope(
        args.mealPreOrderCatalogScope,
      ),
      acceptsPickupPayOnDelivery: wantsPickupPayOnDelivery,
      defaultPickupPayOnPickup: this._normalizeDefaultPickupPayOnPickupFlag(
        args.defaultPickupPayOnPickup,
        wantsPickupPayOnDelivery,
      ),
    });

    if (!store) {
      throw new BadRequestException('could_not_create_store');
    }

    await this._usersService.addStore(store, user);

    await this._storeModel.updateOne(
      { _id: store._id },
      {
        $push: {
          vendorMessages: {
            message:
              'Votre dossier a bien été reçu. Notre équipe examine votre demande. Toute mise à jour apparaîtra ici.',
            from: 'SYSTEM',
            createdAt: new Date(),
          },
        },
      },
    );

    this._wsInboxNotify.notifyUserInboxRefresh(
      (user._id as { toString(): string }).toString(),
    );

    await this._teamsService.bootstrapStoreTeam(
      store._id.toString(),
      user._id as Types.ObjectId,
    );

    await this._subscriptionsService.ensureStoreDefaultFreePlan(
      store._id as Types.ObjectId,
      user._id as Types.ObjectId,
    );

    return this.findOneById(store._id.toString());
  }

  /** Résumé boutique pour l'écran vendeur (statut + fiche éditable si PENDING/REVISION/ACTIVE propriétaire). Messages via `findMyStoreMessages` + WS. */
  async findMyStoreSummary(user: UserModel, storeId?: string) {
    const access = await this._storeAccess.resolveStoreAccess(user);
    const requested = storeId?.trim();
    let targetId = requested;
    if (!targetId) {
      const owned =
        access.find((a) => a.isOwner)?.storeId ?? access[0]?.storeId;
      targetId = owned;
    }
    if (!targetId) {
      return { store: null as null };
    }
    const row = access.find((a) => a.storeId === targetId);
    if (!row) {
      throw new ForbiddenException('store_not_found');
    }

    const store = await this._storeModel
      .findById(targetId)
      .populate({
        path: 'address',
        select: 'address city country zipCode countryCode location',
      })
      .select(
        'name bio businessType email phoneNumber currency region status acceptsOrders tradingOverride tradingOverrideUntil canCreateProducts createdAt updatedAt supportsShipping shippingZones vendorManagesDeliveryDrivers deliveryAssignmentMode address profileImage dailyMenuByWeekday owner acceptsMealPreOrders acceptsPickupPayOnDelivery defaultPickupPayOnPickup mealPreOrderCatalogScope mealPreOrderWeekdayAvailability partnerBadgeCode timezone workingHours commissionRetrieveStrategy',
      )
      .lean()
      .exec();
    if (!store) {
      return { store: null as null };
    }
    const isOwner =
      row.isOwner ||
      String((store as { owner?: { toString(): string } }).owner ?? '') ===
        String(user._id);
    const doc = store as Record<string, unknown>;
    const st = doc.status as StoreStatusEnum;
    const canEditApplication =
      isOwner &&
      [
        StoreStatusEnum.PENDING,
        StoreStatusEnum.REVISION,
        StoreStatusEnum.ACTIVE,
      ].includes(st);

    const addr = doc.address as AddressModel & {
      location?: { coordinates?: number[] };
    };
    const coords = addr?.location?.coordinates ?? [0, 0];
    const zones = (doc.shippingZones as Record<string, unknown>[]) ?? [];
    const effectiveTimezone = await this.resolveEffectiveTimezoneForStore(
      doc as { timezone?: string; region?: string },
    );
    const storeRegion = String(
      doc.region ?? addr?.countryCode ?? '',
    )
      .trim()
      .toUpperCase();
    let effectiveCurrency = String(doc.currency ?? 'CAD');
    if (/^[A-Z]{2}$/.test(storeRegion)) {
      try {
        effectiveCurrency =
          await this._resolveCurrencyForCountryCode(storeRegion);
      } catch {
        /* conserver doc.currency si région non configurée */
      }
    }
    /** Fiche complète pour l’UI (lecture / édition selon canEditApplication). */
    const profile = {
      name: String(doc.name ?? ''),
      bio: String(doc.bio ?? ''),
      businessType: doc.businessType
        ? String(doc.businessType)
        : undefined,
      email: String(doc.email ?? ''),
      phoneNumber: String(doc.phoneNumber ?? ''),
      currency: effectiveCurrency,
      region: storeRegion || '',
      supportsShipping: !!doc.supportsShipping,
      acceptsMealPreOrders: this._docAcceptsMealPreOrders(
        doc as Record<string, unknown>,
      ),
      acceptsPickupPayOnDelivery: this._docAcceptsPickupPayOnDelivery(
        doc as Record<string, unknown>,
      ),
      defaultPickupPayOnPickup: this._docDefaultPickupPayOnPickup(
        doc as Record<string, unknown>,
      ),
      mealPreOrderCatalogScope: this._docMealPreOrderCatalogScope(
        doc as Record<string, unknown>,
      ),
      // Exposé pour la page Paramètres « Calendrier précommandes »
      mealPreOrderWeekdayAvailability:
        serializeMealPreOrderWeekdayAvailabilityForApi(
          doc.mealPreOrderWeekdayAvailability as
            | Record<string, unknown>
            | undefined,
        ),
      vendorManagesDeliveryDrivers: !!doc.vendorManagesDeliveryDrivers,
      deliveryAssignmentMode: String(
        doc.deliveryAssignmentMode ?? 'SEMI_AUTO',
      ).toUpperCase(),
      shippingZones: zones.map((z) => ({
        minDistance: Number(z.minDistance ?? 0),
        maxDistance: Number(z.maxDistance ?? 0),
        price: Number(z.price ?? 0),
      })),
      address: {
        address: addr?.address ?? '',
        city: addr?.city ?? '',
        country: addr?.country ?? '',
        zipCode: addr?.zipCode ?? '',
        countryCode: addr?.countryCode ?? 'CA',
        latitude: coords[1] ?? 0,
        longitude: coords[0] ?? 0,
      },
      timezone: effectiveTimezone,
      workingHours: serializeStoreWorkingHoursForApi(
        doc.workingHours as Record<string, unknown> | undefined,
      ),
      commissionRetrieveStrategy: normalizeCommissionRetrieveStrategy(
        doc.commissionRetrieveStrategy,
      ),
      locatorEmbedSrc: String(doc.locatorEmbedSrc ?? '').trim() || undefined,
      locatorEmbedConfig: locatorPlusConfigFromDoc(doc),
      locatorEmbedHtml: locatorAdminHtmlFromDoc(doc),
    };

    const profileImage = await this._mediasService.resolvePublicMediaUrl(
      typeof doc.profileImage === 'string' ? doc.profileImage : undefined,
    );

    const rawMenu =
      (doc.dailyMenuByWeekday as Array<Record<string, unknown>> | undefined) ??
      [];
    const dailyMenuLimit =
      await this._subscriptionsService.resolveDailyMenuItemLimitForStore(
        targetId,
      );
    const dailyMenuByWeekday = this.normalizeDailyMenuForApi(
      rawMenu,
      dailyMenuLimit,
    );
    const mealPreOrderPlanEnabled =
      await this._mealPreOrderEnabledForStore(targetId);
    const pickupPayOnDeliveryPlanEnabled =
      await this._pickupPayOnDeliveryEnabledForStore(targetId);
    const marketingToolsPlanEnabled =
      await this._marketingToolsEnabledForStore(targetId);
    const mapEngineSwitcherPlanEnabled =
      await this._mapEngineSwitcherEnabledForStore(targetId);
    const planMapEngines =
      await this._subscriptionsService.resolveMapEngineAvailabilityForStore(
        targetId,
      );
    const vendorGeocoding =
      await this._subscriptionsService.resolveVendorGeocodingForStore(targetId);
    const vendorRouting =
      await this._subscriptionsService.resolveVendorRoutingForStore(targetId);
    const deliveryPlanExtras = await this._deliveryPlanExtrasForStore(targetId);

    return {
      store: {
        id: (doc._id as { toString(): string }).toString(),
        name: doc.name as string,
        status: doc.status as string,
        acceptsOrders: !!doc.acceptsOrders,
        // Switch vendeur : null = suivre horaires (ou ouvert si pas d’horaires).
        tradingOverride: normalizeTradingOverride(doc.tradingOverride),
        tradingOverrideUntil: doc.tradingOverrideUntil
          ? new Date(doc.tradingOverrideUntil as string | Date).toISOString()
          : null,
        canCreateProducts: !!doc.canCreateProducts,
        supportsShipping: !!doc.supportsShipping,
        acceptsMealPreOrders: this._docAcceptsMealPreOrders(
          doc as Record<string, unknown>,
        ),
        acceptsPickupPayOnDelivery: this._docAcceptsPickupPayOnDelivery(
          doc as Record<string, unknown>,
        ),
        defaultPickupPayOnPickup: this._docDefaultPickupPayOnPickup(
          doc as Record<string, unknown>,
        ),
        mealPreOrderPlanEnabled,
        pickupPayOnDeliveryPlanEnabled,
        marketingToolsPlanEnabled,
        mapEngineSwitcherPlanEnabled,
        mapEngineMapboxPlanEnabled: planMapEngines.mapbox,
        mapEngineGooglePlanEnabled: planMapEngines.google,
        mapEngineOsmPlanEnabled: planMapEngines.osm,
        vendorGeocodingEngine: vendorGeocoding.fallback,
        vendorGeocodingEnginePool: vendorGeocoding.pool,
        vendorRoutingEngine: vendorRouting.fallback,
        vendorRoutingEnginePool: vendorRouting.pool,
        ...deliveryPlanExtras,
        vendorManagesDeliveryDrivers: !!doc.vendorManagesDeliveryDrivers,
        deliveryAssignmentMode: String(
          doc.deliveryAssignmentMode ?? 'SEMI_AUTO',
        ).toUpperCase(),
        createdAt: doc.createdAt,
        updatedAt: doc.updatedAt,
        currency: profile.currency,
        canEditApplication,
        profile,
        application: canEditApplication ? profile : null,
        profileImage,
        dailyMenuByWeekday,
        partnerBadge: serializePartnerBadge(
          String(doc.partnerBadgeCode ?? '').trim() || null,
        ),
      },
    };
  }

  async updateVendorDailyMenu(
    storeId: string,
    user: UserModel,
    slots: DailyMenuSlotDto[],
  ) {
    this.assertVendorStripeConnectReadyForWrites(user);
    // Admin / équipe boutique : pas seulement le propriétaire (owner-only cassait le filtre admin).
    await this._storeAccess.assertStoreAccess(
      user,
      storeId,
      'catalog.daily_menu.edit',
    );

    const merged = new Map<
      number,
      Array<{
        productId: string;
        stockUnlimited: boolean;
        stockRemaining: number;
        addonsAvailability?: DailyMenuItemDto['addonsAvailability'];
      }>
    >();
    const dailyMenuLimit =
      await this._subscriptionsService.resolveDailyMenuItemLimitForStore(
        storeId,
      );
    for (let d = 0; d <= 6; d++) {
      merged.set(d, []);
    }
    for (const s of slots) {
      const d = Math.min(6, Math.max(0, Math.floor(Number(s.dayOfWeek))));
      const entries = this.dailyMenuEntriesFromSlotDto(s);
      const byPid = new Map<
        string,
        {
          productId: string;
          stockUnlimited: boolean;
          stockRemaining: number;
          addonsAvailability?: DailyMenuItemDto['addonsAvailability'];
        }
      >();
      for (const e of entries) {
        byPid.set(e.productId, e);
      }
      if (dailyMenuLimit != null && byPid.size > dailyMenuLimit) {
        throw new ForbiddenException('daily_menu_limit_reached_for_plan');
      }
      merged.set(d, [...byPid.values()]);
    }

    const allIds = [
      ...new Set([...merged.values()].flat().map((e) => e.productId)),
    ];
    if (allIds.length) {
      const n = await this._productModel
        .countDocuments({
          store: storeId,
          _id: { $in: allIds },
        })
        .exec();
      if (n !== allIds.length) {
        throw new BadRequestException('daily_menu_product_not_in_store');
      }
    }

    // ── Boissons du jour — même logique de dédoublonnage (pas d'addons). ──
    const mergedDrinks = new Map<number, Array<{ drinkId: string; stockUnlimited: boolean; stockRemaining: number }>>();
    for (let d = 0; d <= 6; d++) mergedDrinks.set(d, []);
    for (const s of slots) {
      const d = Math.min(6, Math.max(0, Math.floor(Number(s.dayOfWeek))));
      if (!Array.isArray(s.drinkItems) || !s.drinkItems.length) continue;
      const byDid = new Map<string, { drinkId: string; stockUnlimited: boolean; stockRemaining: number }>();
      for (const di of s.drinkItems) {
        byDid.set(di.drinkId, {
          drinkId: di.drinkId,
          stockUnlimited: di.stockUnlimited,
          stockRemaining: di.stockUnlimited ? 0 : Math.max(0, di.stockRemaining ?? 0),
        });
      }
      mergedDrinks.set(d, [...byDid.values()]);
    }

    // Valider que les boissons appartiennent bien à la boutique.
    const allDrinkIds = [...new Set([...mergedDrinks.values()].flat().map((e) => e.drinkId))];
    if (allDrinkIds.length) {
      const nDrinks = await this._drinkModel.countDocuments({ store: storeId, _id: { $in: allDrinkIds } }).exec();
      if (nDrinks !== allDrinkIds.length) {
        throw new BadRequestException('daily_menu_drink_not_in_store');
      }
    }

    // ── Bundles du jour — même logique de dédoublonnage. ──
    const mergedBundles = new Map<number, Array<{ bundleId: string; stockUnlimited: boolean; stockRemaining: number }>>();
    for (let d = 0; d <= 6; d++) mergedBundles.set(d, []);
    for (const s of slots) {
      const d = Math.min(6, Math.max(0, Math.floor(Number(s.dayOfWeek))));
      if (!Array.isArray(s.bundleItems) || !s.bundleItems.length) continue;
      const byBid = new Map<string, { bundleId: string; stockUnlimited: boolean; stockRemaining: number }>();
      for (const bi of s.bundleItems) {
        byBid.set(bi.bundleId, {
          bundleId: bi.bundleId,
          stockUnlimited: bi.stockUnlimited,
          stockRemaining: bi.stockUnlimited ? 0 : Math.max(0, bi.stockRemaining ?? 0),
        });
      }
      mergedBundles.set(d, [...byBid.values()]);
    }

    // Valider que les bundles appartiennent bien à la boutique.
    const allBundleIds = [...new Set([...mergedBundles.values()].flat().map((e) => e.bundleId))];
    if (allBundleIds.length) {
      const nBundles = await this._productBundleModel.countDocuments({ storeId, _id: { $in: allBundleIds } }).exec();
      if (nBundles !== allBundleIds.length) {
        throw new BadRequestException('daily_menu_bundle_not_in_store');
      }
    }

    const dailyMenuByWeekday = [...merged.entries()].map(
      ([dayOfWeek, itemList]) => ({
        dayOfWeek,
        items: itemList.map((it) => {
          const doc: Record<string, unknown> = {
            productId: new Types.ObjectId(it.productId),
            stockUnlimited: it.stockUnlimited,
            stockRemaining: it.stockUnlimited
              ? 0
              : Math.max(0, it.stockRemaining),
          };
          const addons = this.sanitizeAddonsAvailability(it.addonsAvailability);
          if (addons) doc.addonsAvailability = addons;
          return doc;
        }),
        // Boissons du jour pour ce dayOfWeek.
        drinkItems: (mergedDrinks.get(dayOfWeek) ?? []).map((di) => ({
          drinkId: new Types.ObjectId(di.drinkId),
          stockUnlimited: di.stockUnlimited,
          stockRemaining: di.stockUnlimited ? 0 : Math.max(0, di.stockRemaining),
        })),
        // Bundles du jour pour ce dayOfWeek.
        bundleItems: (mergedBundles.get(dayOfWeek) ?? []).map((bi) => ({
          bundleId: new Types.ObjectId(bi.bundleId),
          stockUnlimited: bi.stockUnlimited,
          stockRemaining: bi.stockUnlimited ? 0 : Math.max(0, bi.stockRemaining),
        })),
      }),
    );

    await this._storeModel
      .updateOne({ _id: storeId }, { $set: { dailyMenuByWeekday } })
      .exec();

    await this._invalidatePublicCatalogCachesForStore(storeId);

    return this.findMyStoreSummary(user, storeId);
  }

  /** Changements menu / commandes / livraison → listing client (recherche, accueil, menu boutique). */
  private async _invalidatePublicCatalogCachesForStore(
    storeId: string,
  ): Promise<void> {
    try {
      await this._cacheLayer.bustCatalogListing(storeId);
      await this._productCategoryService.invalidatePublicListCache();
    } catch (err) {
      this._logger.warn(
        `public catalog cache bust failed for store ${storeId}: ${(err as Error).message}`,
      );
    }
  }

  /** @deprecated use {@link _invalidatePublicCatalogCachesForStore} */
  private async _invalidateCatalogListingAfterDailyMenuChange(
    storeId: string,
  ): Promise<void> {
    await this._invalidatePublicCatalogCachesForStore(storeId);
  }

  private stringifyIdLike(value: unknown): string {
    if (value == null) return '';
    if (typeof value === 'object' && value !== null && 'toString' in value) {
      return (value as { toString(): string }).toString();
    }
    return String(value);
  }

  /** Menu du jour normalisé pour l’API (app mobile + dashboard). */
  private normalizeDailyMenuForApi(
    rows: Array<Record<string, unknown>> | undefined | null,
    maxItemsPerDay?: number | null,
  ) {
    type NormalizedRow = {
      dayOfWeek: number;
      items: Array<{ productId: string; stockUnlimited: boolean; stockRemaining: number; soldOut: boolean; addonsAvailability?: DailyMenuItemDto['addonsAvailability'] }>;
      drinkItems: Array<{ drinkId: string; stockUnlimited: boolean; stockRemaining: number; soldOut: boolean }>;
      bundleItems: Array<{ bundleId: string; stockUnlimited: boolean; stockRemaining: number; soldOut: boolean }>;
    };
    if (!rows?.length) return [] as NormalizedRow[];
    return rows.map((row) => {
      const dayOfWeek = Math.min(
        6,
        Math.max(0, Number((row as { dayOfWeek?: number }).dayOfWeek ?? 0)),
      );
      const items: Array<{
        productId: string;
        stockUnlimited: boolean;
        stockRemaining: number;
        soldOut: boolean;
        addonsAvailability?: DailyMenuItemDto['addonsAvailability'];
      }> = [];
      const rawItems = (row as { items?: unknown[] }).items;
      if (Array.isArray(rawItems) && rawItems.length) {
        for (const it of rawItems) {
          const o = it as Record<string, unknown>;
          const pid = this.stringifyIdLike(o.productId);
          if (!pid) continue;
          const stockUnlimited = Boolean(o.stockUnlimited ?? true);
          const stockRemaining = stockUnlimited
            ? 0
            : Math.max(0, Math.floor(Number(o.stockRemaining ?? 0)));
          const addons = this.parseAddonsAvailabilityFromDoc(o.addonsAvailability);
          items.push({
            productId: pid,
            stockUnlimited,
            stockRemaining,
            soldOut: !stockUnlimited && stockRemaining <= 0,
            ...(addons ? { addonsAvailability: addons } : {}),
          });
        }
      } else {
        const pids = (row as { productIds?: unknown[] }).productIds;
        if (Array.isArray(pids)) {
          for (const id of pids) {
            const pid = this.stringifyIdLike(id);
            if (!pid) continue;
            items.push({
              productId: pid,
              stockUnlimited: true,
              stockRemaining: 0,
              soldOut: false,
            });
          }
        }
      }
      const cappedItems =
        maxItemsPerDay != null && maxItemsPerDay > 0
          ? items.slice(0, maxItemsPerDay)
          : items;

      // Boissons du jour — simple stock sans addons.
      const drinkItems: Array<{ drinkId: string; stockUnlimited: boolean; stockRemaining: number; soldOut: boolean }> = [];
      const rawDrinkItems = (row as { drinkItems?: unknown[] }).drinkItems;
      if (Array.isArray(rawDrinkItems)) {
        for (const di of rawDrinkItems) {
          const o = di as Record<string, unknown>;
          const did = this.stringifyIdLike(o.drinkId);
          if (!did) continue;
          const su = Boolean(o.stockUnlimited ?? true);
          const sr = su ? 0 : Math.max(0, Math.floor(Number(o.stockRemaining ?? 0)));
          drinkItems.push({ drinkId: did, stockUnlimited: su, stockRemaining: sr, soldOut: !su && sr <= 0 });
        }
      }

      // Bundles du jour — simple stock sans addons.
      const bundleItems: Array<{ bundleId: string; stockUnlimited: boolean; stockRemaining: number; soldOut: boolean }> = [];
      const rawBundleItems = (row as { bundleItems?: unknown[] }).bundleItems;
      if (Array.isArray(rawBundleItems)) {
        for (const bi of rawBundleItems) {
          const o = bi as Record<string, unknown>;
          const bid = this.stringifyIdLike(o.bundleId);
          if (!bid) continue;
          const su = Boolean(o.stockUnlimited ?? true);
          const sr = su ? 0 : Math.max(0, Math.floor(Number(o.stockRemaining ?? 0)));
          bundleItems.push({ bundleId: bid, stockUnlimited: su, stockRemaining: sr, soldOut: !su && sr <= 0 });
        }
      }

      return { dayOfWeek, items: cappedItems, drinkItems, bundleItems };
    });
  }

  private dailyMenuEntriesFromSlotDto(s: DailyMenuSlotDto): {
    productId: string;
    stockUnlimited: boolean;
    stockRemaining: number;
    addonsAvailability?: DailyMenuItemDto['addonsAvailability'];
  }[] {
    if (s.items?.length) {
      return s.items.map((i) => ({
        productId: String(i.productId).trim(),
        stockUnlimited: !!i.stockUnlimited,
        stockRemaining: i.stockUnlimited
          ? 0
          : Math.max(0, Math.floor(Number(i.stockRemaining ?? 0))),
        addonsAvailability: this.sanitizeAddonsAvailability(
          i.addonsAvailability,
        ),
      }));
    }
    return (s.productIds ?? [])
      .map(String)
      .map((x) => x.trim())
      .filter(Boolean)
      .map((productId) => ({
        productId,
        stockUnlimited: true,
        stockRemaining: 0,
      }));
  }

  private parseAddonsAvailabilityFromDoc(
    raw: unknown,
  ): DailyMenuItemDto['addonsAvailability'] | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const o = raw as Record<string, unknown>;
    return this.sanitizeAddonsAvailability({
      variantIndexes: Array.isArray(o.variantIndexes)
        ? (o.variantIndexes as unknown[]).map((n) => Number(n))
        : undefined,
      complements: Array.isArray(o.complements)
        ? (o.complements as unknown[]).map((row) => {
            const r = row as Record<string, unknown>;
            return {
              groupIndex: Number(r.groupIndex),
              optionIndexes: Array.isArray(r.optionIndexes)
                ? (r.optionIndexes as unknown[]).map((n) => Number(n))
                : [],
            };
          })
        : undefined,
      supplementIndexes: Array.isArray(o.supplementIndexes)
        ? (o.supplementIndexes as unknown[]).map((n) => Number(n))
        : undefined,
    });
  }

  private sanitizeAddonsAvailability(
    raw: DailyMenuItemDto['addonsAvailability'] | undefined,
  ): DailyMenuItemDto['addonsAvailability'] | undefined {
    if (!raw) return undefined;
    const out: DailyMenuItemDto['addonsAvailability'] = {};
    if (Array.isArray(raw.variantIndexes)) {
      out.variantIndexes = [
        ...new Set(
          raw.variantIndexes
            .map((n) => Math.floor(Number(n)))
            .filter((n) => n >= 0),
        ),
      ].sort((a, b) => a - b);
    }
    if (Array.isArray(raw.complements) && raw.complements.length) {
      const groups = raw.complements
        .map((g) => ({
          groupIndex: Math.floor(Number(g.groupIndex)),
          optionIndexes: [
            ...new Set(
              (g.optionIndexes ?? [])
                .map((n) => Math.floor(Number(n)))
                .filter((n) => n >= 0),
            ),
          ].sort((a, b) => a - b),
        }))
        .filter((g) => g.groupIndex >= 0 && g.optionIndexes.length > 0)
        .sort((a, b) => a.groupIndex - b.groupIndex);
      if (groups.length) out.complements = groups;
    }
    if (Array.isArray(raw.supplementIndexes)) {
      out.supplementIndexes = [
        ...new Set(
          raw.supplementIndexes
            .map((n) => Math.floor(Number(n)))
            .filter((n) => n >= 0),
        ),
      ].sort((a, b) => a - b);
    }
    if (Object.keys(out).length === 0) {
      return undefined;
    }
    return out;
  }

  private async dailyMenuNeedsLimitedDecrement(
    storeId: string,
    dayOfWeek: number,
    productId: string,
  ): Promise<boolean> {
    const doc = await this._storeModel
      .findById(storeId)
      .select('dailyMenuByWeekday')
      .lean()
      .exec();
    const dailyMenuLimit =
      await this._subscriptionsService.resolveDailyMenuItemLimitForStore(
        storeId,
      );
    const rows = this.normalizeDailyMenuForApi(
      (doc?.dailyMenuByWeekday as Record<string, unknown>[]) ?? [],
      dailyMenuLimit,
    );
    const entry = rows
      .find((r) => r.dayOfWeek === dayOfWeek)
      ?.items.find((i) => i.productId === productId);
    return !!entry && !entry.stockUnlimited;
  }

  private async doAtomicDecrementDailyMenuProductStock(
    storeId: string,
    dayOfWeek: number,
    productId: string,
    qty: number,
  ): Promise<boolean> {
    const dow = Math.min(6, Math.max(0, dayOfWeek));
    const pid = new Types.ObjectId(productId);
    const res = await this._storeModel.updateOne(
      {
        _id: storeId,
        dailyMenuByWeekday: {
          $elemMatch: {
            dayOfWeek: dow,
            items: {
              $elemMatch: {
                productId: pid,
                stockUnlimited: false,
                stockRemaining: { $gte: qty },
              },
            },
          },
        },
      },
      {
        $inc: { 'dailyMenuByWeekday.$[slot].items.$[it].stockRemaining': -qty },
      },
      {
        arrayFilters: [
          { 'slot.dayOfWeek': dow },
          { 'it.productId': pid, 'it.stockUnlimited': false },
        ],
      },
    );
    return res.modifiedCount === 1;
  }

  private async atomicIncrementDailyMenuProductStock(
    storeId: string,
    dayOfWeek: number,
    productId: string,
    qty: number,
  ): Promise<void> {
    const dow = Math.min(6, Math.max(0, dayOfWeek));
    const pid = new Types.ObjectId(productId);
    await this._storeModel.updateOne(
      { _id: storeId },
      {
        $inc: { 'dailyMenuByWeekday.$[slot].items.$[it].stockRemaining': qty },
      },
      {
        arrayFilters: [
          { 'slot.dayOfWeek': dow },
          { 'it.productId': pid, 'it.stockUnlimited': false },
        ],
      },
    );
  }

  private async tryConsumeDailyMenuStock(
    storeId: string,
    dayOfWeek: number,
    productId: string,
    qty: number,
  ): Promise<'skip' | 'ok' | 'fail'> {
    if (
      !(await this.dailyMenuNeedsLimitedDecrement(
        storeId,
        dayOfWeek,
        productId,
      ))
    ) {
      return 'skip';
    }
    const ok = await this.doAtomicDecrementDailyMenuProductStock(
      storeId,
      dayOfWeek,
      productId,
      qty,
    );
    return ok ? 'ok' : 'fail';
  }

  /** Vérifie si un bundle du menu du jour a un stock limité à décrémenter. */
  private async dailyMenuBundleNeedsLimitedDecrement(
    storeId: string,
    dayOfWeek: number,
    bundleId: string,
  ): Promise<boolean> {
    const doc = await this._storeModel
      .findById(storeId)
      .select('dailyMenuByWeekday')
      .lean()
      .exec();
    const rows = this.normalizeDailyMenuForApi(
      (doc?.dailyMenuByWeekday as Record<string, unknown>[]) ?? [],
    );
    const entry = rows
      .find((r) => r.dayOfWeek === dayOfWeek)
      ?.bundleItems.find((i) => i.bundleId === bundleId);
    return !!entry && !entry.stockUnlimited;
  }

  private async doAtomicDecrementDailyMenuBundleStock(
    storeId: string,
    dayOfWeek: number,
    bundleId: string,
    qty: number,
  ): Promise<boolean> {
    const dow = Math.min(6, Math.max(0, dayOfWeek));
    const bid = new Types.ObjectId(bundleId);
    const res = await this._storeModel.updateOne(
      {
        _id: storeId,
        dailyMenuByWeekday: {
          $elemMatch: {
            dayOfWeek: dow,
            bundleItems: {
              $elemMatch: {
                bundleId: bid,
                stockUnlimited: false,
                stockRemaining: { $gte: qty },
              },
            },
          },
        },
      },
      {
        $inc: {
          'dailyMenuByWeekday.$[slot].bundleItems.$[it].stockRemaining': -qty,
        },
      },
      {
        arrayFilters: [
          { 'slot.dayOfWeek': dow },
          { 'it.bundleId': bid, 'it.stockUnlimited': false },
        ],
      },
    );
    return res.modifiedCount === 1;
  }

  private async atomicIncrementDailyMenuBundleStock(
    storeId: string,
    dayOfWeek: number,
    bundleId: string,
    qty: number,
  ): Promise<void> {
    const dow = Math.min(6, Math.max(0, dayOfWeek));
    const bid = new Types.ObjectId(bundleId);
    await this._storeModel.updateOne(
      { _id: storeId },
      {
        $inc: {
          'dailyMenuByWeekday.$[slot].bundleItems.$[it].stockRemaining': qty,
        },
      },
      {
        arrayFilters: [
          { 'slot.dayOfWeek': dow },
          { 'it.bundleId': bid, 'it.stockUnlimited': false },
        ],
      },
    );
  }

  private async tryConsumeDailyMenuBundleStock(
    storeId: string,
    dayOfWeek: number,
    bundleId: string,
    qty: number,
  ): Promise<'skip' | 'ok' | 'fail'> {
    if (
      !(await this.dailyMenuBundleNeedsLimitedDecrement(
        storeId,
        dayOfWeek,
        bundleId,
      ))
    ) {
      return 'skip';
    }
    const ok = await this.doAtomicDecrementDailyMenuBundleStock(
      storeId,
      dayOfWeek,
      bundleId,
      qty,
    );
    return ok ? 'ok' : 'fail';
  }

  /**
   * Agrège les quantités de bundles achetés depuis le panier.
   * 1 groupe (`bundleGroupId`) = 1 unité de bundle (qty = max des lignes du groupe).
   */
  private aggregateBundleQtyFromCart(cart: {
    items: Array<{
      bundleId?: unknown;
      bundleGroupId?: string;
      quantity?: number;
      id?: unknown;
      _id?: unknown;
    }>;
  }): Map<string, number> {
    const groups = new Map<string, { bundleId: string; qty: number }>();
    let soloSeq = 0;
    for (const line of cart.items) {
      const bid = this.stringifyIdLike(line.bundleId);
      if (!bid) continue;
      const lineKey =
        this.stringifyIdLike(line.id ?? line._id) || `i${soloSeq++}`;
      const gid =
        String(line.bundleGroupId ?? '').trim() || `solo-${bid}-${lineKey}`;
      const q = Math.max(1, Math.floor(Number(line.quantity ?? 1)));
      const existing = groups.get(gid);
      if (!existing) {
        groups.set(gid, { bundleId: bid, qty: q });
      } else {
        existing.qty = Math.max(existing.qty, q);
      }
    }
    const bundleQty = new Map<string, number>();
    for (const g of groups.values()) {
      bundleQty.set(g.bundleId, (bundleQty.get(g.bundleId) ?? 0) + g.qty);
    }
    return bundleQty;
  }

  /** Menu du jour actif pour aujourd’hui (au moins un plat listé). */
  private todayDailyMenuSlot(
    rows: Array<{
      dayOfWeek: number;
      items: Array<{
        productId: string;
        stockUnlimited: boolean;
        stockRemaining: number;
        soldOut: boolean;
      }>;
    }>,
    dayOfWeek: number,
  ) {
    const dow = Math.min(6, Math.max(0, Math.floor(dayOfWeek)));
    const slot = rows.find((r) => r.dayOfWeek === dow);
    if (!slot?.items?.length) return null;
    return slot;
  }

  private async assertDailyMenuProductAddAllowed(
    store: StoreModel,
    user: UserModel,
    args: AddItemToCartDto,
  ): Promise<void> {
    // Lignes d’un combo : le menu du jour s’applique au bundle (checkout), pas item par item.
    if (String(args.bundleId ?? '').trim()) return;
    if (args.type !== CartItemTypeEnum.PRODUCT) return;
    const storeId = store.id?.toString?.() ?? String((store as { _id?: unknown })._id ?? '');
    const dailyMenuLimit =
      await this._subscriptionsService.resolveDailyMenuItemLimitForStore(
        storeId,
      );
    const rows = this.normalizeDailyMenuForApi(
      ((store as { dailyMenuByWeekday?: unknown }).dailyMenuByWeekday as
        | Record<string, unknown>[]
        | undefined) ?? [],
      dailyMenuLimit,
    );
    const tz = await this.resolveEffectiveTimezoneForStore(store);
    const slot = this.todayDailyMenuSlot(
      rows,
      jsDayOfWeekInTimezone(tz),
    );
    if (!slot) {
      return;
    }
    const itemId = this.stringifyIdLike(args.itemId);
    const entry = slot.items.find(
      (i) => this.stringifyIdLike(i.productId) === itemId,
    );
    if (!entry) {
      throw new BadRequestException('daily_menu_product_not_available');
    }
    if (!entry.stockUnlimited && entry.stockRemaining <= 0) {
      throw new BadRequestException('daily_menu_product_not_available');
    }
    if (entry.stockUnlimited) return;
    const inCart = await this._cartService.sumQuantityForProductInCart(
      storeId,
      user.id.toString(),
      args.itemId,
    );
    if (inCart + args.quantity > entry.stockRemaining) {
      throw new BadRequestException('daily_menu_insufficient_stock');
    }
  }

  private async assertDailyMenuStockForCart(
    store: StoreModel,
    cart: {
      items: Array<{
        type?: string;
        entityId?: string;
        quantity?: number;
        bundleId?: unknown;
        bundleGroupId?: string;
        id?: unknown;
        _id?: unknown;
      }>;
    },
  ): Promise<void> {
    const raw = (store as { dailyMenuByWeekday?: unknown }).dailyMenuByWeekday;
    const storeId = this.stringifyIdLike((store as { _id?: unknown })._id);
    const dailyMenuLimit = Types.ObjectId.isValid(storeId)
      ? await this._subscriptionsService.resolveDailyMenuItemLimitForStore(
          storeId,
        )
      : null;
    const rows = this.normalizeDailyMenuForApi(
      Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [],
      dailyMenuLimit,
    );
    const tz = await this.resolveEffectiveTimezoneForStore(store);
    const dow = jsDayOfWeekInTimezone(tz);
    const slot = this.todayDailyMenuSlot(rows, dow);
    if (slot) {
      for (const line of cart.items) {
        if (line.type !== CartItemTypeEnum.PRODUCT) continue;
        const pid = String(line.entityId ?? '');
        if (!pid) continue;
        const entry = slot.items.find((i) => i.productId === pid);
        if (!entry) {
          throw new BadRequestException('daily_menu_product_not_available');
        }
        if (!entry.stockUnlimited && entry.stockRemaining <= 0) {
          throw new BadRequestException('daily_menu_product_not_available');
        }
        if (entry.stockUnlimited) continue;
        const qty = Math.max(0, Number(line.quantity ?? 0));
        if (qty > entry.stockRemaining) {
          throw new BadRequestException('daily_menu_insufficient_stock');
        }
      }
    }

    const dayRow = rows.find((r) => r.dayOfWeek === dow);

    // Boissons : si des drinkItems sont configurés ce jour, n'autoriser que ceux-là.
    const dayDrinks = dayRow?.drinkItems ?? [];
    const drinkQtyForMenu = new Map<string, number>();
    for (const line of cart.items) {
      if (line.type !== CartItemTypeEnum.DRINK) continue;
      const did = String(line.entityId ?? '');
      if (!did) continue;
      const q = Math.max(0, Number(line.quantity ?? 0));
      if (q <= 0) continue;
      drinkQtyForMenu.set(did, (drinkQtyForMenu.get(did) ?? 0) + q);
    }
    if (dayDrinks.length > 0 && drinkQtyForMenu.size > 0) {
      for (const [did, qty] of drinkQtyForMenu) {
        const entry = dayDrinks.find((i) => i.drinkId === did);
        if (!entry) {
          throw new BadRequestException('daily_menu_drink_not_available');
        }
        if (!entry.stockUnlimited && entry.stockRemaining <= 0) {
          throw new BadRequestException('daily_menu_drink_not_available');
        }
        if (!entry.stockUnlimited && qty > entry.stockRemaining) {
          throw new BadRequestException('daily_menu_drink_insufficient_stock');
        }
      }
    }

    // Bundles : si des bundleItems sont configurés ce jour, n'autoriser que ceux-là.
    const dayBundles = dayRow?.bundleItems ?? [];
    const bundleQty = this.aggregateBundleQtyFromCart(cart);
    if (dayBundles.length > 0 && bundleQty.size > 0) {
      for (const [bid, qty] of bundleQty) {
        const entry = dayBundles.find((i) => i.bundleId === bid);
        if (!entry) {
          throw new BadRequestException('daily_menu_bundle_not_available');
        }
        if (!entry.stockUnlimited && entry.stockRemaining <= 0) {
          throw new BadRequestException('daily_menu_bundle_not_available');
        }
        if (!entry.stockUnlimited && qty > entry.stockRemaining) {
          throw new BadRequestException('daily_menu_bundle_insufficient_stock');
        }
      }
    }

    // Stock catalogue bundle (quantite) — comme les boissons.
    if (Types.ObjectId.isValid(storeId) && bundleQty.size > 0) {
      for (const [bid, qty] of bundleQty) {
        const stock = await this._productBundlesService.findStockInStore(
          storeId,
          bid,
        );
        const maxOrder = stock
          ? maxBundleOrderQuantity(stock.quantite)
          : 0;
        if (!stock || qty > maxOrder) {
          throw new BadRequestException('bundle_insufficient_stock');
        }
      }
    }
  }

  /** Messages système boutique (`vendor_messages`) — endpoint léger + push WS `inbox:feed:refresh`. */
  async findMyStoreMessages(
    user: UserModel,
    storeId?: string,
    limitRaw?: number,
  ) {
    const access = await this._storeAccess.resolveStoreAccess(user);
    const requested = storeId?.trim();
    let targetId = requested;
    if (!targetId) {
      const owned =
        access.find((a) => a.isOwner)?.storeId ?? access[0]?.storeId;
      targetId = owned;
    }
    if (!targetId) {
      return {
        storeId: null as null,
        messages: [] as Array<{
          message: string;
          from: string;
          createdAt: string;
        }>,
      };
    }
    const row = access.find((a) => a.storeId === targetId);
    if (!row) {
      throw new ForbiddenException('store_not_found');
    }

    const limit = Math.min(
      500,
      Math.max(1, Number.isFinite(limitRaw) ? Math.floor(limitRaw!) : 200),
    );

    const store = await this._storeModel
      .findById(targetId)
      .select('vendorMessages')
      .lean()
      .exec();
    if (!store) {
      return { storeId: targetId, messages: [] };
    }

    const raw =
      (
        store as {
          vendorMessages?: Array<{
            message?: string;
            from?: string;
            createdAt?: Date;
          }>;
        }
      ).vendorMessages ?? [];
    const messages = [...raw]
      .sort(
        (a, b) =>
          new Date(String(b.createdAt ?? 0)).getTime() -
          new Date(String(a.createdAt ?? 0)).getTime(),
      )
      .slice(0, limit)
      .map((m) => ({
        message: String(m.message ?? ''),
        from: String(m.from ?? 'SYSTEM'),
        createdAt:
          m.createdAt instanceof Date
            ? m.createdAt.toISOString()
            : String(m.createdAt ?? new Date().toISOString()),
      }));

    return { storeId: targetId, messages };
  }

  /**
   * Centre de notifications : `vendorMessages` des boutiques accessibles (propriétaire + équipe),
   * plus l’historique fidélité `rewardHistory` du document user.
   */
  async findMyNotificationFeed(user: UserModel) {
    const uid = user._id;
    const access = await this._storeAccess.resolveStoreAccess(user);
    const storeIds = [
      ...new Set(
        access
          .map((a) => a.storeId)
          .filter((id) => Types.ObjectId.isValid(id)),
      ),
    ].map((id) => new Types.ObjectId(id));
    const stores =
      storeIds.length > 0
        ? await this._storeModel
            .find({ _id: { $in: storeIds } })
            .select('name vendorMessages')
            .lean()
            .exec()
        : [];

    type FeedItem = {
      id: string;
      source: 'store' | 'user';
      message: string;
      from: string;
      createdAt: string;
      storeName?: string;
      storeId?: string;
    };

    const items: FeedItem[] = [];

    for (const st of stores) {
      const sid = String(st._id);
      const name = String(st.name ?? '');
      const raw =
        (
          st as {
            vendorMessages?: Array<{
              _id?: { toString(): string };
              message?: string;
              from?: string;
              createdAt?: Date;
            }>;
          }
        ).vendorMessages ?? [];
      for (const m of raw) {
        const mid =
          m._id != null
            ? m._id.toString()
            : `${sid}-${String(m.createdAt)}-${(m.message ?? '').slice(0, 12)}`;
        const created =
          m.createdAt instanceof Date
            ? m.createdAt.toISOString()
            : String(m.createdAt ?? new Date().toISOString());
        items.push({
          id: `store:${sid}:${mid}`,
          source: 'store',
          storeName: name,
          storeId: sid,
          message: String(m.message ?? ''),
          from: String(m.from ?? 'SYSTEM'),
          createdAt: created,
        });
      }
    }

    const udoc = await this._userModel
      .findById(uid)
      .select('rewardHistory')
      .lean()
      .exec();

    const rewards =
      (
        udoc as {
          rewardHistory?: Array<{
            points: number;
            reason: string;
            createdAt?: Date;
          }>;
        } | null
      )?.rewardHistory ?? [];

    for (const r of rewards) {
      const pts = Number(r.points ?? 0);
      const sign = pts > 0 ? '+' : '';
      const abs = Math.abs(pts);
      items.push({
        id: `user:reward:${String(r.createdAt ?? '')}:${String(
          r.reason ?? '',
        ).slice(0, 24)}`,
        source: 'user',
        message: `${sign}${pts} point${
          abs !== 1 ? 's' : ''
        } fidélité — ${String(r.reason ?? '')}`,
        from: 'FIDÉLITÉ',
        createdAt:
          r.createdAt instanceof Date
            ? r.createdAt.toISOString()
            : String(r.createdAt ?? new Date().toISOString()),
      });
    }

    items.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    return { items };
  }

  /** Fil notifications vendeur pour un userId (appels internes WS → push temps réel). */
  async findNotificationFeedByUserId(userId: string) {
    const uid = userId?.trim();
    if (!uid) return { items: [] };
    const user = await this._usersService.findById(uid);
    if (!user) return { items: [] };
    return this.findMyNotificationFeed(user);
  }

  /** Mise à jour fiche vendeur (PENDING, REVISION ou ACTIVE — propriétaire). */
  async updateVendorApplication(user: UserModel, args: CreateStoreDto) {
    await this._businessTypesService.assertActiveSlug(args.businessType);
    const fullUser = await this._usersService.findById(
      (user._id as { toString(): string }).toString(),
    );
    await this._supportedCountries.assertVendorApplicationCompatible(
      fullUser,
      args,
    );
    const storeRegion = this._resolveStoreRegion(args);
    const derivedCurrency = await this._resolveCurrencyForCountryCode(
      storeRegion,
    );
    this._assertVendorShopAddressForOnboarding(args.address);
    const store = await this._storeModel
      .findOne({ owner: user._id })
      .populate('address')
      .exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    if (
      ![
        StoreStatusEnum.PENDING,
        StoreStatusEnum.REVISION,
        StoreStatusEnum.ACTIVE,
      ].includes(store.status)
    ) {
      throw new ForbiddenException('store_not_editable');
    }
    const dup = await this._storeModel
      .findOne({ name: args.name, _id: { $ne: store._id } })
      .exec();
    if (dup) {
      throw new ConflictException('store_already_exists');
    }
    await this._upsertVendorStoreShopAddress(
      store._id,
      args.address,
      fullUser,
    );

    const wasRevision = store.status === StoreStatusEnum.REVISION;
    const shippingZones = args.supportsShipping
      ? args.shippingZones ?? store.shippingZones ?? []
      : [];

    const deliveryDriverSettings = await this._resolveVendorDeliveryDriverSettings(
      (store._id as { toString(): string }).toString(),
      undefined,
      args,
    );
    const wantsPreOrders = this._normalizeMealPreOrdersFlag(
      args.acceptsMealPreOrders,
    );
    await this._assertMealPreOrdersAllowedForStore(
      (store._id as { toString(): string }).toString(),
      wantsPreOrders,
    );
    const wantsPickupPayOnDelivery = this._normalizePickupPayOnDeliveryFlag(
      args.acceptsPickupPayOnDelivery,
    );
    await this._assertPickupPayOnDeliveryAllowedForStore(
      (store._id as { toString(): string }).toString(),
      wantsPickupPayOnDelivery,
    );
    const normalizedTimezone = normalizeStoreTimezone(args.timezone);
    const normalizedWorkingHours = normalizeStoreWorkingHours(args.workingHours);
    const setFields: Record<string, unknown> = {
      name: args.name,
      bio: args.bio,
      email: args.email,
      phoneNumber: args.phoneNumber,
      region: storeRegion,
      currency: derivedCurrency,
      supportsShipping: args.supportsShipping,
      shippingZones,
      acceptsMealPreOrders: wantsPreOrders,
      acceptsPickupPayOnDelivery: wantsPickupPayOnDelivery,
      defaultPickupPayOnPickup: this._normalizeDefaultPickupPayOnPickupFlag(
        args.defaultPickupPayOnPickup,
        wantsPickupPayOnDelivery,
      ),
      mealPreOrderCatalogScope: this._normalizeMealPreOrderCatalogScope(
        args.mealPreOrderCatalogScope,
      ),
      vendorManagesDeliveryDrivers:
        deliveryDriverSettings.vendorManagesDeliveryDrivers,
      deliveryAssignmentMode: deliveryDriverSettings.deliveryAssignmentMode,
      ...(wasRevision && { status: StoreStatusEnum.PENDING }),
    };
    if (normalizedTimezone !== undefined) {
      setFields.timezone = normalizedTimezone;
    }
    if (normalizedWorkingHours !== undefined) {
      setFields.workingHours = normalizedWorkingHours;
    }
    const updateDoc: Record<string, unknown> = { $set: setFields };
    if (args.businessType) {
      setFields.businessType = args.businessType;
    } else {
      updateDoc.$unset = { businessType: 1 };
    }

    await this._storeModel.updateOne({ _id: store._id }, updateDoc);

    await this._storeModel.updateOne(
      { _id: store._id },
      {
        $push: {
          vendorMessages: {
            message: wasRevision
              ? 'Fiche corrigée. Votre dossier est à nouveau en examen.'
              : 'Informations établissement mises à jour.',
            from: 'SYSTEM',
            createdAt: new Date(),
          },
        },
      },
    );

    this._wsInboxNotify.notifyUserInboxRefresh(
      (user._id as { toString(): string }).toString(),
    );

    await this._invalidatePublicCatalogCachesForStore(
      (store._id as { toString(): string }).toString(),
    );

    return this.findMyStoreSummary(user);
  }

  /**
   * Enregistre `supportsShipping` et `shippingZones` sans repasser par la fiche complète
   * (raccourci pour les zones ; la fiche complète reste via `updateVendorApplication`).
   */
  async updateVendorShippingZones(
    user: UserModel,
    args: PatchVendorShippingZonesDto,
    storeId?: string,
  ) {
    const access = await this._storeAccess.resolveStoreAccess(user);
    const requested = storeId?.trim();
    let targetId = requested;
    if (!targetId) {
      const owned =
        access.find((a) => a.isOwner)?.storeId ?? access[0]?.storeId;
      targetId = owned;
    }
    if (!targetId) {
      throw new NotFoundException('store_not_found');
    }
    const row = access.find((a) => a.storeId === targetId);
    if (!row) {
      throw new ForbiddenException('store_not_found');
    }

    const store = await this._storeModel.findById(targetId).exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    if (store.status === StoreStatusEnum.INACTIVE) {
      throw new ForbiddenException('store_not_editable');
    }
    const shippingZones = args.supportsShipping ? args.shippingZones ?? [] : [];
    if (args.supportsShipping && shippingZones.length > 0) {
      for (const z of shippingZones) {
        if (z.minDistance > z.maxDistance) {
          throw new BadRequestException('invalid_shipping_zone_distances');
        }
      }
    }
    const deliveryDriverSettings = await this._resolveVendorDeliveryDriverSettings(
      (store._id as { toString(): string }).toString(),
      undefined,
      args,
    );
    const wantsPreOrders =
      args.acceptsMealPreOrders !== undefined
        ? this._normalizeMealPreOrdersFlag(args.acceptsMealPreOrders)
        : undefined;
    if (wantsPreOrders === true) {
      await this._assertMealPreOrdersAllowedForStore(targetId, true);
    }
    const wantsPickupPayOnDelivery =
      args.acceptsPickupPayOnDelivery !== undefined
        ? this._normalizePickupPayOnDeliveryFlag(args.acceptsPickupPayOnDelivery)
        : undefined;
    if (wantsPickupPayOnDelivery === true) {
      await this._assertPickupPayOnDeliveryAllowedForStore(targetId, true);
    }
    const updateFields: Record<string, unknown> = {
      supportsShipping: args.supportsShipping,
      shippingZones,
      vendorManagesDeliveryDrivers:
        deliveryDriverSettings.vendorManagesDeliveryDrivers,
      deliveryAssignmentMode: deliveryDriverSettings.deliveryAssignmentMode,
    };
    if (wantsPreOrders !== undefined) {
      updateFields.acceptsMealPreOrders = wantsPreOrders;
    }
    if (wantsPickupPayOnDelivery !== undefined) {
      updateFields.acceptsPickupPayOnDelivery = wantsPickupPayOnDelivery;
    }
    if (args.defaultPickupPayOnPickup !== undefined) {
      const acceptsPickup =
        wantsPickupPayOnDelivery ??
        this._docAcceptsPickupPayOnDelivery(
          store.toObject() as Record<string, unknown>,
        );
      updateFields.defaultPickupPayOnPickup =
        this._normalizeDefaultPickupPayOnPickupFlag(
          args.defaultPickupPayOnPickup,
          acceptsPickup,
        );
    }
    if (args.mealPreOrderCatalogScope !== undefined) {
      updateFields.mealPreOrderCatalogScope =
        this._normalizeMealPreOrderCatalogScope(args.mealPreOrderCatalogScope);
    }
    await this._storeModel.updateOne(
      { _id: store._id },
      { $set: updateFields },
    );
    await this._storeModel.updateOne(
      { _id: store._id },
      {
        $push: {
          vendorMessages: {
            message:
              wantsPreOrders !== undefined ||
              wantsPickupPayOnDelivery !== undefined
                ? 'Préférences commandes et livraison enregistrées.'
                : 'Préférence de livraison enregistrée.',
            from: 'SYSTEM',
            createdAt: new Date(),
          },
        },
      },
    );
    this._wsInboxNotify.notifyUserInboxRefresh(
      (user._id as { toString(): string }).toString(),
    );
    await this._invalidatePublicCatalogCachesForStore(targetId);
    if (this._graphSyncQueue) {
      const region = String((store as { region?: string }).region ?? '')
        .trim()
        .toUpperCase();
      void this._graphSyncQueue
        .enqueueStoreZones({
          storeId: String(store._id),
          ...(region ? { region } : {}),
          zones: (shippingZones as Array<{
            minDistance?: number;
            maxDistance?: number;
          }>).map((z) => ({
            minDistance: Number(z.minDistance) || 0,
            maxDistance: Number(z.maxDistance) || 0,
          })),
        })
        .catch(() => undefined);
    }

    return this.findMyStoreSummary(user, targetId);
  }

  /** Horaires d’ouverture et fuseau horaire (boutique ACTIVE ou dossier en cours). */
  async updateVendorWorkingHours(
    user: UserModel,
    args: PatchVendorWorkingHoursDto,
    storeId?: string,
  ) {
    const access = await this._storeAccess.resolveStoreAccess(user);
    const requested = storeId?.trim();
    let targetId = requested;
    if (!targetId) {
      const owned =
        access.find((a) => a.isOwner)?.storeId ?? access[0]?.storeId;
      targetId = owned;
    }
    if (!targetId) {
      throw new NotFoundException('store_not_found');
    }
    const row = access.find((a) => a.storeId === targetId);
    if (!row) {
      throw new ForbiddenException('store_not_found');
    }

    const store = await this._storeModel.findById(targetId).exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    if (store.status === StoreStatusEnum.INACTIVE) {
      throw new ForbiddenException('store_not_editable');
    }

    const normalizedWorkingHours = normalizeStoreWorkingHours(args.workingHours);
    const updateDoc: Record<string, unknown> = {
      $set: { workingHours: normalizedWorkingHours },
    };
    // Horaires vidés → mode manuel : l’override actuel persiste (sans date de fin).
    if (!storeHasFixedWorkingHours(normalizedWorkingHours)) {
      updateDoc.$unset = { tradingOverrideUntil: 1 };
    }
    if (args.timezone !== undefined) {
      const normalizedTimezone = normalizeStoreTimezone(args.timezone);
      if (normalizedTimezone !== undefined) {
        (updateDoc.$set as Record<string, unknown>).timezone =
          normalizedTimezone;
      } else {
        const unset = (updateDoc.$unset as Record<string, 1> | undefined) ?? {};
        unset.timezone = 1;
        updateDoc.$unset = unset;
      }
    }

    await this._storeModel.updateOne({ _id: store._id }, updateDoc);
    await this._storeModel.updateOne(
      { _id: store._id },
      {
        $push: {
          vendorMessages: {
            message: 'Horaires d’ouverture enregistrés.',
            from: 'SYSTEM',
            createdAt: new Date(),
          },
        },
      },
    );
    this._wsInboxNotify.notifyUserInboxRefresh(
      (user._id as { toString(): string }).toString(),
    );
    await this._invalidatePublicCatalogCachesForStore(targetId);
    return this.findMyStoreSummary(user, targetId);
  }

  /** Jours de la semaine acceptant les précommandes (boutique ACTIVE ou dossier en cours). */
  async updateVendorMealPreOrderWeekdayAvailability(
    user: UserModel,
    args: PatchVendorMealPreOrderWeekdayAvailabilityDto,
    storeId?: string,
  ) {
    const access = await this._storeAccess.resolveStoreAccess(user);
    const requested = storeId?.trim();
    let targetId = requested;
    if (!targetId) {
      const owned =
        access.find((a) => a.isOwner)?.storeId ?? access[0]?.storeId;
      targetId = owned;
    }
    if (!targetId) {
      throw new NotFoundException('store_not_found');
    }
    const row = access.find((a) => a.storeId === targetId);
    if (!row) {
      throw new ForbiddenException('store_not_found');
    }

    const store = await this._storeModel.findById(targetId).exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    if (store.status === StoreStatusEnum.INACTIVE) {
      throw new ForbiddenException('store_not_editable');
    }

    // Normalise 7 jours ; enabled false = pas de restriction côté clients.
    const normalized = normalizeMealPreOrderWeekdayAvailability(
      args.mealPreOrderWeekdayAvailability,
    );
    await this._storeModel.updateOne(
      { _id: store._id },
      { $set: { mealPreOrderWeekdayAvailability: normalized } },
    );
    await this._storeModel.updateOne(
      { _id: store._id },
      {
        $push: {
          vendorMessages: {
            message: 'Calendrier de précommandes enregistré.',
            from: 'SYSTEM',
            createdAt: new Date(),
          },
        },
      },
    );
    this._wsInboxNotify.notifyUserInboxRefresh(
      (user._id as { toString(): string }).toString(),
    );
    await this._invalidatePublicCatalogCachesForStore(targetId);
    return this.findMyStoreSummary(user, targetId);
  }

  /**
   * Switch vendeur : horaires → exception jusqu’à minuit local ;
   * sans horaires → état persistant. Ne touche pas le verrou `acceptsOrders`.
   */
  async updateVendorTradingOverride(
    user: UserModel,
    args: PatchVendorTradingOverrideDto,
    storeId?: string,
  ) {
    const { targetId, store } = await this._resolveVendorStoreTarget(
      user,
      storeId,
    );
    const override = normalizeTradingOverride(args.tradingOverride);
    // Reset : plus d’exception. Horaires reprennent, ou ouvert par défaut sans planning.
    if (args.reset === true) {
      await this._storeModel.updateOne(
        { _id: store._id },
        { $unset: { tradingOverride: 1, tradingOverrideUntil: 1 } },
      );
      await this._storeModel.updateOne(
        { _id: store._id },
        {
          $push: {
            vendorMessages: {
              message:
                'Ouverture réinitialisée (horaires ou défaut, sans exception).',
              from: 'SYSTEM',
              createdAt: new Date(),
            },
          },
        },
      );
      this._wsInboxNotify.notifyUserInboxRefresh(
        (user._id as { toString(): string }).toString(),
      );
      await this._invalidatePublicCatalogCachesForStore(targetId);
      return this.findMyStoreSummary(user, targetId);
    }
    if (!override) {
      throw new BadRequestException('invalid_trading_override');
    }
    // Ouvrir uniquement une boutique ACTIVE (pas PENDING / INACTIVE).
    if (
      override === 'open' &&
      store.status !== StoreStatusEnum.ACTIVE
    ) {
      throw new ForbiddenException('store_not_active');
    }
    if (store.status === StoreStatusEnum.INACTIVE) {
      throw new ForbiddenException('store_not_editable');
    }

    const hours = serializeStoreWorkingHoursForApi(
      store.workingHours as unknown as Record<string, unknown> | undefined,
    );
    const hasFixedHours = storeHasFixedWorkingHours(hours);
    const setFields: Record<string, unknown> = { tradingOverride: override };
    const unsetFields: Record<string, 1> = {};
    if (hasFixedHours) {
      setFields.tradingOverrideUntil = endOfStoreLocalDayUtc(
        new Date(),
        store.timezone,
      );
    } else {
      unsetFields.tradingOverrideUntil = 1;
    }
    const updateDoc: Record<string, unknown> = { $set: setFields };
    if (Object.keys(unsetFields).length) updateDoc.$unset = unsetFields;
    await this._storeModel.updateOne({ _id: store._id }, updateDoc);
    await this._storeModel.updateOne(
      { _id: store._id },
      {
        $push: {
          vendorMessages: {
            message: hasFixedHours
              ? override === 'open'
                ? 'Restaurant ouvert pour aujourd’hui (exception horaires).'
                : 'Restaurant fermé pour aujourd’hui (exception horaires).'
              : override === 'open'
                ? 'Restaurant ouvert (jusqu’à changement manuel).'
                : 'Restaurant fermé (jusqu’à changement manuel).',
            from: 'SYSTEM',
            createdAt: new Date(),
          },
        },
      },
    );
    this._wsInboxNotify.notifyUserInboxRefresh(
      (user._id as { toString(): string }).toString(),
    );
    await this._invalidatePublicCatalogCachesForStore(targetId);
    return this.findMyStoreSummary(user, targetId);
  }

  private async _resolveVendorStoreTarget(
    user: UserModel,
    storeId?: string,
  ): Promise<{ targetId: string; store: StoreModel }> {
    const access = await this._storeAccess.resolveStoreAccess(user);
    const requested = storeId?.trim();
    let targetId = requested;
    if (!targetId) {
      const owned =
        access.find((a) => a.isOwner)?.storeId ?? access[0]?.storeId;
      targetId = owned;
    }
    if (!targetId) {
      throw new NotFoundException('store_not_found');
    }
    const row = access.find((a) => a.storeId === targetId);
    if (!row) {
      throw new ForbiddenException('store_not_found');
    }
    const store = await this._storeModel.findById(targetId).exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    if (store.status === StoreStatusEnum.INACTIVE) {
      throw new ForbiddenException('store_not_editable');
    }
    return { targetId, store };
  }

  async getVendorCommissionStrategy(user: UserModel, storeId?: string) {
    const { targetId, store } = await this._resolveVendorStoreTarget(
      user,
      storeId,
    );
    const strategy = normalizeCommissionRetrieveStrategy(
      store.commissionRetrieveStrategy,
    );
    const preview = await this._planOrderCommission.previewUnitCommissionForStore(
      targetId,
      100,
    );
    const alertKey =
      strategy === 'add_to_price'
        ? 'commission_strategy_add_to_price'
        : 'commission_strategy_on_payout';
    return {
      storeId: targetId,
      strategy,
      currency: preview.currency,
      commissionSource: preview.source,
      samplePreview: preview,
      alertKey,
      alerts: {
        on_payout:
          'La commission plateforme (barème de votre formule) est retenue lors du versement Connect. Le prix saisi est celui payé par le client.',
        add_to_price:
          'La commission plateforme est ajoutée au prix saisi. Le client paie un montant plus élevé ; vous conservez le prix net saisi.',
      },
    };
  }

  async updateVendorCommissionStrategy(
    user: UserModel,
    args: PatchVendorCommissionStrategyDto,
    storeId?: string,
  ) {
    const { targetId, store } = await this._resolveVendorStoreTarget(
      user,
      storeId,
    );
    const previous = normalizeCommissionRetrieveStrategy(
      store.commissionRetrieveStrategy,
    );
    const next = normalizeCommissionRetrieveStrategy(args.strategy);
    const priceAction = args.priceAction === 'reset' ? 'reset' : 'keep';

    let productsUpdated = 0;
    let drinksUpdated = 0;

    if (previous !== next && priceAction === 'reset') {
      const settings =
        await this._planOrderCommission.resolveOrderCommissionForStore(
          targetId,
        );
      const currency = settings.currency;
      const config = settings.config;

      // Uniquement les articles qui héritent de la boutique (pas de stratégie item).
      const products = await this._productModel
        .find({
          store: store._id,
          $or: [
            { commissionRetrieveStrategy: null },
            { commissionRetrieveStrategy: { $exists: false } },
          ],
        })
        .select(
          'price discountPrice listPrice listDiscountPrice variants complements supplements',
        )
        .exec();
      for (const product of products) {
        const price = Number(product.price ?? 0);
        const discount = Number(product.discountPrice ?? 0);
        let nextPrice = price;
        let nextDiscount = discount;
        const componentMode =
          previous === 'on_payout' && next === 'add_to_price'
            ? ('to_vendor_net' as const)
            : ('to_customer' as const);
        if (previous === 'on_payout' && next === 'add_to_price') {
          nextPrice = reverseCommissionMarkup(price, config, currency);
          nextDiscount =
            discount > 0
              ? reverseCommissionMarkup(discount, config, currency)
              : 0;
        } else if (previous === 'add_to_price' && next === 'on_payout') {
          nextPrice = applyCommissionMarkup(
            price,
            config,
            currency,
            'add_to_price',
          );
          nextDiscount =
            discount > 0
              ? applyCommissionMarkup(discount, config, currency, 'add_to_price')
              : 0;
        }
        const $set: Record<string, unknown> = {
          price: nextPrice,
          discountPrice: nextDiscount,
        };
        if (product.listPrice != null) {
          const listPrice = Number(product.listPrice);
          $set.listPrice =
            previous === 'on_payout' && next === 'add_to_price'
              ? reverseCommissionMarkup(listPrice, config, currency)
              : applyCommissionMarkup(
                  listPrice,
                  config,
                  currency,
                  'add_to_price',
                );
        }
        if (product.listDiscountPrice != null && Number(product.listDiscountPrice) > 0) {
          const listDiscount = Number(product.listDiscountPrice);
          $set.listDiscountPrice =
            previous === 'on_payout' && next === 'add_to_price'
              ? reverseCommissionMarkup(listDiscount, config, currency)
              : applyCommissionMarkup(
                  listDiscount,
                  config,
                  currency,
                  'add_to_price',
                );
        }
        const components = adjustStoredCatalogComponentPrices({
          variants: Array.isArray(product.variants)
            ? (product.variants as unknown as Array<Record<string, unknown>>)
            : null,
          complements: Array.isArray(product.complements)
            ? (product.complements as unknown as Array<Record<string, unknown>>)
            : null,
          supplements: Array.isArray(product.supplements)
            ? (product.supplements as unknown as Array<Record<string, unknown>>)
            : null,
          config,
          currency,
          mode: componentMode,
        });
        if (components.variants) $set.variants = components.variants;
        if (components.complements) $set.complements = components.complements;
        if (components.supplements) $set.supplements = components.supplements;
        await this._productModel.updateOne({ _id: product._id }, { $set });
        productsUpdated += 1;
      }

      const drinks = await this._drinkModel
        .find({
          store: store._id,
          $or: [
            { commissionRetrieveStrategy: null },
            { commissionRetrieveStrategy: { $exists: false } },
          ],
        })
        .select('priceCad')
        .exec();
      for (const drink of drinks) {
        const priceCad = Number(drink.priceCad ?? 0);
        const nextCad =
          previous === 'on_payout' && next === 'add_to_price'
            ? reverseCommissionMarkup(priceCad, config, currency)
            : applyCommissionMarkup(priceCad, config, currency, 'add_to_price');
        await this._drinkModel.updateOne(
          { _id: drink._id },
          { $set: { priceCad: nextCad } },
        );
        drinksUpdated += 1;
      }
    }

    await this._storeModel.updateOne(
      { _id: store._id },
      { $set: { commissionRetrieveStrategy: next } },
    );
    await this._storeModel.updateOne(
      { _id: store._id },
      {
        $push: {
          vendorMessages: {
            message:
              next === 'add_to_price'
                ? 'Stratégie commission : ajoutée au prix produit.'
                : 'Stratégie commission : retenue à la redistribution.',
            from: 'SYSTEM',
            createdAt: new Date(),
          },
        },
      },
    );
    this._wsInboxNotify.notifyUserInboxRefresh(
      (user._id as { toString(): string }).toString(),
    );
    await this._invalidatePublicCatalogCachesForStore(targetId);
    return {
      ...(await this.getVendorCommissionStrategy(user, targetId)),
      previousStrategy: previous,
      priceAction,
      productsUpdated,
      drinksUpdated,
    };
  }

  /**
   * Ajuste les prix saisis du catalogue pour la stratégie `add_to_price`
   * sans changer la stratégie boutique (ex. prix saisis comme prix client).
   */
  async adjustVendorCommissionCatalogPrices(
    user: UserModel,
    args: AdjustVendorCommissionCatalogPricesDto,
    storeId?: string,
  ) {
    const { targetId, store } = await this._resolveVendorStoreTarget(
      user,
      storeId,
    );
    const storeStrategy = normalizeCommissionRetrieveStrategy(
      store.commissionRetrieveStrategy,
    );
    const mode =
      args.mode === 'assume_vendor_net'
        ? ('assume_vendor_net' as const)
        : ('assume_customer_prices' as const);
    const includeItemOverrides = args.includeItemOverrides !== false;

    const settings =
      await this._planOrderCommission.resolveOrderCommissionForStore(targetId);
    const currency = settings.currency;
    const config = settings.config;

    const productFilter: Record<string, unknown> = { store: store._id };
    if (includeItemOverrides) {
      productFilter.$or = [
        { commissionRetrieveStrategy: null },
        { commissionRetrieveStrategy: { $exists: false } },
        { commissionRetrieveStrategy: 'add_to_price' },
      ];
    } else {
      productFilter.$or = [
        { commissionRetrieveStrategy: null },
        { commissionRetrieveStrategy: { $exists: false } },
      ];
    }

    // Ne toucher que les articles effectivement en add_to_price
    // (héritage boutique ou override article).
    const products = await this._productModel
      .find(productFilter)
      .select(
        'price discountPrice listPrice listDiscountPrice commissionRetrieveStrategy variants complements supplements',
      )
      .exec();

    let productsUpdated = 0;
    for (const product of products) {
      const itemRaw = product.commissionRetrieveStrategy;
      const itemStrategy =
        itemRaw === 'add_to_price' || itemRaw === 'on_payout' ? itemRaw : null;
      const effective =
        itemStrategy ??
        (storeStrategy === 'add_to_price' ? 'add_to_price' : 'on_payout');
      if (effective !== 'add_to_price') continue;

      const adjusted = adjustStoredCatalogUnitPrices({
        vendorPrice: Number(product.price ?? 0),
        vendorDiscountPrice: Number(product.discountPrice ?? 0),
        config,
        currency,
        mode,
      });
      const $set: Record<string, unknown> = {
        price: adjusted.price,
        discountPrice: adjusted.discountPrice,
      };
      if (product.listPrice != null) {
        $set.listPrice = adjustStoredCatalogUnitPrices({
          vendorPrice: Number(product.listPrice),
          config,
          currency,
          mode,
        }).price;
      }
      if (
        product.listDiscountPrice != null &&
        Number(product.listDiscountPrice) > 0
      ) {
        $set.listDiscountPrice = adjustStoredCatalogUnitPrices({
          vendorPrice: Number(product.listDiscountPrice),
          config,
          currency,
          mode,
        }).price;
      }
      const components = adjustStoredCatalogComponentPrices({
        variants: Array.isArray(product.variants)
          ? (product.variants as unknown as Array<Record<string, unknown>>)
          : null,
        complements: Array.isArray(product.complements)
          ? (product.complements as unknown as Array<Record<string, unknown>>)
          : null,
        supplements: Array.isArray(product.supplements)
          ? (product.supplements as unknown as Array<Record<string, unknown>>)
          : null,
        config,
        currency,
        mode,
      });
      if (components.variants) $set.variants = components.variants;
      if (components.complements) $set.complements = components.complements;
      if (components.supplements) $set.supplements = components.supplements;
      await this._productModel.updateOne({ _id: product._id }, { $set });
      productsUpdated += 1;
    }

    const drinkFilter: Record<string, unknown> = { store: store._id };
    if (includeItemOverrides) {
      drinkFilter.$or = [
        { commissionRetrieveStrategy: null },
        { commissionRetrieveStrategy: { $exists: false } },
        { commissionRetrieveStrategy: 'add_to_price' },
      ];
    } else {
      drinkFilter.$or = [
        { commissionRetrieveStrategy: null },
        { commissionRetrieveStrategy: { $exists: false } },
      ];
    }
    const drinks = await this._drinkModel
      .find(drinkFilter)
      .select('priceCad commissionRetrieveStrategy')
      .exec();
    let drinksUpdated = 0;
    for (const drink of drinks) {
      const itemRaw = drink.commissionRetrieveStrategy;
      const itemStrategy =
        itemRaw === 'add_to_price' || itemRaw === 'on_payout' ? itemRaw : null;
      const effective =
        itemStrategy ??
        (storeStrategy === 'add_to_price' ? 'add_to_price' : 'on_payout');
      if (effective !== 'add_to_price') continue;
      const nextCad = adjustStoredCatalogUnitPrices({
        vendorPrice: Number(drink.priceCad ?? 0),
        config,
        currency,
        mode,
      }).price;
      await this._drinkModel.updateOne(
        { _id: drink._id },
        { $set: { priceCad: nextCad } },
      );
      drinksUpdated += 1;
    }

    await this._invalidatePublicCatalogCachesForStore(targetId);
    return {
      storeId: targetId,
      mode,
      storeStrategy,
      productsUpdated,
      drinksUpdated,
      currency,
    };
  }

  async previewVendorCommissionUnit(
    user: UserModel,
    unitPrice: number,
    storeId?: string,
    itemStrategy?: 'on_payout' | 'add_to_price' | null,
  ) {
    const { targetId } = await this._resolveVendorStoreTarget(user, storeId);
    return this._planOrderCommission.previewUnitCommissionForStore(
      targetId,
      unitPrice,
      itemStrategy,
    );
  }

  async updateProfileImage(
    id: string,
    file: Express.Multer.File,
    user: UserModel,
  ) {
    let url: string | undefined;
    try {
      await this._storeAccess.assertStoreAccess(user, id, 'settings.edit');

      const store = await this._storeModel.findById(id).exec();
      if (!store) {
        throw new BadRequestException('store_not_found');
      }

      url = await this._mediasService.upload(
        file,
        user,
        `stores/${id}/profile`,
      );
      if (!url) {
        throw new BadRequestException('image_upload_failed');
      }

      if (store.profileImage) {
        await this._mediasService.delete(store.profileImage);
      }

      await this._storeModel
        .updateOne({ _id: id }, { profileImage: url })
        .exec();
      return { url };
    } catch (e) {
      if (url) {
        await this._mediasService.delete(url);
      }
      throw e;
    }
  }

  async listStoreProducts(storeId: string, user: UserModel) {
    await this.assertVendorCatalogStoreAccess(storeId, user);
    const rows = await this._productsService.findByStoreId(storeId);
    const allowed = await this.accessibleProductIdsForStore(storeId);
    if (allowed == null) return rows;
    return rows.filter((p) =>
      allowed.has(String((p as { id?: unknown }).id ?? '')),
    );
  }

  private async assertVendorCatalogStoreAccess(
    storeId: string,
    user: UserModel,
  ) {
    await this._storeAccess.assertStoreAccess(user, storeId, 'catalog.view');
  }

  private async accessibleProductIdsForStore(
    storeId: string,
  ): Promise<Set<string> | null> {
    const resolved =
      await this._subscriptionsService.resolveAccessibleCatalogIdsForStore(
        storeId,
      );
    return resolved.limit == null ? null : resolved.productIds;
  }

  /** Plats catalogue vendeur (food ou menu du jour du jour courant). */
  async listVendorCatalogProducts(
    storeId: string,
    user: UserModel,
    args: {
      page: number;
      take: number;
      q?: string;
      tab: 'food' | 'daily_menu';
    },
  ) {
    await this.assertVendorCatalogStoreAccess(storeId, user);
    let productIds: string[] | undefined;
    const dailyMenuByProductId = new Map<
      string,
      {
        stockUnlimited: boolean;
        stockRemaining: number;
        soldOut: boolean;
      }
    >();
    if (args.tab === 'daily_menu') {
      const doc = await this._storeModel
        .findById(storeId)
        .select('dailyMenuByWeekday region timezone')
        .lean()
        .exec();
      const dailyMenuLimit =
        await this._subscriptionsService.resolveDailyMenuItemLimitForStore(
          storeId,
        );
      const rows = this.normalizeDailyMenuForApi(
        (doc?.dailyMenuByWeekday as Record<string, unknown>[]) ?? [],
        dailyMenuLimit,
      );
      const tz = await this.resolveEffectiveTimezoneForStore(doc ?? {});
      const dayOfWeek = jsDayOfWeekInTimezone(tz);
      const slot = rows.find((r) => r.dayOfWeek === dayOfWeek);
      for (const it of slot?.items ?? []) {
        dailyMenuByProductId.set(it.productId, {
          stockUnlimited: it.stockUnlimited,
          stockRemaining: it.stockRemaining,
          soldOut: it.soldOut,
        });
      }
      productIds = [...dailyMenuByProductId.keys()];
    }
    const allowed = await this.accessibleProductIdsForStore(storeId);
    const scopedProductIds =
      productIds != null
        ? allowed == null
          ? productIds
          : productIds.filter((pid) => allowed.has(pid))
        : allowed == null
        ? undefined
        : [...allowed];
    const page = await this._productsService.findByStoreIdPaginated(storeId, {
      page: args.page,
      take: args.take,
      q: args.q,
      productIds: scopedProductIds,
    });
    if (args.tab !== 'daily_menu' || !dailyMenuByProductId.size) {
      return page;
    }
    return {
      ...page,
      items: page.items.map((p) => {
        const dm = dailyMenuByProductId.get(p.id);
        return dm
          ? {
              ...p,
              dailyMenu: {
                stockUnlimited: dm.stockUnlimited,
                stockRemaining: dm.stockRemaining,
                soldOut: dm.soldOut,
              },
            }
          : p;
      }),
    };
  }

  async getStoreProductForOwner(
    storeId: string,
    productId: string,
    user: UserModel,
  ) {
    await this.assertVendorCatalogStoreAccess(storeId, user);
    const isAllowed =
      await this._subscriptionsService.isCatalogItemAccessibleForStore(
        storeId,
        productId,
        'product',
      );
    if (!isAllowed) {
      throw new ForbiddenException('catalog_item_locked_by_plan_limit');
    }
    return this._productsService.findOneForStoreOwner(storeId, productId);
  }

  async updateStoreProduct(
    storeId: string,
    productId: string,
    args: PatchProductDto,
    user: UserModel,
    image?: Express.Multer.File,
    gallery?: Express.Multer.File[],
  ) {
    await this._storeAccess.assertStoreAccess(user, storeId, 'catalog.edit');
    const isAllowed =
      await this._subscriptionsService.isCatalogItemAccessibleForStore(
        storeId,
        productId,
        'product',
      );
    if (!isAllowed) {
      throw new ForbiddenException('catalog_item_locked_by_plan_limit');
    }
    const store = await this._storeModel.findById(storeId).exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    if (!store.canCreateProducts) {
      throw new ForbiddenException('can_not_create_products');
    }
    return this._productsService.updateForVendor(
      productId,
      storeId,
      args,
      user,
      store,
      image,
      gallery,
    );
  }

  async deleteStoreProduct(
    storeId: string,
    productId: string,
    user: UserModel,
  ) {
    await this._storeAccess.assertStoreAccess(user, storeId, 'catalog.edit');
    const isAllowed =
      await this._subscriptionsService.isCatalogItemAccessibleForStore(
        storeId,
        productId,
        'product',
      );
    if (!isAllowed) {
      throw new ForbiddenException('catalog_item_locked_by_plan_limit');
    }
    const store = await this._storeModel.findById(storeId).exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    if (!store.canCreateProducts) {
      throw new ForbiddenException('can_not_create_products');
    }
    await this._productsService.deleteForVendor(productId, storeId);
  }

  async createProduct(
    id: string,
    args: CreateProductDto,
    user: UserModel,
    image?: Express.Multer.File,
    gallery?: Express.Multer.File[],
  ) {
    await this._storeAccess.assertStoreAccess(user, id, 'catalog.edit');
    const store = await this._storeModel
      .findById(id)
      .populate('address')
      .exec();

    if (!store) {
      throw new NotFoundException('store_not_found');
    }

    if (!store.canCreateProducts) {
      throw new ForbiddenException('can_not_create_products');
    }

    const catalogLimit =
      await this._subscriptionsService.resolveCatalogItemLimitForStore(id);
    if (catalogLimit != null) {
      const [foods, drinks] = await Promise.all([
        this._productModel.countDocuments({ store: id }).exec(),
        this._drinksService.countByStoreId(id),
      ]);
      if (foods + drinks >= catalogLimit) {
        throw new ForbiddenException('catalog_limit_reached_for_plan');
      }
    }

    const exists = await this._productsService.existsInStore(
      args.title,
      store._id.toString(),
    );

    if (exists) {
      throw new ConflictException('product_already_exists');
    }

    const product = await this._productsService.create(
      args,
      user,
      store,
      image,
      gallery,
    );
    return this._productsService.findOneById(product._id.toString());
  }

  async createProducExtra(
    productId: string,
    storeId: string,
    args: CreateProductExtraDto,
    user: UserModel,
  ) {
    await this._storeAccess.assertStoreAccess(user, storeId, 'catalog.edit');
    const isAllowed =
      await this._subscriptionsService.isCatalogItemAccessibleForStore(
        storeId,
        productId,
        'product',
      );
    if (!isAllowed) {
      throw new ForbiddenException('catalog_item_locked_by_plan_limit');
    }
    const store = await this._storeModel.findById(storeId).exec();

    if (!store) {
      throw new NotFoundException('store_not_found');
    }

    if (!store.canCreateProducts) {
      throw new ForbiddenException('can_not_create_products');
    }

    const product = await this._productsService.findOneById(productId);

    if (!product) {
      throw new NotFoundException('product_not_found');
    }

    let url;

    try {
      if (args.image) {
        url = await this._mediasService.upload(
          args.image,
          user,
          `stores/${storeId}/extras/${productId}`,
        );
        if (!url) {
          throw new BadRequestException('image_upload_failed');
        }
        args.profileImage = url;
      }
      const extra = await this._productsService.createExtra(
        args,
        product,
        store,
        user,
      );

      return this._productsService.findOneById(productId);
    } catch (e) {
      if (url) {
        await this._mediasService.delete(url);
      }
      throw e;
    }
  }

  async deleteProductExtra(
    storeId: string,
    productId: string,
    extraId: string,
    user: UserModel,
  ) {
    await this._storeAccess.assertStoreAccess(user, storeId, 'catalog.edit');
    const isAllowed =
      await this._subscriptionsService.isCatalogItemAccessibleForStore(
        storeId,
        productId,
        'product',
      );
    if (!isAllowed) {
      throw new ForbiddenException('catalog_item_locked_by_plan_limit');
    }
    const product = await this._productsService.findOneById(productId);
    if (!product) {
      throw new NotFoundException('product_not_found');
    }

    if (product.store.id !== storeId) {
      throw new ForbiddenException('unauthorized_action');
    }

    const isValidExtra = product.extras.find(
      (extra) => extra._id.toString() === extraId,
    );
    // console.log('🚀 ~ StoreService ~ isValidExtra:', isValidExtra);
    // console.log('🚀 ~ StoreService ~ product.extras:', product.extras);

    if (!isValidExtra) {
      throw new NotFoundException('extra_not_found');
    }

    const isExtraUsedInOffer =
      await this._offersService.isProductExtraUsedInOffer(
        productId,
        extraId,
        user,
      );

    if (isExtraUsedInOffer) {
      throw new ForbiddenException('extra_used_in_offer');
    }

    await this._productsService.deleteExtra(productId, extraId, user);
    await this._cartService.removeBy({
      type: CartItemTypeEnum.PRODUCT_EXTRA,
      itemId: extraId,
    });
    return this._productsService.findOneById(productId);
  }

  async createRating(id: string, args: CreateRatingDto, user: UserModel) {
    const store = await this._storeModel
      .findOne({ _id: id })
      // .populate('ratings')
      .exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }

    try {
      const rating = await this._ratingsService.createStoreRating(
        args,
        store,
        user,
      );

      if (rating) {
        await this._storeModel
          .updateOne(
            { _id: store._id },
            {
              $push: {
                ratings: rating._id,
              },
            },
            {
              new: true,
              upsert: true,
            },
          )
          .exec();
      }
      return this.findOneById(store._id.toString());
    } catch (e) {
      console.log('🚀 ~ StoreService ~ createRating ~ e:', e);
      throw new BadRequestException('error_creating_rating');
    }
  }

  async addToFavorites(storeId: string, user: UserModel) {
    if (!Types.ObjectId.isValid(storeId)) {
      throw new NotFoundException('store_not_found');
    }
    const store = await this._storeModel.findOne({ _id: storeId }).exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    await this._storeModel
      .updateOne(
        { _id: storeId },
        {
          $addToSet: {
            likedBy: user._id,
          },
        },
      )
      .exec();
    return this.findOneById(storeId);
  }

  async removeFromFavorites(storeId: string, user: UserModel) {
    if (!Types.ObjectId.isValid(storeId)) {
      throw new NotFoundException('store_not_found');
    }
    const store = await this._storeModel.findOne({ _id: storeId }).exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    await this._storeModel
      .updateOne(
        { _id: storeId },
        {
          $pull: {
            likedBy: user._id,
          },
        },
      )
      .exec();
    return this.findOneById(storeId);
  }

  async createOffer(
    id: string,
    args: CreateOfferDto,
    user: UserModel,
  ): Promise<any> {
    const store = await this._storeModel
      .findOne({ _id: id, owner: user._id })
      .exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }

    if (!store.canCreateProducts) {
      throw new ForbiddenException('can_not_create_products');
    }

    let url: string;

    try {
      if (args.image) {
        url = await this._mediasService.upload(
          args.image,
          user,
          `stores/${id}/offers`,
        );
        if (!url) {
          throw new BadRequestException('image_upload_failed');
        }
        args.profileImage = url;
      }

      const offer = await this._offersService.create(args, store, user);
      return this._offersService.findOne(offer._id.toString(), user);
    } catch (e) {
      if (url) {
        await this._mediasService.delete(url);
      }
      throw e;
    }
  }

  async addItemToStoreCart(
    id: string,
    args: AddItemToCartDto,
    user: UserModel,
  ) {
    const store = await this._storeModel
      .findOne({ _id: id })
      .populate('owner')
      .exec();

    if (!store) {
      throw new NotFoundException('store_not_found');
    }

    // Règle produit: en mode client, tous les rôles peuvent commander
    // (CUSTOMER / VENDOR / ADMIN / DELIVERY), y compris le propriétaire.
    await this.assertDailyMenuProductAddAllowed(store, user, args);

    return await this._cartService.addItemToCart(args, user, store);
  }

  /**
   * Ajoute un combo (bundle) au panier : N lignes produit/boisson
   * partageant le même `bundleGroupId` + `bundleId`.
   */
  async addBundleToStoreCart(
    storeId: string,
    dto: {
      bundleId: string;
      itemCustomizations?: Array<{
        itemIndex: number;
        selectedVariantLabel?: string;
        selectedComplements?: AddItemToCartDto['selectedComplements'];
        selectedSupplements?: AddItemToCartDto['selectedSupplements'];
      }>;
    },
    user: UserModel,
  ): Promise<{
    bundleId: string;
    bundleGroupId: string;
    items: Array<Record<string, unknown>>;
  }> {
    const store = await this._storeModel
      .findOne({ _id: storeId })
      .populate('owner')
      .exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }

    const bid = String(dto.bundleId ?? '').trim();
    if (!Types.ObjectId.isValid(bid)) {
      throw new BadRequestException('invalid_bundle_id');
    }

    // 1. Bundle actif de cette boutique.
    const bundle = await this._productBundleModel
      .findOne({
        _id: new Types.ObjectId(bid),
        storeId: new Types.ObjectId(storeId),
        status: ProductBundleStatusEnum.ACTIVE,
      })
      .lean()
      .exec();
    if (!bundle) {
      throw new NotFoundException('bundle_not_found');
    }

    // 2. Stock catalogue (si limité) — panier vide = 0 (findOneByStoreId throw sinon).
    const stock = await this._productBundlesService.findStockInStore(
      storeId,
      bid,
    );
    const maxQty = maxBundleOrderQuantity(stock?.quantite);
    let already = 0;
    try {
      const cart = await this._cartService.findOneByStoreId(storeId, user);
      already = this.aggregateBundleQtyFromCart(cart).get(bid) ?? 0;
    } catch (err) {
      if (!(err instanceof NotFoundException)) throw err;
    }
    if (already + 1 > maxQty) {
      throw new BadRequestException('bundle_insufficient_stock');
    }

    // 3. Plan des lignes + personnalisations par index source.
    const plans = planBundleCartLines(
      ((bundle as { items?: unknown[] }).items ?? []) as Array<{
        itemType: string;
        productId?: unknown;
        drinkId?: unknown;
        sortOrder?: number;
      }>,
    );
    if (plans.length < 2) {
      throw new BadRequestException('bundle_incomplete');
    }

    const customByIndex = new Map(
      (dto.itemCustomizations ?? []).map((c) => [c.itemIndex, c]),
    );
    const bundleGroupId = randomUUID();
    // Titre figé pour affichage groupé panier / commande (FR prioritaire).
    const bundleTitle =
      String((bundle as { nameFr?: string }).nameFr ?? '').trim() ||
      String((bundle as { nameEn?: string }).nameEn ?? '').trim() ||
      'Combo';

    // 4. Une ligne panier par item (prix catalogue temporaire).
    for (const plan of plans) {
      const cust = customByIndex.get(plan.itemIndex);
      const args = {
        type:
          plan.type === 'drink'
            ? CartItemTypeEnum.DRINK
            : CartItemTypeEnum.PRODUCT,
        itemId: plan.itemId,
        quantity: 1,
        price: 0,
        selectedComplements: cust?.selectedComplements,
        selectedSupplements: cust?.selectedSupplements,
        selectedVariantLabel: cust?.selectedVariantLabel,
        bundleId: bid,
        bundleGroupId,
        bundleTitle,
      } as AddItemToCartDto;
      await this.addItemToStoreCart(storeId, args, user);
    }

    // 5. Répartir le prix combo (remise bundle) sur les bases ; extras inchangés.
    const discountTypeRaw = String(
      (bundle as { discountType?: string }).discountType ?? 'percent',
    ).trim();
    const discountType =
      discountTypeRaw === 'fixed' ? 'fixed' : 'percent';
    const priced = await this._cartService.applyBundleGroupComboPricing({
      storeId,
      user,
      bundleGroupId,
      discountType,
      discountValue: Number(
        (bundle as { discountValue?: number }).discountValue ?? 0,
      ),
      bundleTitle,
    });

    // 6. Engagement best-effort (accueil / ads).
    void this._productBundlesService.trackEngagement(bid, 'checkout_start');

    return { bundleId: bid, bundleGroupId, items: priced };
  }

  private async assertPreOrderCheckoutAllowed(
    store: StoreModel,
    scheduledAt?: Date,
  ): Promise<void> {
    const storeId = this.stringifyIdLike((store as { _id?: unknown })._id);
    const planOk = await this._mealPreOrderEnabledForStore(storeId);
    const doc = store.toObject?.() ?? store;
    const accepts = this._effectiveAcceptsMealPreOrders(
      doc as Record<string, unknown>,
      planOk,
    );
    if (!accepts) {
      throw new ForbiddenException('meal_pre_order_not_available');
    }
    if (!scheduledAt || Number.isNaN(scheduledAt.getTime())) {
      throw new BadRequestException('pre_order_scheduled_at_required');
    }
    const minLeadMs = 60 * 60 * 1000;
    if (scheduledAt.getTime() < Date.now() + minLeadMs) {
      throw new BadRequestException('pre_order_scheduled_at_too_soon');
    }
    // Calendrier jours : refuse un scheduledAt hors jours `available` (timezone boutique).
    const rawAvail = (doc as Record<string, unknown>)
      .mealPreOrderWeekdayAvailability as Record<string, unknown> | undefined;
    const availability =
      serializeMealPreOrderWeekdayAvailabilityForApi(rawAvail) ??
      normalizeMealPreOrderWeekdayAvailability(
        rawAvail as { enabled?: boolean; schedule?: unknown[] } | undefined,
      );
    const tz = await this.resolveEffectiveTimezoneForStore(
      doc as { timezone?: string; region?: string },
    );
    if (!isMealPreOrderWeekdayAvailable(availability, scheduledAt, tz)) {
      throw new BadRequestException('pre_order_weekday_unavailable');
    }
  }

  private async assertDailyMenuStockForCartOnSchedule(
    store: StoreModel,
    cart: {
      items: Array<{
        type?: string;
        entityId?: string;
        quantity?: number;
        bundleId?: unknown;
        bundleGroupId?: string;
        id?: unknown;
        _id?: unknown;
      }>;
    },
    scheduledAt: Date,
    tz: string,
  ): Promise<void> {
    const storeId = this.stringifyIdLike((store as { _id?: unknown })._id);
    const scope = this._docMealPreOrderCatalogScope(
      store.toObject?.() as Record<string, unknown> ?? {},
    );
    if (scope === MealPreOrderCatalogScopeEnum.CATALOG) {
      return;
    }
    const raw = (store as { dailyMenuByWeekday?: unknown }).dailyMenuByWeekday;
    const dailyMenuLimit = Types.ObjectId.isValid(storeId)
      ? await this._subscriptionsService.resolveDailyMenuItemLimitForStore(
          storeId,
        )
      : null;
    const rows = this.normalizeDailyMenuForApi(
      Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [],
      dailyMenuLimit,
    );
    const dow = jsDayOfWeekInTimezone(tz, scheduledAt);
    const slot = this.todayDailyMenuSlot(rows, dow);
    if (!slot) {
      throw new BadRequestException('daily_menu_not_available_for_date');
    }
    for (const line of cart.items) {
      if (line.type !== CartItemTypeEnum.PRODUCT) continue;
      const pid = String(line.entityId ?? '');
      if (!pid) continue;
      const entry = slot.items.find((i) => i.productId === pid);
      if (!entry) {
        throw new BadRequestException('daily_menu_product_not_available');
      }
      if (!entry.stockUnlimited && entry.stockRemaining <= 0) {
        throw new BadRequestException('daily_menu_product_not_available');
      }
      if (entry.stockUnlimited) continue;
      const qty = Math.max(0, Number(line.quantity ?? 0));
      if (qty > entry.stockRemaining) {
        throw new BadRequestException('daily_menu_insufficient_stock');
      }
    }

    // Bundles pré-commandés : même règles que le jour courant.
    const dayRow = rows.find((r) => r.dayOfWeek === dow);
    const dayBundles = dayRow?.bundleItems ?? [];
    const bundleQty = this.aggregateBundleQtyFromCart(cart);
    if (dayBundles.length > 0 && bundleQty.size > 0) {
      for (const [bid, qty] of bundleQty) {
        const entry = dayBundles.find((i) => i.bundleId === bid);
        if (!entry) {
          throw new BadRequestException('daily_menu_bundle_not_available');
        }
        if (!entry.stockUnlimited && entry.stockRemaining <= 0) {
          throw new BadRequestException('daily_menu_bundle_not_available');
        }
        if (!entry.stockUnlimited && qty > entry.stockRemaining) {
          throw new BadRequestException('daily_menu_bundle_insufficient_stock');
        }
      }
    }
  }

  /** Produits éligibles à la pré-commande pour une date planifiée. */
  async listPreOrderEligibleProducts(
    storeId: string,
    scheduledAtRaw: string,
    pageRaw?: string,
    limitRaw?: string,
  ) {
    if (!Types.ObjectId.isValid(storeId)) {
      throw new NotFoundException('store_not_found');
    }
    const scheduledAt = new Date(scheduledAtRaw);
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new BadRequestException('pre_order_scheduled_at_invalid');
    }
    const store = await this.findOneById(storeId);
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    await this.assertPreOrderCheckoutAllowed(store, scheduledAt);

    const page = Math.max(1, parseInt(pageRaw ?? '1', 10) || 1);
    const limit = Math.min(
      120,
      Math.max(8, parseInt(limitRaw ?? '24', 10) || 24),
    );
    const scope = this._docMealPreOrderCatalogScope(
      store.toObject?.() as Record<string, unknown> ?? {},
    );
    const tz = await this.resolveEffectiveTimezoneForStore(store);

    let productIds: string[] | undefined;
    if (scope !== MealPreOrderCatalogScopeEnum.CATALOG) {
      const raw = (store as { dailyMenuByWeekday?: unknown }).dailyMenuByWeekday;
      const dailyMenuLimit =
        await this._subscriptionsService.resolveDailyMenuItemLimitForStore(
          storeId,
        );
      const rows = this.normalizeDailyMenuForApi(
        Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [],
        dailyMenuLimit,
      );
      const slot = this.todayDailyMenuSlot(
        rows,
        jsDayOfWeekInTimezone(tz, scheduledAt),
      );
      productIds = (slot?.items ?? [])
        .filter((i) => !i.soldOut && (i.stockUnlimited || i.stockRemaining > 0))
        .map((i) => i.productId)
        .filter(Boolean);
      if (!productIds.length) {
        return { items: [], total: 0, page, limit, catalogScope: scope };
      }
    }

    const pageOut = await this._productsService.findByStoreIdPaginated(
      storeId,
      { page, take: limit, productIds },
    );
    return {
      items: pageOut.items,
      total: pageOut.total,
      page,
      limit,
      catalogScope: scope,
    };
  }

  async createOrderFromCart(
    storeId: string,
    user: UserModel,
    options?: {
      isPreOrder?: boolean;
      scheduledAt?: Date;
      customerNote?: string;
      giftRecipientUserId?: string;
    },
  ) {
    const store = await this.findOneById(storeId);

    if (!store) {
      throw new NotFoundException('store_not_found');
    }

    // Checkout immédiat : horaires ou exception du jour. La pré-commande
    // garde son propre contrôle de date (un resto fermé ce soir peut réserver demain).
    const now = new Date();
    // Fix: hoursOpen doit utiliser le fuseau effectif (région), pas store.timezone
    // brut (souvent vide → UTC) — aligné menu-meta / UI mobile.
    const tz = await this.resolveEffectiveTimezoneForStore(store);
    const hours = serializeStoreWorkingHoursForApi(
      (store as { workingHours?: Record<string, unknown> }).workingHours,
    );
    const hasFixedHours = storeHasFixedWorkingHours(hours);
    const openNow = resolveStoreTradingOpen({
      status: store.status,
      acceptsOrders: store.acceptsOrders,
      tradingOverride: (store as { tradingOverride?: string | null })
        .tradingOverride,
      tradingOverrideUntil: (
        store as { tradingOverrideUntil?: Date | null }
      ).tradingOverrideUntil,
      hasFixedHours,
      hoursOpen: isWithinStoreWorkingHours(hours, now, tz),
      now,
    });
    const adminLocked =
      store.status !== StoreStatusEnum.ACTIVE || store.acceptsOrders === false;
    if (!openNow && (adminLocked || !options?.isPreOrder)) {
      throw new ForbiddenException('store_does_not_accept_orders');
    }

    if (options?.isPreOrder) {
      await this.assertPreOrderCheckoutAllowed(store, options.scheduledAt);
    }

    let cart;
    try {
      cart = await this._cartService.findOneByStoreId(storeId, user);
    } catch {
      throw new NotFoundException('cart_is_empty');
    }
    if (!cart?.items?.length) {
      throw new NotFoundException('cart_is_empty');
    }
    if (options?.isPreOrder && options.scheduledAt) {
      await this.assertDailyMenuStockForCartOnSchedule(
        store,
        cart,
        options.scheduledAt,
        tz,
      );
    } else {
      await this.assertDailyMenuStockForCart(store, cart);
    }

    const dow =
      options?.isPreOrder && options.scheduledAt
        ? jsDayOfWeekInTimezone(tz, options.scheduledAt)
        : jsDayOfWeekInTimezone(tz);
    const consumed: { productId: string; qty: number }[] = [];
    const consumedDrinks: { drinkId: string; qty: number }[] = [];
    const consumedBundles: { bundleId: string; qty: number }[] = [];
    const consumedDailyBundles: { bundleId: string; qty: number }[] = [];

    const drinkQty = new Map<string, number>();
    for (const line of cart.items) {
      if (line.type !== CartItemTypeEnum.DRINK) continue;
      const did = String(line.entityId ?? '');
      if (!did) continue;
      const q = Math.max(0, Number(line.quantity ?? 0));
      if (q <= 0) continue;
      drinkQty.set(did, (drinkQty.get(did) ?? 0) + q);
    }

    // Bundles : 1 groupe panier = 1 unité de stock catalogue + menu du jour.
    const bundleQty = this.aggregateBundleQtyFromCart(cart);

    const rollbackDrinks = async () => {
      for (let i = consumedDrinks.length - 1; i >= 0; i--) {
        const c = consumedDrinks[i]!;
        await this._drinksService
          .restoreStock(storeId, c.drinkId, c.qty)
          .catch(() => undefined);
      }
    };

    const rollbackBundles = async () => {
      for (let i = consumedBundles.length - 1; i >= 0; i--) {
        const c = consumedBundles[i]!;
        await this._productBundlesService
          .restoreStock(storeId, c.bundleId, c.qty)
          .catch(() => undefined);
      }
      for (let i = consumedDailyBundles.length - 1; i >= 0; i--) {
        const c = consumedDailyBundles[i]!;
        await this.atomicIncrementDailyMenuBundleStock(
          storeId,
          dow,
          c.bundleId,
          c.qty,
        ).catch(() => undefined);
      }
    };

    try {
      for (const [did, qty] of drinkQty) {
        const drink = await this._drinksService.findOneInStoreByIdRaw(
          storeId,
          did,
        );
        const maxOrder = drink ? maxDrinkOrderQuantity(drink.quantite) : 0;
        if (!drink || qty > maxOrder) {
          await rollbackDrinks();
          throw new BadRequestException('drink_quantity_limit_exceeded');
        }
        const ok = await this._drinksService.tryConsumeStock(storeId, did, qty);
        if (!ok) {
          await rollbackDrinks();
          throw new BadRequestException('drink_insufficient_stock');
        }
        consumedDrinks.push({ drinkId: did, qty });
      }

      // Stock catalogue bundle (quantite/seuil) — comme les boissons.
      for (const [bid, qty] of bundleQty) {
        const stock = await this._productBundlesService.findStockInStore(
          storeId,
          bid,
        );
        const maxOrder = stock
          ? maxBundleOrderQuantity(stock.quantite)
          : 0;
        if (!stock || qty > maxOrder) {
          await rollbackDrinks();
          await rollbackBundles();
          throw new BadRequestException('bundle_quantity_limit_exceeded');
        }
        const ok = await this._productBundlesService.tryConsumeStock(
          storeId,
          bid,
          qty,
        );
        if (!ok) {
          await rollbackDrinks();
          await rollbackBundles();
          throw new BadRequestException('bundle_insufficient_stock');
        }
        consumedBundles.push({ bundleId: bid, qty });
      }

      for (const line of cart.items) {
        if (line.type !== CartItemTypeEnum.PRODUCT) continue;
        const pid = String(line.entityId ?? '');
        const qty = Math.max(0, Number(line.quantity ?? 0));
        if (qty <= 0 || !pid) continue;
        const r = await this.tryConsumeDailyMenuStock(storeId, dow, pid, qty);
        if (r === 'fail') {
          throw new BadRequestException('daily_menu_insufficient_stock');
        }
        if (r === 'ok') {
          consumed.push({ productId: pid, qty });
        }
      }

      // Stock menu du jour des bundles (si limité pour ce jour).
      for (const [bid, qty] of bundleQty) {
        const r = await this.tryConsumeDailyMenuBundleStock(
          storeId,
          dow,
          bid,
          qty,
        );
        if (r === 'fail') {
          throw new BadRequestException('daily_menu_bundle_insufficient_stock');
        }
        if (r === 'ok') {
          consumedDailyBundles.push({ bundleId: bid, qty });
        }
      }

      const order = await this._ordersService.createFromCart(storeId, user, options);

      if (order) {
        await this._cartService.clearStoreCart(store, user);
      }

      return order;
    } catch (e) {
      await rollbackDrinks();
      await rollbackBundles();
      for (const c of consumed.reverse()) {
        await this.atomicIncrementDailyMenuProductStock(
          storeId,
          dow,
          c.productId,
          c.qty,
        ).catch(() => undefined);
      }
      throw e;
    }
  }

  /** Liste des boutiques (admin) — pour tableau vendeurs. */
  async listVendorStoresForAdmin(admin: UserModel) {
    if (admin.type !== UserTypeEnum.ADMIN) {
      throw new ForbiddenException('admin_only');
    }
    const rows = await this._storeModel
      .find({})
      .populate({
        path: 'owner',
        select:
          'fullName email stripeConnectAccountId stripeConnectChargesEnabled stripeConnectPayoutsEnabled stripeConnectDetailsSubmitted stripeConnectDisabledReason stripeConnectRequirementsDue stripeConnectRequirementsPastDue',
      })
      .populate({
        path: 'address',
        select: 'address city country countryCode zipCode location',
      })
      .sort({ updatedAt: -1 })
      .lean()
      .exec();
    const storeIds = (rows as Record<string, unknown>[]).map((s) =>
      String(s._id),
    );
    const planByStore = await this._resolveSubscriptionPlanByStoreIds(storeIds);

    return (rows as Record<string, unknown>[]).map((s) =>
      this._mapStoreToAdminVendorRow(s, {
        subscriptionPlan: planByStore.get(String(s._id)),
      }),
    );
  }

  private _mapStoreToAdminVendorRow(
    s: Record<string, unknown>,
    options?: { subscriptionPlan?: string },
  ) {
    const owner = s.owner as Record<string, unknown> | undefined;
    const fullName = owner
      ? String(owner.fullName ?? owner.full_name ?? '').trim()
      : '';
    const parts = fullName.split(/\s+/).filter(Boolean);
    const ownerPrenom = parts.length > 1 ? parts[0] : '';
    const ownerNom =
      parts.length > 1 ? parts.slice(1).join(' ') : parts[0] ?? '';

    const addr = s.address as Record<string, unknown> | undefined;
    let adresse = '';
    if (addr) {
      const line = String(addr.address ?? '');
      const city = String(addr.city ?? '');
      adresse = city ? `${line}, ${city}` : line;
    }

    let latitude: number | null = null;
    let longitude: number | null = null;
    const loc = addr?.location as { coordinates?: number[] } | undefined;
    const coords = loc?.coordinates;
    if (
      Array.isArray(coords) &&
      coords.length >= 2 &&
      !(Number(coords[0]) === 0 && Number(coords[1]) === 0)
    ) {
      longitude = Number(coords[0]);
      latitude = Number(coords[1]);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        latitude = null;
        longitude = null;
      }
    }

    const createdRaw = s.createdAt ?? s.created_at;
    const updatedRaw = s.updatedAt ?? s.updated_at;
    const toIso = (raw: unknown) => {
      if (raw instanceof Date) return raw.toISOString();
      if (typeof raw === 'string' && raw.length)
        return new Date(raw).toISOString();
      return undefined;
    };
    const stripeOnboardingStatus = resolveStripeOnboardingStatusLabel(owner);
    const stripeConnectAccountId = owner
      ? String(owner.stripeConnectAccountId ?? '').trim()
      : '';
    const partnerBadgeCode = String(
      s.partnerBadgeCode ?? s.partner_badge_code ?? '',
    ).trim();

    return {
      id: String(s._id),
      name: String(s.name ?? ''),
      email: String(s.email ?? ''),
      phoneNumber: String(s.phoneNumber ?? s.phone_number ?? ''),
      status: String(s.status ?? StoreStatusEnum.PENDING),
      currency: String(s.currency ?? 'CAD'),
      region: String(s.region ?? '').trim().toUpperCase() || undefined,
      ownerFullName: fullName,
      ownerNom,
      ownerPrenom,
      adresse,
      latitude,
      longitude,
      stripeOnboardingStatus,
      stripeConnectAccountId: stripeConnectAccountId || undefined,
      stripeConnectLinked: Boolean(stripeConnectAccountId),
      stripeConnectActive: isStripeConnectOnboardingCompleteUser(
        owner as StripeOnboardingCachedUser | null | undefined,
      ),
      partnerBadge: serializePartnerBadge(partnerBadgeCode || null),
      subscriptionPlan:
        String(options?.subscriptionPlan ?? '').trim() || 'FREE',
      createdAt: toIso(createdRaw),
      updatedAt: toIso(updatedRaw),
    };
  }

  /** Attribue un badge partenaire à une boutique active (admin). */
  async setVendorStorePartnerBadgeForAdmin(
    storeId: string,
    admin: UserModel,
    badgeCode: string | null | undefined,
  ) {
    if (admin.type !== UserTypeEnum.ADMIN) {
      throw new ForbiddenException('admin_only');
    }
    if (!Types.ObjectId.isValid(storeId)) {
      throw new NotFoundException('store_not_found');
    }

    if (badgeCode != null && badgeCode !== '') {
      const raw = String(badgeCode).trim().toUpperCase();
      if (!isPartnerBadgeCode(raw)) {
        throw new BadRequestException('invalid_partner_badge');
      }
    }
    const normalizedBadge = resolveEffectivePartnerBadgeCode(
      badgeCode == null || badgeCode === '' ? null : badgeCode,
    );

    const store = await this._storeModel
      .findById(storeId)
      .populate({
        path: 'owner',
        select:
          'stripeConnectAccountId stripeConnectChargesEnabled stripeConnectPayoutsEnabled stripeConnectDetailsSubmitted stripeConnectDisabledReason stripeConnectRequirementsDue stripeConnectRequirementsPastDue',
      })
      .exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    if (store.status !== StoreStatusEnum.ACTIVE) {
      throw new BadRequestException('vendor_store_not_active');
    }

    const previousBadge = resolveEffectivePartnerBadgeCode(store.partnerBadgeCode);
    const ownerId = (() => {
      const o = store.owner as UserModel | undefined;
      if (o?._id) return String(o._id);
      if (store.owner) return String(store.owner);
      return '';
    })();

    store.partnerBadgeCode = normalizedBadge;
    await store.save();

    const owner = store.owner as UserModel | undefined;
    const connectAccountId = String(owner?.stripeConnectAccountId ?? '').trim();
    if (connectAccountId) {
      await this._stripeConnect.applyPartnerBadgePayoutSchedule(
        connectAccountId,
        normalizedBadge,
      );
    }

    if (ownerId) {
      void this._vendorStatusEmail
        .notifyPartnerBadgeChanged({
          recipientRole: 'vendor',
          userId: ownerId,
          storeId,
          storeName: String(store.name ?? '').trim(),
          previousBadgeCode: previousBadge,
          newBadgeCode: normalizedBadge,
        })
        .catch((e) =>
          this._logger.warn(
            `partner_badge_email_failed store=${storeId}: ${
              e instanceof Error ? e.message : String(e)
            }`,
          ),
        );
    }

    const planByStore = await this._resolveSubscriptionPlanByStoreIds([storeId]);
    return this._mapStoreToAdminVendorRow(
      store.toObject() as Record<string, unknown>,
      { subscriptionPlan: planByStore.get(storeId) },
    );
  }

  private async _resolveSubscriptionPlanByStoreIds(
    storeIds: string[],
  ): Promise<Map<string, string>> {
    const validOids = storeIds
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    if (!validOids.length) return new Map();

    const rows = await this._vendorSubscriptionModel
      .find({
        store: { $in: validOids },
        status: 'ACTIVE',
      })
      .select('store planName endsAt createdAt')
      .sort({ createdAt: -1 })
      .lean()
      .exec();

    const nowMs = Date.now();
    const byStore = new Map<
      string,
      { planName: string; endsAtMs: number; createdAtMs: number }
    >();

    const toMs = (raw: unknown): number => {
      const t =
        raw instanceof Date
          ? raw.getTime()
          : new Date(String(raw ?? '')).getTime();
      return Number.isFinite(t) ? t : Number.MIN_SAFE_INTEGER;
    };

    for (const row of rows as Record<string, unknown>[]) {
      const storeId = String(row.store ?? '');
      if (!storeId) continue;
      const planName = String(row.planName ?? '').trim();
      if (!planName) continue;
      const endsAtMs = toMs(row.endsAt);
      const createdAtMs = toMs(row.createdAt);
      const existing = byStore.get(storeId);
      if (!existing) {
        byStore.set(storeId, { planName, endsAtMs, createdAtMs });
        continue;
      }
      const existingValid = existing.endsAtMs > nowMs;
      const currentValid = endsAtMs > nowMs;
      if (currentValid && !existingValid) {
        byStore.set(storeId, { planName, endsAtMs, createdAtMs });
        continue;
      }
      if (
        currentValid === existingValid &&
        createdAtMs > existing.createdAtMs
      ) {
        byStore.set(storeId, { planName, endsAtMs, createdAtMs });
      }
    }

    const out = new Map<string, string>();
    for (const [storeId, value] of byStore.entries()) {
      out.set(storeId, value.planName);
    }
    return out;
  }

  private _resolveStripeOnboardingStatus(
    owner?: Record<string, unknown>,
  ): 'COMPLETE' | 'ACTION_REQUIRED' | 'IN_PROGRESS' | 'NOT_STARTED' {
    const accountId = String(owner?.stripeConnectAccountId ?? '').trim();
    if (!accountId) return 'NOT_STARTED';

    const chargesEnabled = Boolean(owner?.stripeConnectChargesEnabled);
    const payoutsEnabled = Boolean(owner?.stripeConnectPayoutsEnabled);
    const detailsSubmitted = Boolean(owner?.stripeConnectDetailsSubmitted);
    const disabledReason = String(
      owner?.stripeConnectDisabledReason ?? '',
    ).trim();
    const currentlyDue = Array.isArray(owner?.stripeConnectRequirementsDue)
      ? owner?.stripeConnectRequirementsDue
      : [];
    const pastDue = Array.isArray(owner?.stripeConnectRequirementsPastDue)
      ? owner?.stripeConnectRequirementsPastDue
      : [];

    if (disabledReason || pastDue.length > 0) return 'ACTION_REQUIRED';
    if (
      chargesEnabled &&
      payoutsEnabled &&
      detailsSubmitted &&
      currentlyDue.length === 0
    ) {
      return 'COMPLETE';
    }
    return 'IN_PROGRESS';
  }

  /** Approuver (ACTIVE) ou suspendre (INACTIVE) une boutique. */
  async setVendorStoreStatusForAdmin(
    storeId: string,
    status: StoreStatusEnum.ACTIVE | StoreStatusEnum.INACTIVE,
    admin: UserModel,
  ) {
    if (admin.type !== UserTypeEnum.ADMIN) {
      throw new ForbiddenException('admin_only');
    }
    const doc = await this._storeModel.findById(storeId).exec();
    if (!doc) {
      throw new NotFoundException('store_not_found');
    }
    const previousStatus = doc.status;
    const emailNotification: {
      attempted: boolean;
      sent: boolean;
      error?: string;
    } = {
      attempted: false,
      sent: false,
    };
    doc.status = status;
    if (status === StoreStatusEnum.INACTIVE) {
      // Verrou commandes. Ne force pas tradingOverride (sinon les horaires restent cassés à la réactivation).
      doc.acceptsOrders = false;
      doc.canCreateProducts = false;
    } else {
      doc.acceptsOrders = true;
      doc.canCreateProducts = true;
      if (!String(doc.partnerBadgeCode ?? '').trim()) {
        doc.partnerBadgeCode = PartnerBadgeCode.SILVER;
      }
    }

    if (previousStatus !== status) {
      const statusLabel =
        status === StoreStatusEnum.ACTIVE ? 'actif' : 'inactif';
      doc.vendorMessages = [
        ...(doc.vendorMessages || []),
        {
          message: `Le statut de votre restaurant a changé : ${statusLabel}.`,
          from: 'ADMIN',
          createdAt: new Date(),
        },
      ];
      this._dashboardAudit.recordPlatformEvent(admin, {
        action: 'ADMIN_VENDOR_STORE_STATUS_CHANGED',
        category: 'vendors',
        path: `/vendeurs/${storeId}`,
        storeId,
        resource: 'vendor_store',
        resourceId: storeId,
        metadata: {
          storeName: doc.name,
          previousStatus,
          newStatus: status,
        },
      });
      const ownerId = (() => {
        const o = doc.owner as unknown;
        if (o && typeof o === 'object' && '_id' in o) {
          return String((o as { _id: { toString(): string } })._id);
        }
        if (
          o != null &&
          typeof (o as { toString?: () => string }).toString === 'function'
        ) {
          return String(o);
        }
        return '';
      })();
      if (ownerId) {
        emailNotification.attempted = true;
        try {
          await this._sendVendorStoreStatusUpdatedEmail(ownerId, doc, status);
          emailNotification.sent = true;
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          emailNotification.error = msg;
          this._logger.warn(
            `status_update_email_failed store=${storeId} owner=${ownerId} ${msg}`,
          );
        }
      }
    }
    await doc.save();

    if (status === StoreStatusEnum.ACTIVE) {
      const ownerOid = (() => {
        const o = doc.owner as unknown;
        if (o && typeof o === 'object' && '_id' in o) {
          return String((o as { _id: { toString(): string } })._id);
        }
        if (
          o != null &&
          typeof (o as { toString?: () => string }).toString === 'function'
        ) {
          return String(o);
        }
        return '';
      })();
      if (ownerOid && Types.ObjectId.isValid(ownerOid)) {
        const owner = await this._userModel.findById(ownerOid).exec();
        if (owner?.stripeConnectAccountId?.trim()) {
          await this._stripeConnect.ensurePartnerBadgePayoutScheduleForUser(
            owner,
          );
        }
      }
    }

    if (
      status === StoreStatusEnum.ACTIVE &&
      previousStatus !== StoreStatusEnum.ACTIVE
    ) {
      this._sitemapDispatch.requestRegenerate('store_activated');
      this._storeLaunchNotifier.scheduleMaybeNotify(storeId);
    }

    const ownerIdForWs = (() => {
      const o = doc.owner as unknown;
      if (o && typeof o === 'object' && '_id' in o) {
        return String((o as { _id: { toString(): string } })._id);
      }
      if (
        o != null &&
        typeof (o as { toString?: () => string }).toString === 'function'
      ) {
        return String(o);
      }
      return '';
    })();
    if (ownerIdForWs) {
      this._wsInboxNotify.notifyUserInboxRefresh(ownerIdForWs);
    }

    const lean = await this._storeModel
      .findById(storeId)
      .populate({
        path: 'owner',
        select:
          'fullName email stripeConnectAccountId stripeConnectChargesEnabled stripeConnectPayoutsEnabled stripeConnectDetailsSubmitted stripeConnectDisabledReason stripeConnectRequirementsDue stripeConnectRequirementsPastDue',
      })
      .populate({
        path: 'address',
        select: 'address city country countryCode zipCode',
      })
      .lean()
      .exec();
    const planByStore = await this._resolveSubscriptionPlanByStoreIds([
      storeId,
    ]);
    return {
      store: this._mapStoreToAdminVendorRow(lean as Record<string, unknown>, {
        subscriptionPlan: planByStore.get(storeId),
      }),
      emailNotification,
    };
  }

  private async _assertAdminVendorPermission(admin: UserModel): Promise<void> {
    if (admin.type !== UserTypeEnum.ADMIN) {
      throw new ForbiddenException('admin_only');
    }
    await this._storeAccess.assertAdminPermission(admin, 'admin.vendors');
  }

  private async _assertAdminFinancesView(admin: UserModel): Promise<void> {
    if (admin.type !== UserTypeEnum.ADMIN) {
      throw new ForbiddenException('admin_only');
    }
    await this._storeAccess.assertAdminPermission(admin, 'admin.finances.view');
  }

  private _adminVendorProfileSnapshot(
    doc: Record<string, unknown>,
    addr?: Record<string, unknown> | null,
  ): Record<string, unknown> {
    const loc = addr?.location as { coordinates?: number[] } | undefined;
    const coords = loc?.coordinates ?? [0, 0];
    const zones = (doc.shippingZones as Record<string, unknown>[]) ?? [];
    return {
      name: String(doc.name ?? ''),
      bio: String(doc.bio ?? ''),
      businessType: doc.businessType ? String(doc.businessType) : null,
      email: String(doc.email ?? ''),
      phoneNumber: String(doc.phoneNumber ?? doc.phone_number ?? ''),
      currency: String(doc.currency ?? 'CAD'),
      region: String(doc.region ?? addr?.countryCode ?? '')
        .trim()
        .toUpperCase(),
      // Echo taxes boutique pour le formulaire admin (override ou []).
      taxes: normalizeRegionTaxRules(doc.taxes),
      supportsShipping: !!doc.supportsShipping,
      acceptsOrders: doc.acceptsOrders !== false,
      tradingOverride: normalizeTradingOverride(
        doc.tradingOverride ?? doc.trading_override,
      ),
      acceptsMealPreOrders: this._docAcceptsMealPreOrders(
        doc as Record<string, unknown>,
      ),
      acceptsPickupPayOnDelivery: this._docAcceptsPickupPayOnDelivery(
        doc as Record<string, unknown>,
      ),
      defaultPickupPayOnPickup: this._docDefaultPickupPayOnPickup(
        doc as Record<string, unknown>,
      ),
      mealPreOrderCatalogScope: this._docMealPreOrderCatalogScope(
        doc as Record<string, unknown>,
      ),
      vendorManagesDeliveryDrivers: !!doc.vendorManagesDeliveryDrivers,
      deliveryAssignmentMode: String(
        doc.deliveryAssignmentMode ?? 'SEMI_AUTO',
      ).toUpperCase(),
      shippingZones: zones.map((z) => ({
        minDistance: Number(z.minDistance ?? 0),
        maxDistance: Number(z.maxDistance ?? 0),
        price: Number(z.price ?? 0),
      })),
      address: {
        address: String(addr?.address ?? ''),
        city: String(addr?.city ?? ''),
        country: String(addr?.country ?? ''),
        zipCode: String(addr?.zipCode ?? ''),
        countryCode: String(addr?.countryCode ?? ''),
        latitude: Number(coords[1] ?? 0),
        longitude: Number(coords[0] ?? 0),
      },
      status: String(doc.status ?? ''),
      locatorEmbedSrc: String(doc.locatorEmbedSrc ?? '').trim(),
      locatorEmbedConfig: locatorPlusConfigFromDoc(doc),
      locatorEmbedHtml: locatorAdminHtmlFromDoc(doc),
    };
  }

  private _diffAdminVendorProfileSnapshots(
    before: Record<string, unknown>,
    after: Record<string, unknown>,
  ): { changedFields: string[]; before: Record<string, unknown>; after: Record<string, unknown> } {
    const changedFields: string[] = [];
    const beforeOut: Record<string, unknown> = {};
    const afterOut: Record<string, unknown> = {};
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of keys) {
      const b = before[key];
      const a = after[key];
      const same =
        JSON.stringify(b ?? null) === JSON.stringify(a ?? null);
      if (!same) {
        changedFields.push(key);
        beforeOut[key] = b ?? null;
        afterOut[key] = a ?? null;
      }
    }
    return { changedFields, before: beforeOut, after: afterOut };
  }

  /** Détail fiche onboarding + historique pour l’admin vendeurs. */
  async getVendorStoreDetailForAdmin(storeId: string, admin: UserModel) {
    await this._assertAdminVendorPermission(admin);
    const doc = await this._storeModel
      .findById(storeId)
      .populate({
        path: 'owner',
        select: 'fullName email',
      })
      .populate({
        path: 'address',
        select: 'address city country countryCode zipCode location',
      })
      .lean()
      .exec();
    if (!doc) {
      throw new NotFoundException('store_not_found');
    }
    const row = doc as Record<string, unknown>;
    const addr = row.address as Record<string, unknown> | undefined;
    const profileSnapshot = this._adminVendorProfileSnapshot(row, addr);
    // Formulaire admin : seulement locatorEmbedHtml. Src/config echo → 400 PATCH forbidNonWhitelisted.
    const {
      status: _status,
      locatorEmbedSrc: _locatorEmbedSrc,
      locatorEmbedConfig: _locatorEmbedConfig,
      ...profile
    } = profileSnapshot;
    const rawMessages =
      (row.vendorMessages as Record<string, unknown>[]) ?? [];
    const messages = [...rawMessages]
      .sort(
        (a, b) =>
          new Date(String(b.createdAt)).getTime() -
          new Date(String(a.createdAt)).getTime(),
      )
      .map((m) => ({
        message: String(m.message ?? ''),
        from: String(m.from ?? 'SYSTEM'),
        createdAt: m.createdAt,
      }));
    const owner = row.owner as Record<string, unknown> | undefined;
    const planByStore = await this._resolveSubscriptionPlanByStoreIds([
      storeId,
    ]);
    const audit = await this._dashboardAudit.listRecentForAdminVendorStore(
      admin,
      storeId,
      50,
    );
    return {
      store: this._mapStoreToAdminVendorRow(row, {
        subscriptionPlan: planByStore.get(storeId),
      }),
      profile,
      messages,
      owner: owner
        ? {
            id: String(owner._id ?? ''),
            fullName: String(owner.fullName ?? '').trim(),
            email: String(owner.email ?? '').trim(),
          }
        : null,
      auditEvents: audit.items,
    };
  }

  /** Taxes boutique (override admin) — liste vide = hérite région. */
  async getVendorStoreTaxesForAdmin(
    storeId: string,
    admin: UserModel,
  ): Promise<{ storeId: string; region: string; taxes: RegionTaxRule[] }> {
    await this._assertAdminVendorPermission(admin);
    if (!Types.ObjectId.isValid(storeId)) {
      throw new BadRequestException('invalid_store_id');
    }
    const doc = await this._storeModel
      .findById(storeId)
      .select('region taxes')
      .lean()
      .exec();
    if (!doc) {
      throw new NotFoundException('store_not_found');
    }
    const row = doc as Record<string, unknown>;
    return {
      storeId,
      region: String(row.region ?? '')
        .trim()
        .toUpperCase(),
      taxes: normalizeRegionTaxRules(row.taxes),
    };
  }

  /** Remplace `store.taxes` (admin). `[]` → hériter taxes région. */
  async saveVendorStoreTaxesForAdmin(
    storeId: string,
    admin: UserModel,
    body: AdminVendorStoreTaxesUpdateDto,
  ): Promise<{ storeId: string; region: string; taxes: RegionTaxRule[] }> {
    await this._assertAdminVendorPermission(admin);
    if (!Types.ObjectId.isValid(storeId)) {
      throw new BadRequestException('invalid_store_id');
    }
    const store = await this._storeModel.findById(storeId).exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    const normalized = normalizeRegionTaxRules(body.taxes ?? []);
    store.taxes = normalized as StoreModel['taxes'];
    await store.save();
    return {
      storeId,
      region: String(store.region ?? '')
        .trim()
        .toUpperCase(),
      taxes: normalized,
    };
  }

  /** Édition admin des informations onboarding d’une boutique. */
  async updateVendorStoreForAdmin(
    storeId: string,
    admin: UserModel,
    args: AdminPatchVendorStoreDto,
  ) {
    await this._assertAdminVendorPermission(admin);
    await this._businessTypesService.assertActiveSlug(args.businessType);
    this._assertVendorShopAddressForOnboarding(args.address);
    const store = await this._storeModel
      .findById(storeId)
      .populate('address')
      .populate('owner')
      .exec();
    if (!store) {
      throw new NotFoundException('store_not_found');
    }
    const ownerRef = store.owner as unknown;
    const ownerId =
      ownerRef &&
      typeof ownerRef === 'object' &&
      '_id' in (ownerRef as object)
        ? String((ownerRef as { _id: { toString(): string } })._id)
        : String(ownerRef ?? '');
    if (!ownerId) {
      throw new BadRequestException('store_owner_missing');
    }
    const fullOwner = await this._usersService.findById(ownerId);
    await this._supportedCountries.assertVendorApplicationCompatible(
      fullOwner,
      args,
    );
    const explicitCurrency = String(args.currency ?? '')
      .trim()
      .toUpperCase();
    const storeRegion = this._resolveStoreRegion(args);
    const storeCurrency =
      explicitCurrency.length === 3
        ? explicitCurrency
        : await this._resolveCurrencyForCountryCode(storeRegion);
    const dup = await this._storeModel
      .findOne({ name: args.name, _id: { $ne: store._id } })
      .exec();
    if (dup) {
      throw new ConflictException('store_already_exists');
    }
    const addrDoc = store.address as AddressModel & {
      _id: { toString(): string };
    };
    const addrLean = addrDoc
      ? (addrDoc as unknown as Record<string, unknown>)
      : null;
    const before = this._adminVendorProfileSnapshot(
      store.toObject() as Record<string, unknown>,
      addrLean,
    );
    if (args.supportsShipping && (args.shippingZones?.length ?? 0) > 0) {
      for (const z of args.shippingZones ?? []) {
        if (z.minDistance > z.maxDistance) {
          throw new BadRequestException('invalid_shipping_zone_distances');
        }
      }
    }
    await this._upsertVendorStoreShopAddress(
      store._id,
      args.address,
      fullOwner,
    );
    const shippingZones = args.supportsShipping
      ? args.shippingZones ?? store.shippingZones ?? []
      : [];
    const deliveryDriverSettings = await this._resolveVendorDeliveryDriverSettings(
      (store._id as { toString(): string }).toString(),
      undefined,
      args,
    );
    const wantsPreOrders = this._normalizeMealPreOrdersFlag(
      args.acceptsMealPreOrders,
    );
    await this._assertMealPreOrdersAllowedForStore(
      (store._id as { toString(): string }).toString(),
      wantsPreOrders,
    );
    const wantsPickupPayOnDelivery = this._normalizePickupPayOnDeliveryFlag(
      args.acceptsPickupPayOnDelivery,
    );
    await this._assertPickupPayOnDeliveryAllowedForStore(
      (store._id as { toString(): string }).toString(),
      wantsPickupPayOnDelivery,
    );
    // Verrou admin et exception du jour sont indépendants.
    const tradingFields = resolveTradingFieldsForAdminPatch({
      tradingOverride: args.tradingOverride,
      acceptsOrders: args.acceptsOrders,
    });
    const adminHours = serializeStoreWorkingHoursForApi(
      store.workingHours as unknown as Record<string, unknown> | undefined,
    );
    const adminHasFixedHours = storeHasFixedWorkingHours(adminHours);
    const setFields: Record<string, unknown> = {
      name: args.name,
      bio: args.bio,
      email: args.email,
      phoneNumber: args.phoneNumber,
      region: storeRegion,
      currency: storeCurrency,
      supportsShipping: args.supportsShipping,
      acceptsOrders: tradingFields.acceptsOrders,
      shippingZones,
      acceptsMealPreOrders: wantsPreOrders,
      acceptsPickupPayOnDelivery: wantsPickupPayOnDelivery,
      defaultPickupPayOnPickup: this._normalizeDefaultPickupPayOnPickupFlag(
        args.defaultPickupPayOnPickup,
        wantsPickupPayOnDelivery,
      ),
      mealPreOrderCatalogScope: this._normalizeMealPreOrderCatalogScope(
        args.mealPreOrderCatalogScope,
      ),
      vendorManagesDeliveryDrivers:
        deliveryDriverSettings.vendorManagesDeliveryDrivers,
      deliveryAssignmentMode: deliveryDriverSettings.deliveryAssignmentMode,
    };
    const updateDoc: Record<string, unknown> = { $set: setFields };
    const unsetFields: Record<string, 1> = {};
    if (tradingFields.tradingOverride) {
      setFields.tradingOverride = tradingFields.tradingOverride;
      if (adminHasFixedHours) {
        setFields.tradingOverrideUntil = endOfStoreLocalDayUtc(
          new Date(),
          store.timezone,
        );
      } else {
        unsetFields.tradingOverrideUntil = 1;
      }
    }
    if (args.businessType) {
      setFields.businessType = args.businessType;
    } else {
      unsetFields.businessType = 1;
    }
    // Locator public : iframe GCS ou HTML Locator Plus sanitizé (jamais de HTML brut).
    if (args.locatorEmbedHtml !== undefined) {
      const parsed = parseLocatorEmbed(args.locatorEmbedHtml);
      if (parsed === undefined) {
        throw new BadRequestException('invalid_locator_embed');
      }
      if (parsed === null) {
        unsetFields.locatorEmbedSrc = 1;
        unsetFields.locatorEmbedConfig = 1;
      } else if (parsed.kind === 'iframe') {
        setFields.locatorEmbedSrc = parsed.src;
        unsetFields.locatorEmbedConfig = 1;
      } else {
        setFields.locatorEmbedConfig = parsed.config;
        unsetFields.locatorEmbedSrc = 1;
      }
    }
    if (Object.keys(unsetFields).length) {
      updateDoc.$unset = unsetFields;
    }
    await this._storeModel.updateOne({ _id: store._id }, updateDoc);
    const adminNote = args.adminNote?.trim();
    if (adminNote) {
      await this._storeModel.updateOne(
        { _id: store._id },
        {
          $push: {
            vendorMessages: {
              message: adminNote,
              from: 'ADMIN',
              createdAt: new Date(),
            },
          },
        },
      );
    } else {
      await this._storeModel.updateOne(
        { _id: store._id },
        {
          $push: {
            vendorMessages: {
              message: 'Informations établissement mises à jour par l’équipe.',
              from: 'ADMIN',
              createdAt: new Date(),
            },
          },
        },
      );
    }
    const refreshed = await this._storeModel
      .findById(storeId)
      .populate({
        path: 'address',
        select: 'address city country countryCode zipCode location',
      })
      .lean()
      .exec();
    const afterRow = refreshed as Record<string, unknown>;
    const afterAddr = afterRow.address as Record<string, unknown> | undefined;
    const after = this._adminVendorProfileSnapshot(afterRow, afterAddr);
    const diff = this._diffAdminVendorProfileSnapshots(before, after);
    this._dashboardAudit.recordPlatformEvent(admin, {
      action: 'ADMIN_VENDOR_STORE_UPDATED',
      category: 'vendors',
      path: `/vendeurs/${storeId}`,
      storeId,
      resource: 'vendor_store',
      resourceId: storeId,
      metadata: {
        storeName: String(after.name ?? store.name),
        changedFields: diff.changedFields,
        before: diff.before,
        after: diff.after,
        ...(adminNote ? { adminNote } : {}),
      },
    });
    this._wsInboxNotify.notifyUserInboxRefresh(ownerId);
    await this._invalidatePublicCatalogCachesForStore(storeId);
    return this.getVendorStoreDetailForAdmin(storeId, admin);
  }

  /** Demande de corrections au vendeur (statut REVISION + message). */
  async requestVendorStoreRevisionForAdmin(
    storeId: string,
    admin: UserModel,
    message: string,
  ) {
    await this._assertAdminVendorPermission(admin);
    const doc = await this._storeModel.findById(storeId).exec();
    if (!doc) {
      throw new NotFoundException('store_not_found');
    }
    const trimmed = message.trim();
    const previousStatus = doc.status;
    doc.status = StoreStatusEnum.REVISION;
    doc.vendorMessages = [
      ...(doc.vendorMessages || []),
      {
        message: trimmed,
        from: 'ADMIN',
        createdAt: new Date(),
      },
    ];
    await doc.save();
    const ownerId = this.stringifyIdLike(doc.owner);
    if (ownerId) {
      this._wsInboxNotify.notifyUserInboxRefresh(ownerId);
    }
    this._dashboardAudit.recordPlatformEvent(admin, {
      action: 'ADMIN_VENDOR_STORE_REVISION_REQUESTED',
      category: 'vendors',
      path: `/vendeurs/${storeId}`,
      storeId,
      resource: 'vendor_store',
      resourceId: storeId,
      metadata: {
        storeName: doc.name,
        previousStatus,
        newStatus: StoreStatusEnum.REVISION,
        message: trimmed,
      },
    });
    return this.getVendorStoreDetailForAdmin(storeId, admin);
  }

  private async _archiveOpenOrdersForStripeReset(params: {
    resetBatchId: string;
    storeId: Types.ObjectId;
    ownerId: Types.ObjectId;
    stripeConnectAccountId: string;
    orders: Array<Record<string, unknown>>;
    admin: UserModel;
  }): Promise<number> {
    if (!params.orders.length) return 0;

    const docs = params.orders
      .map((order) => {
        const orderIdRaw = order._id;
        const orderIdStr = this.stringifyIdLike(orderIdRaw);
        if (!orderIdStr || !Types.ObjectId.isValid(orderIdStr)) {
          return null;
        }
        const status = String(order.status ?? '').trim();
        if (
          ![
            OrderStatusEnum.PAIED,
            OrderStatusEnum.APPROVED,
            OrderStatusEnum.SHIPPED,
          ].includes(status as OrderStatusEnum)
        ) {
          return null;
        }
        return {
          resetBatchId: params.resetBatchId,
          storeId: params.storeId,
          ownerId: params.ownerId,
          orderId: new Types.ObjectId(orderIdStr),
          stripeConnectAccountId: params.stripeConnectAccountId,
          orderStatus: status as OrderStatusEnum,
          orderSnapshot: order,
          archivedByAdminId: params.admin._id,
          archivedByAdminEmail: params.admin.email ?? '',
        };
      })
      .filter((row): row is NonNullable<typeof row> => row != null);

    if (!docs.length) return 0;
    await this._stripeResetArchiveModel.insertMany(docs, { ordered: false });
    return docs.length;
  }

  /** Déconnecte Stripe Connect du propriétaire pour permettre un nouvel onboarding. */
  async resetVendorStripeConnectForAdmin(
    storeId: string,
    admin: UserModel,
    options?: { archiveOpenOrders?: boolean },
  ) {
    await this._assertAdminVendorPermission(admin);
    if (!Types.ObjectId.isValid(storeId)) {
      throw new NotFoundException('store_not_found');
    }

    const doc = await this._storeModel
      .findById(storeId)
      .select('_id name status owner')
      .exec();
    if (!doc) {
      throw new NotFoundException('store_not_found');
    }

    const openOrderStatuses = [
      OrderStatusEnum.PAIED,
      OrderStatusEnum.APPROVED,
      OrderStatusEnum.SHIPPED,
    ];

    const openOrders = await this._orderModel
      .find({
        store: doc._id,
        status: { $in: openOrderStatuses },
      })
      .lean()
      .exec();

    let archivedOrdersCount = 0;
    let resetBatchId: string | undefined;

    if (openOrders.length > 0) {
      if (!options?.archiveOpenOrders) {
        throw new ConflictException({
        message: 'stripe_reset_has_open_orders',
        canArchive: true,
      });
      }

      const ownerId = this.stringifyIdLike(doc.owner);
      if (!ownerId || !Types.ObjectId.isValid(ownerId)) {
        throw new BadRequestException('store_owner_missing');
      }

      const owner = await this._userModel
        .findById(ownerId)
        .select('stripeConnectAccountId email')
        .exec();
      const stripeAccountId = String(owner?.stripeConnectAccountId ?? '').trim();
      if (!stripeAccountId) {
        throw new BadRequestException('stripe_connect_not_linked');
      }

      resetBatchId = randomUUID();
      archivedOrdersCount = await this._archiveOpenOrdersForStripeReset({
        resetBatchId,
        storeId: doc._id as Types.ObjectId,
        ownerId: new Types.ObjectId(ownerId),
        stripeConnectAccountId: stripeAccountId,
        orders: openOrders,
        admin,
      });
    }

    const ownerId = (() => {
      const o = doc.owner as unknown;
      if (o && typeof o === 'object' && '_id' in o) {
        return String((o as { _id: { toString(): string } })._id);
      }
      if (
        o != null &&
        typeof (o as { toString?: () => string }).toString === 'function'
      ) {
        return String(o);
      }
      return '';
    })();
    if (!ownerId || !Types.ObjectId.isValid(ownerId)) {
      throw new BadRequestException('store_owner_missing');
    }

    const owner = await this._userModel
      .findById(ownerId)
      .select('stripeConnectAccountId')
      .exec();
    if (!String(owner?.stripeConnectAccountId ?? '').trim()) {
      throw new BadRequestException('stripe_connect_not_linked');
    }

    const resetResult = await this._stripeConnect.resetConnectForReonboarding({
      userId: new Types.ObjectId(ownerId),
      storeId: doc._id as Types.ObjectId,
    });

    this._dashboardAudit.recordPlatformEvent(admin, {
      action: 'ADMIN_VENDOR_STRIPE_CONNECT_RESET',
      category: 'vendors',
      path: `/vendeurs/${storeId}`,
      storeId,
      resource: 'vendor_stripe_connect',
      resourceId: ownerId,
      metadata: {
        storeName: String(doc.name ?? ''),
        previousAccountId: resetResult.previousAccountId,
        deletedOnStripe: resetResult.deletedOnStripe,
        archivedOrdersCount,
        resetBatchId: resetBatchId ?? null,
      },
    });

    this._wsInboxNotify.notifyUserInboxRefresh(ownerId);

    const lean = await this._storeModel
      .findById(storeId)
      .populate({
        path: 'owner',
        select:
          'fullName email stripeConnectAccountId stripeConnectChargesEnabled stripeConnectPayoutsEnabled stripeConnectDetailsSubmitted stripeConnectDisabledReason stripeConnectRequirementsDue stripeConnectRequirementsPastDue',
      })
      .populate({
        path: 'address',
        select: 'address city country countryCode zipCode',
      })
      .lean()
      .exec();
    const planByStore = await this._resolveSubscriptionPlanByStoreIds([
      storeId,
    ]);
    return this._mapStoreToAdminVendorRow(lean as Record<string, unknown>, {
      subscriptionPlan: planByStore.get(storeId),
    });
  }

  private async _reloadAdminVendorRow(
    storeId: string,
  ): Promise<Record<string, unknown>> {
    const lean = await this._storeModel
      .findById(storeId)
      .populate({
        path: 'owner',
        select:
          'fullName email stripeConnectAccountId stripeConnectChargesEnabled stripeConnectPayoutsEnabled stripeConnectDetailsSubmitted stripeConnectDisabledReason stripeConnectRequirementsDue stripeConnectRequirementsPastDue',
      })
      .populate({
        path: 'address',
        select: 'address city country countryCode zipCode location',
      })
      .lean()
      .exec();
    if (!lean) {
      throw new NotFoundException('store_not_found');
    }
    const planByStore = await this._resolveSubscriptionPlanByStoreIds([
      storeId,
    ]);
    return this._mapStoreToAdminVendorRow(lean as Record<string, unknown>, {
      subscriptionPlan: planByStore.get(storeId),
    });
  }

  /** Admin : lie un compte Stripe Connect existant au propriétaire de la boutique. */
  async assignVendorStripeConnectForAdmin(
    storeId: string,
    admin: UserModel,
    stripeAccountId: string,
  ) {
    await this._assertAdminVendorPermission(admin);
    if (!Types.ObjectId.isValid(storeId)) {
      throw new NotFoundException('store_not_found');
    }

    const doc = await this._storeModel
      .findById(storeId)
      .select('_id name owner')
      .exec();
    if (!doc) {
      throw new NotFoundException('store_not_found');
    }

    const ownerId = this.stringifyIdLike(doc.owner);
    if (!ownerId || !Types.ObjectId.isValid(ownerId)) {
      throw new BadRequestException('store_owner_missing');
    }

    const connectStatus = await this._stripeConnect.assignConnectAccountForAdmin(
      {
        userId: new Types.ObjectId(ownerId),
        storeId: doc._id as Types.ObjectId,
        stripeAccountId,
      },
    );

    this._dashboardAudit.recordPlatformEvent(admin, {
      action: 'ADMIN_VENDOR_STRIPE_CONNECT_ASSIGNED',
      category: 'vendors',
      path: `/vendeurs/${storeId}`,
      storeId,
      resource: 'vendor_stripe_connect',
      resourceId: ownerId,
      metadata: {
        storeName: String(doc.name ?? ''),
        stripeAccountId: connectStatus.accountId,
        onboardingComplete: connectStatus.onboardingComplete,
        connectStatus: connectStatus.status,
      },
    });

    this._wsInboxNotify.notifyUserInboxRefresh(ownerId);

    return this._reloadAdminVendorRow(storeId);
  }

  /** Admin : resynchronise le statut Stripe Connect depuis Stripe. */
  async syncVendorStripeConnectForAdmin(storeId: string, admin: UserModel) {
    await this._assertAdminVendorPermission(admin);
    if (!Types.ObjectId.isValid(storeId)) {
      throw new NotFoundException('store_not_found');
    }

    const doc = await this._storeModel
      .findById(storeId)
      .select('_id name owner')
      .exec();
    if (!doc) {
      throw new NotFoundException('store_not_found');
    }

    const ownerId = this.stringifyIdLike(doc.owner);
    if (!ownerId || !Types.ObjectId.isValid(ownerId)) {
      throw new BadRequestException('store_owner_missing');
    }

    const connectStatus = await this._stripeConnect.syncConnectAccountForAdmin({
      userId: new Types.ObjectId(ownerId),
      storeId: doc._id as Types.ObjectId,
    });

    this._dashboardAudit.recordPlatformEvent(admin, {
      action: 'ADMIN_VENDOR_STRIPE_CONNECT_SYNCED',
      category: 'vendors',
      path: `/vendeurs/${storeId}`,
      storeId,
      resource: 'vendor_stripe_connect',
      resourceId: ownerId,
      metadata: {
        storeName: String(doc.name ?? ''),
        stripeAccountId: connectStatus.accountId,
        onboardingComplete: connectStatus.onboardingComplete,
        connectStatus: connectStatus.status,
      },
    });

    this._wsInboxNotify.notifyUserInboxRefresh(ownerId);

    return this._reloadAdminVendorRow(storeId);
  }

  async listStripeResetArchiveBatchesForAdmin(
    admin: UserModel,
    options?: { limit?: number; skip?: number; storeId?: string },
  ): Promise<{
    batches: Array<{
      resetBatchId: string;
      storeId: string;
      storeName: string;
      stripeConnectAccountId: string;
      archivedByAdminEmail: string;
      orderCount: number;
      archivedAt: string;
    }>;
    total: number;
  }> {
    await this._assertAdminFinancesView(admin);

    const limit = Math.min(Math.max(options?.limit ?? 50, 1), 200);
    const skip = Math.max(options?.skip ?? 0, 0);
    const match: Record<string, unknown> = {};
    if (options?.storeId && Types.ObjectId.isValid(options.storeId)) {
      match.storeId = new Types.ObjectId(options.storeId);
    }

    const grouped = await this._stripeResetArchiveModel
      .aggregate<{
        _id: string;
        resetBatchId: string;
        storeId: Types.ObjectId;
        stripeConnectAccountId: string;
        archivedByAdminEmail: string;
        orderCount: number;
        archivedAt: Date;
      }>([
        { $match: match },
        {
          $group: {
            _id: '$resetBatchId',
            resetBatchId: { $first: '$resetBatchId' },
            storeId: { $first: '$storeId' },
            stripeConnectAccountId: { $first: '$stripeConnectAccountId' },
            archivedByAdminEmail: { $first: '$archivedByAdminEmail' },
            orderCount: { $sum: 1 },
            archivedAt: { $min: '$createdAt' },
          },
        },
        { $sort: { archivedAt: -1 } },
      ])
      .exec();

    const total = grouped.length;
    const page = grouped.slice(skip, skip + limit);
    const storeIds = [
      ...new Set(page.map((row) => String(row.storeId))),
    ].filter((id) => Types.ObjectId.isValid(id));
    const stores = storeIds.length
      ? await this._storeModel
          .find({ _id: { $in: storeIds } })
          .select('_id name')
          .lean()
          .exec()
      : [];
    const storeNameById = new Map(
      stores.map((s) => [String(s._id), String(s.name ?? '')]),
    );

    return {
      batches: page.map((row) => ({
        resetBatchId: row.resetBatchId,
        storeId: String(row.storeId),
        storeName: storeNameById.get(String(row.storeId)) ?? '—',
        stripeConnectAccountId: row.stripeConnectAccountId,
        archivedByAdminEmail: row.archivedByAdminEmail || '—',
        orderCount: row.orderCount,
        archivedAt: row.archivedAt?.toISOString?.() ?? new Date().toISOString(),
      })),
      total,
    };
  }

  async getStripeResetArchiveBatchForAdmin(
    admin: UserModel,
    resetBatchId: string,
  ): Promise<{
    batch: {
      resetBatchId: string;
      storeId: string;
      storeName: string;
      stripeConnectAccountId: string;
      archivedByAdminEmail: string;
      orderCount: number;
      archivedAt: string;
    };
    orders: Array<{
      id: string;
      orderId: string;
      orderStatus: string;
      archivedAt: string;
      orderTotal: number | null;
      orderCurrency: string | null;
      customerEmail: string | null;
      stripeTransferId: string | null;
    }>;
  }> {
    await this._assertAdminFinancesView(admin);

    const batchId = String(resetBatchId ?? '').trim();
    if (!batchId) {
      throw new BadRequestException('reset_batch_id_required');
    }

    const rows = await this._stripeResetArchiveModel
      .find({ resetBatchId: batchId })
      .sort({ createdAt: -1 })
      .lean()
      .exec();
    if (!rows.length) {
      throw new NotFoundException('stripe_reset_archive_batch_not_found');
    }

    const first = rows[0]!;
    const store = await this._storeModel
      .findById(first.storeId)
      .select('_id name')
      .lean()
      .exec();

    const orders = rows.map((row) => {
      const snap = (row.orderSnapshot ?? {}) as Record<string, unknown>;
      const totalRaw = snap.totalPrice ?? snap.total_price;
      const total =
        typeof totalRaw === 'number' && Number.isFinite(totalRaw)
          ? totalRaw
          : null;
      const currencyRaw = snap.currency;
      const currency =
        typeof currencyRaw === 'string' && currencyRaw.trim()
          ? currencyRaw.trim().toUpperCase()
          : null;
      const userRaw = snap.user;
      let customerEmail: string | null = null;
      if (userRaw && typeof userRaw === 'object') {
        const email = (userRaw as Record<string, unknown>).email;
        if (typeof email === 'string' && email.trim()) {
          customerEmail = email.trim();
        }
      }
      const transferRaw =
        snap.stripeTransferId ?? snap.stripe_transfer_id ?? null;
      const typed = row as unknown as { _id?: { toString(): string }; createdAt?: Date };
      return {
        id: typed._id?.toString?.() ?? '',
        orderId: String(row.orderId),
        orderStatus: String(row.orderStatus ?? ''),
        archivedAt: typed.createdAt?.toISOString?.() ?? new Date().toISOString(),
        orderTotal: total,
        orderCurrency: currency,
        customerEmail,
        stripeTransferId:
          typeof transferRaw === 'string' && transferRaw.trim()
            ? transferRaw.trim()
            : null,
      };
    });

    const archivedAt = rows.reduce((min, row) => {
      const typed = row as unknown as { createdAt?: Date };
      const ts = typed.createdAt?.getTime?.() ?? Date.now();
      return Math.min(min, ts);
    }, Date.now());

    return {
      batch: {
        resetBatchId: batchId,
        storeId: String(first.storeId),
        storeName: String(store?.name ?? '—'),
        stripeConnectAccountId: String(first.stripeConnectAccountId ?? ''),
        archivedByAdminEmail: String(first.archivedByAdminEmail ?? '—'),
        orderCount: rows.length,
        archivedAt: new Date(archivedAt).toISOString(),
      },
      orders,
    };
  }

  /** Supprime une boutique (admin) pour permettre au vendeur de recommencer sa fiche. */
  /**
   * Mode support : jeton one-shot pour ouvrir le portail business
   * en session du propriétaire de la boutique (sans écraser la session admin).
   */
  async startVendorStoreImpersonationForAdmin(
    storeId: string,
    admin: UserModel,
  ): Promise<{
    exchangeUrl: string;
    storeId: string;
    storeName: string;
    ownerFullName: string;
    expiresInSec: number;
  }> {
    await this._assertAdminVendorPermission(admin);
    if (!Types.ObjectId.isValid(storeId)) {
      throw new NotFoundException('store_not_found');
    }
    const doc = await this._storeModel
      .findById(storeId)
      .select('_id name status owner')
      .exec();
    if (!doc) {
      throw new NotFoundException('store_not_found');
    }
    // Défaut plan : uniquement boutiques ACTIVE (support ops sur vendeurs live).
    if (doc.status !== StoreStatusEnum.ACTIVE) {
      throw new BadRequestException('store_impersonation_requires_active');
    }
    const ownerOid = (() => {
      const o = doc.owner as unknown;
      if (o && typeof o === 'object' && '_id' in o) {
        return String((o as { _id: { toString(): string } })._id);
      }
      if (
        o != null &&
        typeof (o as { toString?: () => string }).toString === 'function'
      ) {
        return String(o);
      }
      return '';
    })();
    if (!ownerOid || !Types.ObjectId.isValid(ownerOid)) {
      throw new BadRequestException('store_owner_missing');
    }
    const owner = await this._userModel
      .findById(ownerOid)
      .select('_id type fullName')
      .lean()
      .exec();
    if (!owner) {
      throw new BadRequestException('store_owner_missing');
    }
    if (owner.type !== UserTypeEnum.VENDOR) {
      throw new BadRequestException('store_owner_not_vendor');
    }

    const storeName = String(doc.name ?? '').trim() || 'Boutique';
    const ownerFullName =
      String(owner.fullName ?? '').trim() || 'Propriétaire';
    const { token, expiresInSec } =
      await this._authService.issueImpersonationLinkToken({
        adminUserId: String(admin._id),
        ownerUserId: ownerOid,
        storeId: String(doc._id),
        storeName,
        ownerFullName,
      });

    const portalBase = resolvePortalAppBaseUrl({
      getEnv: (key) => this._configService.get<string>(key),
      audience: 'business',
      localhostFallback: 'http://localhost:3000',
    });
    const exchangeUrl = buildImpersonationExchangeUrl(portalBase, token);

    this._dashboardAudit.recordPlatformEvent(admin, {
      action: 'ADMIN_STORE_IMPERSONATE_START',
      category: 'vendors',
      path: `/vendeurs/${storeId}`,
      storeId: String(doc._id),
      resource: 'vendor_store',
      resourceId: String(doc._id),
      metadata: {
        storeName,
        ownerUserId: ownerOid,
        ownerFullName,
        expiresInSec,
      },
    });

    return {
      exchangeUrl,
      storeId: String(doc._id),
      storeName,
      ownerFullName,
      expiresInSec,
    };
  }

  async deleteVendorStoreForAdmin(storeId: string, admin: UserModel) {
    if (admin.type !== UserTypeEnum.ADMIN) {
      throw new ForbiddenException('admin_only');
    }
    const doc = await this._storeModel
      .findById(storeId)
      .select('_id name status owner address profileImage')
      .exec();
    if (!doc) {
      throw new NotFoundException('store_not_found');
    }

    const openOrders = await this._orderModel
      .countDocuments({
        store: doc._id,
        status: {
          $in: [
            OrderStatusEnum.PAIED,
            OrderStatusEnum.APPROVED,
            OrderStatusEnum.SHIPPED,
          ],
        },
      })
      .exec();
    if (openOrders > 0) {
      throw new ConflictException('store_delete_has_open_orders');
    }

    const ownerId =
      doc.owner != null &&
      typeof (doc.owner as { toString?: () => string }).toString === 'function'
        ? (doc.owner as { toString: () => string }).toString()
        : '';
    const addressId =
      doc.address != null &&
      typeof (doc.address as { toString?: () => string }).toString ===
        'function'
        ? (doc.address as { toString: () => string }).toString()
        : '';
    const imageUrl =
      typeof doc.profileImage === 'string' ? doc.profileImage : '';
    const previousStatus = String(doc.status ?? '');
    const storeName = String(doc.name ?? '');

    await this._storeModel.deleteOne({ _id: doc._id }).exec();
    if (ownerId) {
      await this._userModel
        .updateOne({ _id: ownerId }, { $pull: { stores: doc._id } })
        .exec();
    }
    if (addressId) {
      await this._addressModel.deleteOne({ _id: addressId }).exec();
    }
    if (imageUrl.startsWith('http')) {
      await this._mediasService.delete(imageUrl).catch(() => undefined);
    }

    this._dashboardAudit.recordPlatformEvent(admin, {
      action: 'ADMIN_VENDOR_STORE_DELETED',
      category: 'vendors',
      path: `/vendeurs/${storeId}`,
      storeId,
      resource: 'vendor_store',
      resourceId: storeId,
      metadata: {
        storeName,
        previousStatus,
      },
    });

    return { ok: true, storeId: String(doc._id) };
  }

  private async _sendVendorStoreStatusUpdatedEmail(
    ownerId: string,
    store: StoreModel,
    status: StoreStatusEnum.ACTIVE | StoreStatusEnum.INACTIVE,
  ): Promise<void> {
    const owner = await this._userModel
      .findById(ownerId)
      .select('fullName email')
      .lean()
      .exec();
    const emailTo = String(owner?.email ?? '')
      .trim()
      .toLowerCase();
    if (!emailTo) return;
    const ownerName = String(owner?.fullName ?? '').trim();
    const appName =
      this._configService.get<string>('APP_NAME') ?? 'Wise Eat';
    const statusLabel = status === StoreStatusEnum.ACTIVE ? 'Actif' : 'Inactif';
    const safeStore = this._escapeHtml(
      String(store.name ?? 'Votre restaurant'),
    );
    const safeOwner = this._escapeHtml(ownerName || 'restaurant');
    const safeStatus = this._escapeHtml(statusLabel);
    const statusHint =
      status === StoreStatusEnum.ACTIVE
        ? 'Votre boutique est maintenant active et peut recevoir des commandes.'
        : "Votre boutique est actuellement inactive. Si besoin, contactez l'équipe support pour plus d'informations.";
    const html = [
      this._emailTpl.heading('Statut de votre restaurant'),
      this._emailTpl.paragraph(`Bonjour <strong>${safeOwner}</strong>,`),
      this._emailTpl.paragraph(
        `Le statut de votre restaurant <strong>${safeStore}</strong> a été mis à jour par l'équipe <strong>${this._escapeHtml(appName)}</strong>.`,
      ),
      this._emailTpl.infoPanel(
        `${this._emailTpl.paragraph(`Nouveau statut : <strong>${safeStatus}</strong>`)}${this._emailTpl.muted(statusHint)}`,
      ),
    ].join('\n');
    const text = [
      `Bonjour ${ownerName || 'restaurant'},`,
      ``,
      `Le statut de votre restaurant "${String(
        store.name ?? 'Restaurant',
      )}" a ete mis a jour par l'equipe ${appName}.`,
      `Nouveau statut : ${statusLabel}.`,
      ``,
      status === StoreStatusEnum.ACTIVE
        ? 'Votre boutique est maintenant active et peut recevoir des commandes.'
        : "Votre boutique est actuellement inactive. Si besoin, contactez l'equipe support pour plus d'informations.",
    ].join('\n');
    await this._mailerService.sendSimple({
      to: emailTo,
      toName: ownerName || undefined,
      subject: `${appName} — Statut de votre restaurant mis a jour`,
      html,
      text,
    });
  }

  private _escapeHtml(s: string): string {
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /** URL page d’inscription avec rôle restaurant (voir `DASHBOARD_BASE_URL` ou `VENDOR_SIGNUP_URL`). */
  private _buildVendorSignupUrl(): string {
    const explicit =
      this._configService.get<string>('VENDOR_SIGNUP_URL')?.trim() ||
      this._configService.get<string>('DASHBOARD_VENDOR_SIGNUP_URL')?.trim();
    if (explicit) {
      return explicit.replace(/\/+$/, '');
    }
    const base =
      this._configService.get<string>('DASHBOARD_BASE_URL')?.trim() ||
      this._configService.get<string>('FRONTEND_URL')?.trim() ||
      this._configService.get<string>('CLIENT_APP_URL')?.trim();
    if (!base) {
      throw new BadRequestException('signup_link_not_configured');
    }
    const b = base.replace(/\/+$/, '');
    const url = new URL(`${b}/signup`);
    url.searchParams.set('role', 'restaurant');
    return url.toString();
  }

  /**
   * Envoie un courriel d’invitation avec le lien d’inscription restaurant (admin uniquement).
   */
  async sendVendorInvitationEmail(
    admin: UserModel,
    dto: VendorInvitationDto,
  ): Promise<{ ok: true }> {
    if (admin.type !== UserTypeEnum.ADMIN) {
      throw new ForbiddenException('admin_only');
    }
    const signupUrl = this._buildVendorSignupUrl();
    const appName =
      this._configService.get<string>('APP_NAME') ?? 'Wise Eat';
    const nom = dto.nom.trim();
    const prenom = dto.prenom.trim();
    const phone = dto.phoneNumber.trim();
    const emailTo = dto.email.trim().toLowerCase();
    const recipientName = `${prenom} ${nom}`.trim();

    const safe = {
      prenom: this._escapeHtml(prenom),
      nom: this._escapeHtml(nom),
      phone: this._escapeHtml(phone),
      email: this._escapeHtml(emailTo),
      app: this._escapeHtml(appName),
    };

    const subject = `${appName} — Inscription restaurant`;

    const html = [
      this._emailTpl.heading('Invitation restaurant'),
      this._emailTpl.paragraph(
        `Bonjour <strong>${safe.prenom} ${safe.nom}</strong>,`,
      ),
      this._emailTpl.paragraph(
        `Vous avez été invité·e à créer un compte <strong>restaurant</strong> sur <strong>${safe.app}</strong>.`,
      ),
      this._emailTpl.paragraph(
        'Cliquez sur le bouton ci-dessous pour commencer votre inscription :',
      ),
      this._emailTpl.button('Créer mon compte restaurant', signupUrl),
      this._emailTpl.muted(
        `Lien direct : <span style="word-break:break-all;">${this._escapeHtml(signupUrl)}</span>`,
      ),
      this._emailTpl.divider(),
      this._emailTpl.keyValues([
        { label: 'Téléphone', value: safe.phone },
        { label: 'Courriel', value: safe.email },
      ]),
    ].join('\n');

    const text = [
      `Bonjour ${prenom} ${nom},`,
      ``,
      `Vous avez été invité·e à créer un compte restaurant sur ${appName}.`,
      `Lien d'inscription : ${signupUrl}`,
      ``,
      `Coordonnées communiquées :`,
      `Téléphone : ${phone}`,
      `Courriel : ${emailTo}`,
    ].join('\n');

    await this._mailerService.sendSimple({
      to: emailTo,
      toName: recipientName,
      subject,
      html,
      text,
    });

    return { ok: true };
  }
}
