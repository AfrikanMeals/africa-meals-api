import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional } from 'class-validator';

/**
 * Corps optionnel du lien d’onboarding Connect.
 * `businessType` n’est appliqué qu’à la **création** du compte Express
 * (Stripe ne permet pas de changer `business_type` ensuite). Défaut serveur : company.
 */
export class StripeConnectOnboardingDto {
  @ApiPropertyOptional({
    enum: ['company', 'individual'],
    description:
      'Type d’entité Stripe Express — Entreprise (company) ou Particulier (individual). Défaut company.',
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === '' || value === null || value === undefined
      ? undefined
      : String(value).trim().toLowerCase(),
  )
  @IsIn(['company', 'individual'])
  businessType?: 'company' | 'individual';
}
