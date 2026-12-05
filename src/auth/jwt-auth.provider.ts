import { Injectable } from '@nestjs/common';
import { AuthenticationRegistry, JwtBearerProvider, type JwtClaims } from '@nestjs/authentication';
import type { AuthUser } from './auth-user.js';
import { UsersRepository } from './users.repository.js';

/** Accepts `Authorization: Bearer <access token>` issued by POST /auth/token. */
@Injectable()
export class JwtAuth extends JwtBearerProvider<AuthUser> {
  constructor(
    private readonly users: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super(); // verifies with AuthModule's accessToken options
    registry.registerProvider(this);
  }

  /** Loads the user on every request, so a deleted account stops working at once. */
  validate({ sub }: JwtClaims) {
    const id = Number(sub);
    return Number.isSafeInteger(id) && id > 0 ? this.users.findById(id) : null;
  }
}
