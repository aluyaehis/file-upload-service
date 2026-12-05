import { z } from 'zod';

const email = z.string().trim().toLowerCase().pipe(z.email().max(254));

export const registerSchema = z.object({
  email,
  // Strength rules apply at sign-up only, so passwords set under older rules still sign in.
  password: z.string().min(8).max(256),
});
export type Register = z.infer<typeof registerSchema>;

export const signInSchema = z.object({
  email,
  password: z.string().min(1).max(256),
});
export type SignIn = z.infer<typeof signInSchema>;
