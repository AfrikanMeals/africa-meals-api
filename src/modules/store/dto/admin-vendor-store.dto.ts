import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { StoreStatusEnum } from '@schemas/store.schema';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { RegionTaxRuleDto } from '@modules/supported-countries/dto/region-taxes.dto';
import { CreateStoreDto } from './store.dto';
import { LOCATOR_EMBED_MAX_CHARS } from '../store-locator-embed.util';

/** Changement de statut boutique par un administrateur (approbation / suspension). */
export class AdminVendorStoreStatusDto {
  @ApiProperty({
    enum: [StoreStatusEnum.ACTIVE, StoreStatusEnum.INACTIVE],
    example: StoreStatusEnum.ACTIVE,
  })
  @IsIn([StoreStatusEnum.ACTIVE, StoreStatusEnum.INACTIVE])
  status: StoreStatusEnum.ACTIVE | StoreStatusEnum.INACTIVE;
}

/** Édition admin de la fiche onboarding d’une boutique vendeur. */
export class AdminPatchVendorStoreDto extends CreateStoreDto {
  @ApiPropertyOptional({
    description:
      'Devise boutique (ISO 4217). Admin : modifiable indépendamment du pays.',
    example: 'XAF',
  })
  @IsOptional()
  @IsString()
  @Transform(({ value }) =>
    value == null || value === ''
      ? undefined
      : String(value).trim().toUpperCase(),
  )
  @Matches(/^[A-Z]{3}$/, { message: 'invalid_currency' })
  currency?: string;

  @ApiPropertyOptional({
    description: 'Note interne visible par le vendeur dans son fil de dossier',
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  adminNote?: string;

  @ApiPropertyOptional({
    description: 'La boutique accepte les commandes clients.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  acceptsOrders?: boolean;

  /**
   * Force Ouvert/Fermé catalogue (bypass horaires) — sync `acceptsOrders`.
   * `open` | `closed` ; absent → dérivé de `acceptsOrders`.
   */
  @ApiPropertyOptional({
    description:
      'Override Ouvert/Fermé (catalogue client). Sync acceptsOrders. Absent → dérivé de acceptsOrders.',
    enum: ['open', 'closed'],
    example: 'open',
  })
  @IsOptional()
  @IsIn(['open', 'closed'])
  tradingOverride?: 'open' | 'closed';

  @ApiPropertyOptional({
    description:
      'Code Locator Plus Quick Builder (page HTML CONFIGURATION) ou iframe GCS / URL https. Vide = retirer le locator public.',
    example:
      '<iframe src="https://storage.googleapis.com/maps-solutions-xxx/locator-plus/abc/locator-plus.html" width="100%" height="100%" style="border:0;" loading="lazy"></iframe>',
  })
  @IsOptional()
  @IsString()
  @MaxLength(LOCATOR_EMBED_MAX_CHARS)
  locatorEmbedHtml?: string;
}

/** Remplacement des taxes boutique (admin) — liste vide = hériter région. */
export class AdminVendorStoreTaxesUpdateDto {
  @ApiProperty({
    description:
      'Règles taxe boutique. Non vide → remplace la région ; vide → hérite.',
    type: [RegionTaxRuleDto],
  })
  @IsArray()
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => RegionTaxRuleDto)
  taxes: RegionTaxRuleDto[];
}

/** Demande de corrections sur le dossier vendeur (statut REVISION). */
export class AdminVendorRequestRevisionDto {
  @ApiProperty({
    description: 'Message expliquant les corrections attendues',
    minLength: 10,
    maxLength: 2000,
  })
  @IsNotEmpty()
  @IsString()
  @MinLength(10)
  @MaxLength(2000)
  message: string;
}
