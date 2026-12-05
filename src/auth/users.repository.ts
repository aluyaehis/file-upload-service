import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import { isUniqueViolation, type Database } from '../db/database.js';
import { users } from '../db/schema.js';
import type { AuthUser } from './auth-user.js';

const publicColumns = { id: users.id, email: users.email };

/** The password hash stays in here: everything outside gets an AuthUser without it. */
@Injectable()
export class UsersRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async create(email: string, passwordHash: string): Promise<AuthUser> {
    try {
      const [user] = await this.db
        .insert(users)
        .values({ email, passwordHash })
        .returning(publicColumns);
      return user;
    } catch (error) {
      // Insert, then map the violation: a lookup first would let two sign-ups race.
      if (isUniqueViolation(error)) throw new ConflictException('Email already registered');
      throw error;
    }
  }

  async findById(id: number): Promise<AuthUser | null> {
    const [user] = await this.db.select(publicColumns).from(users).where(eq(users.id, id));
    return user ?? null;
  }

  async findCredentials(email: string): Promise<{ user: AuthUser; passwordHash: string } | null> {
    const [row] = await this.db
      .select({ ...publicColumns, passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.email, email));
    if (!row) return null;
    const { passwordHash, ...user } = row;
    return { user, passwordHash };
  }

  async updatePasswordHash(id: number, passwordHash: string): Promise<void> {
    await this.db.update(users).set({ passwordHash }).where(eq(users.id, id));
  }
}
