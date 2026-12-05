/** The signed-in user, as @CurrentUser() and AuthenticationContext give it. Never holds the hash. */
export interface AuthUser {
  id: number;
  email: string;
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
    refreshTokens: false; // matches `refreshToken: false` in AuthModule: access tokens only
  }
}
