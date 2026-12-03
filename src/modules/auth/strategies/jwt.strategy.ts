import { AuthService } from '@modules/auth/auth.service';
import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';

/** Métadonnées support attachées au user JWT (non persistées DB). */
export type JwtImpersonationMeta = {
  impersonatorId: string;
  storeId: string;
};

export const JWT_IMPERSONATION_KEY = 'impersonation' as const;

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    //@InjectModel(UserModel.name) private readonly _usersModel: Model<UserModel>,
    @Inject(AuthService) private readonly _authService: AuthService,
    @Inject(ConfigService) private readonly _configService: ConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secret: _configService.get<string>('JWT_SECRET'),
      secretOrKey: _configService.get<string>('JWT_SECRET'),
    });
  }

  async validate(payload: {
    sub?: string;
    typ?: string;
    imp?: boolean;
    impersonatorId?: string;
    impStoreId?: string;
  }) {
    if (payload?.typ && payload.typ !== 'access') {
      throw new UnauthorizedException('invalid_access_token');
    }
    const user = await this._authService.findUserById(payload.sub ?? '');
    if (!user) {
      throw new UnauthorizedException();
    }

    // Session support : claims JWT → propriété runtime (bannière /auth/me).
    const impersonatorId = String(payload?.impersonatorId ?? '').trim();
    const storeId = String(payload?.impStoreId ?? '').trim();
    if (payload?.imp === true && impersonatorId && storeId) {
      Object.defineProperty(user, JWT_IMPERSONATION_KEY, {
        value: { impersonatorId, storeId } satisfies JwtImpersonationMeta,
        enumerable: false,
        configurable: true,
      });
    }

    return user;
  }
}
