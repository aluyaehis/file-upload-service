import { Module } from '@nestjs/common';
import { AuthenticationModule } from '@nestjs/authentication';
import { authConfig } from '../config/config.js';
import './auth-user.js';
import { AuthController } from './auth.controller.js';
import { CredentialsService } from './credentials.service.js';
import { JwtAuth } from './jwt-auth.provider.js';
import { UsersRepository } from './users.repository.js';

/**
 * Puts every route behind a bearer token (a global guard); `@Public()` opens one.
 * Clients get a token from POST /auth/token and sign in again when it expires.
 */
@Module({
  imports: [
    AuthenticationModule.forRootAsync({
      useFactory: () => ({
        accessToken: { key: authConfig().JWT_SECRET, ttl: '1h' },
        // No refresh tokens: they'd need a database-backed store before production.
        refreshToken: false,
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [UsersRepository, CredentialsService, JwtAuth],
})
export class AuthModule {}
