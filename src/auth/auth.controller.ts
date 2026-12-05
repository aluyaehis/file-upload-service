import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { CurrentUser, Public, TokenService } from '@nestjs/authentication';
import type { AuthUser } from './auth-user.js';
import { registerSchema, signInSchema, type Register, type SignIn } from './auth.schemas.js';
import { CredentialsService } from './credentials.service.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
  ) {}

  @Public()
  @Post('register')
  register(@Body({ schema: registerSchema }) body: Register): Promise<AuthUser> {
    return this.credentials.register(body.email, body.password);
  }

  @Public()
  @Post('token')
  @HttpCode(200) // creates nothing
  async token(@Body({ schema: signInSchema }) body: SignIn) {
    const user = await this.credentials.verify(body.email, body.password);
    // Same answer for an unknown email and a wrong password.
    if (!user) throw new UnauthorizedException('Invalid email or password');
    return this.tokens.issue(String(user.id), { method: 'password' }); // { accessToken, expiresIn }
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser): AuthUser {
    return user;
  }
}
