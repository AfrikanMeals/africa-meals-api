import { UserTypeEnum } from '@schemas/user.schema';
import {
  GIFT_CODE_ACTIVATION_RECIPIENT_TYPES,
  giftCodeActivationRecipientTypeFilter,
} from './gift-code-activation-recipients.util';

describe('gift-code-activation-recipients.util', () => {
  it('inclut USER et PARTNER (et vendeur / livreur), exclut ADMIN', () => {
    expect(GIFT_CODE_ACTIVATION_RECIPIENT_TYPES).toEqual([
      UserTypeEnum.USER,
      UserTypeEnum.PARTNER,
      UserTypeEnum.VENDOR,
      UserTypeEnum.DELIVERY,
    ]);
    expect(GIFT_CODE_ACTIVATION_RECIPIENT_TYPES).not.toContain(
      UserTypeEnum.ADMIN,
    );
  });

  it('produit le filtre Mongo $in', () => {
    expect(giftCodeActivationRecipientTypeFilter()).toEqual({
      type: {
        $in: [
          UserTypeEnum.USER,
          UserTypeEnum.PARTNER,
          UserTypeEnum.VENDOR,
          UserTypeEnum.DELIVERY,
        ],
      },
    });
  });
});
