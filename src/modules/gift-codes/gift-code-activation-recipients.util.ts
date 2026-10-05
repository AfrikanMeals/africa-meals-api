import { UserTypeEnum } from '@schemas/user.schema';

/**
 * Destinataires fan-out à l’activation d’un gift code.
 * « Tout le monde » = tous les types compte hors ADMIN (campagnes, elles, filtrent).
 */
export const GIFT_CODE_ACTIVATION_RECIPIENT_TYPES: readonly UserTypeEnum[] = [
  UserTypeEnum.USER,
  UserTypeEnum.PARTNER,
  UserTypeEnum.VENDOR,
  UserTypeEnum.DELIVERY,
];

/** Filtre Mongo `type: { $in: … }` pour la notification d’activation. */
export function giftCodeActivationRecipientTypeFilter(): {
  type: { $in: UserTypeEnum[] };
} {
  return { type: { $in: [...GIFT_CODE_ACTIVATION_RECIPIENT_TYPES] } };
}
