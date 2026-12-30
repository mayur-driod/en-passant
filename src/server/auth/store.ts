import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Adapter, AdapterAccount, AdapterUser, VerificationToken } from 'next-auth/adapters';
import { z } from 'zod';

const USERNAME_PATTERN = /^[a-z0-9][a-z0-9_-]{2,23}$/;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;

export const registerUserSchema = z.object({
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(USERNAME_PATTERN, 'Username must be 3–24 characters using letters, numbers, underscores or hyphens.'),
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .max(128, 'Password must be at most 128 characters.'),
});
export type RegisterUserInput = z.infer<typeof registerUserSchema>;

export const credentialLoginSchema = z.object({
  identifier: z.string().trim().min(1, 'Enter your email or username.').max(254),
  password: z.string().min(1, 'Enter your password.').max(128),
});
export type CredentialLoginInput = z.infer<typeof credentialLoginSchema>;

export interface StoredUser {
  id: string;
  name: string | null;
  email: string;
  emailVerified: number | null;
  image: string | null;
  username: string | null;
  passwordHash: string | null;
  createdAt: number;
  updatedAt: number;
}

const storedAccountSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  type: z.enum(['oauth', 'oidc', 'email', 'webauthn']),
  provider: z.string().min(1),
  providerAccountId: z.string().min(1),
  refresh_token: z.string().optional(),
  access_token: z.string().optional(),
  expires_at: z.number().optional(),
  token_type: z.string().optional(),
  scope: z.string().optional(),
  id_token: z.string().optional(),
  session_state: z.string().optional(),
});
export type StoredAccount = z.infer<typeof storedAccountSchema>;

interface StoredVerificationToken {
  identifier: string;
  tokenHash: string;
  expiresAt: number;
}

interface AuthState {
  schemaVersion: 1;
  users: Record<string, StoredUser>;
  accounts: Record<string, StoredAccount>;
  verificationTokens: StoredVerificationToken[];
}

export interface PublicUser {
  id: string;
  name: string | null;
  email: string;
  username: string | null;
  image: string | null;
  emailVerified: boolean;
  hasPassword: boolean;
}

export class AuthStoreError extends Error {
  code: 'EMAIL_TAKEN' | 'USERNAME_TAKEN' | 'EMAIL_REQUIRED';
  constructor(code: AuthStoreError['code'], message: string) {
    super(message);
    this.name = 'AuthStoreError';
    this.code = code;
  }
}

function emptyAuthState(): AuthState {
  return { schemaVersion: 1, users: {}, accounts: {}, verificationTokens: [] };
}

export function normalizeEmailExport(email: string): string {
  return email.trim().toLowerCase();
}

function normalizeEmail(email: string): string {
  return normalizeEmailExport(email);
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    username: user.username,
    image: user.image,
    emailVerified: user.emailVerified !== null,
    hasPassword: Boolean(user.passwordHash),
  };
}

function toAdapterUser(user: StoredUser): AdapterUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified !== null ? new Date(user.emailVerified) : null,
    image: user.image,
  };
}

/** Hash a password with scrypt and a random 16-byte salt. Never stores plaintext. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: 64 * 1024 * 1024,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false;
  // Refuse corrupted or hostile parameters instead of allocating unbounded memory.
  if (n < 1024 || n > 262144 || r < 1 || r > 32 || p < 1 || p > 16) return false;
  const salt = Buffer.from(parts[4], 'hex');
  const expected = Buffer.from(parts[5], 'hex');
  if (salt.length === 0 || expected.length === 0) return false;
  try {
    const actual = scryptSync(password, salt, expected.length, {
      N: n,
      r,
      p,
      maxmem: 128 * 1024 * 1024,
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export class JsonAuthStore {
  private readonly dataFile: string | null;
  private readonly now: () => number;
  private state: AuthState;

  constructor(options: { dataFile?: string | null; now?: () => number } = {}) {
    this.dataFile = options.dataFile ?? null;
    this.now = options.now ?? (() => Date.now());
    this.state = this.load();
  }

  private load(): AuthState {
    if (!this.dataFile || !existsSync(/*turbopackIgnore: true*/ this.dataFile)) return emptyAuthState();
    try {
      const parsed = JSON.parse(readFileSync(this.dataFile, 'utf8')) as Partial<AuthState>;
      return {
        schemaVersion: 1,
        users: parsed.users && typeof parsed.users === 'object' ? parsed.users : {},
        accounts: parsed.accounts && typeof parsed.accounts === 'object' ? parsed.accounts : {},
        verificationTokens: Array.isArray(parsed.verificationTokens) ? parsed.verificationTokens : [],
      };
    } catch {
      return emptyAuthState();
    }
  }

  private save(): void {
    if (!this.dataFile) return;
    const dir = dirname(this.dataFile);
    if (!existsSync(/*turbopackIgnore: true*/ dir)) mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
    const tmp = `${this.dataFile}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.state), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, this.dataFile);
  }

  private findUserByEmail(email: string): StoredUser | null {
    const normalized = normalizeEmail(email);
    return Object.values(this.state.users).find((user) => normalizeEmail(user.email) === normalized) ?? null;
  }

  private findUserByUsername(username: string): StoredUser | null {
    const normalized = username.trim().toLowerCase();
    return Object.values(this.state.users).find((user) => user.username?.toLowerCase() === normalized) ?? null;
  }

  getUserById(id: string): StoredUser | null {
    return this.state.users[id] ?? null;
  }

  getPublicUserById(id: string): PublicUser | null {
    const user = this.getUserById(id);
    return user ? toPublicUser(user) : null;
  }

  getPublicUserByEmail(email: string): PublicUser | null {
    const user = this.findUserByEmail(email);
    return user ? toPublicUser(user) : null;
  }

  /** Create an email/username account. Throws AuthStoreError with a stable code on conflicts. */
  registerUser(raw: RegisterUserInput): PublicUser {
    const input = registerUserSchema.parse(raw);
    if (this.findUserByEmail(input.email)) {
      throw new AuthStoreError('EMAIL_TAKEN', 'An account with that email already exists.');
    }
    if (this.findUserByUsername(input.username)) {
      throw new AuthStoreError('USERNAME_TAKEN', 'That username is already taken.');
    }
    const now = this.now();
    const user: StoredUser = {
      id: randomUUID(),
      name: input.username,
      email: input.email,
      emailVerified: null,
      image: null,
      username: input.username,
      passwordHash: hashPassword(input.password),
      createdAt: now,
      updatedAt: now,
    };
    this.state.users[user.id] = user;
    this.save();
    return toPublicUser(user);
  }

  /** Verify an email/username + password login. Returns a public user or null. */
  verifyCredentials(raw: CredentialLoginInput): PublicUser | null {
    const parsed = credentialLoginSchema.safeParse(raw);
    if (!parsed.success) return null;
    const identifier = parsed.data.identifier.trim();
    const user = identifier.includes('@')
      ? this.findUserByEmail(identifier)
      : this.findUserByUsername(identifier);
    if (!user?.passwordHash) return null;
    if (!verifyPassword(parsed.data.password, user.passwordHash)) return null;
    return toPublicUser(user);
  }

  listUsers(): PublicUser[] {
    return Object.values(this.state.users).map(toPublicUser);
  }

  get adapter(): Adapter {
    return {
      createUser: async (rawUser) => {
        const email = rawUser.email ? normalizeEmail(rawUser.email) : '';
        if (!email) throw new AuthStoreError('EMAIL_REQUIRED', 'An email address is required to create an account.');
        const existing = this.findUserByEmail(email);
        if (existing) return toAdapterUser(existing);
        const now = this.now();
        const user: StoredUser = {
          id: randomUUID(),
          name: rawUser.name ?? null,
          email,
          emailVerified: rawUser.emailVerified ? rawUser.emailVerified.getTime() : null,
          image: rawUser.image ?? null,
          username: null,
          passwordHash: null,
          createdAt: now,
          updatedAt: now,
        };
        this.state.users[user.id] = user;
        this.save();
        return toAdapterUser(user);
      },
      getUser: async (id) => {
        const user = this.getUserById(id);
        return user ? toAdapterUser(user) : null;
      },
      getUserByEmail: async (email) => {
        const user = this.findUserByEmail(email);
        return user ? toAdapterUser(user) : null;
      },
      getUserByAccount: async ({ provider, providerAccountId }) => {
        const account = this.state.accounts[`${provider}:${providerAccountId}`];
        if (!account) return null;
        const user = this.getUserById(account.userId);
        return user ? toAdapterUser(user) : null;
      },
      updateUser: async (patch) => {
        const existing = this.getUserById(patch.id);
        if (!existing) throw new Error('User not found');
        const updated: StoredUser = {
          ...existing,
          name: patch.name !== undefined ? patch.name : existing.name,
          email: patch.email !== undefined ? normalizeEmail(patch.email) : existing.email,
          emailVerified:
            patch.emailVerified !== undefined
              ? patch.emailVerified
                ? patch.emailVerified.getTime()
                : null
              : existing.emailVerified,
          image: patch.image !== undefined ? patch.image : existing.image,
          updatedAt: this.now(),
        };
        this.state.users[updated.id] = updated;
        this.save();
        return toAdapterUser(updated);
      },
      deleteUser: async (userId) => {
        const existing = this.state.users[userId];
        if (!existing) return null;
        delete this.state.users[userId];
        for (const [key, account] of Object.entries(this.state.accounts)) {
          if (account.userId === userId) delete this.state.accounts[key];
        }
        this.save();
        return toAdapterUser(existing);
      },
      linkAccount: async (rawAccount) => {
        const parsed = storedAccountSchema.parse({
          id: randomUUID(),
          userId: rawAccount.userId,
          type: rawAccount.type,
          provider: rawAccount.provider,
          providerAccountId: rawAccount.providerAccountId,
          refresh_token: rawAccount.refresh_token ?? undefined,
          access_token: rawAccount.access_token ?? undefined,
          expires_at: rawAccount.expires_at ?? undefined,
          token_type: rawAccount.token_type ?? undefined,
          scope: rawAccount.scope ?? undefined,
          id_token: rawAccount.id_token ?? undefined,
          session_state: rawAccount.session_state ?? undefined,
        });
        this.state.accounts[`${parsed.provider}:${parsed.providerAccountId}`] = parsed;
        this.save();
        return parsed as AdapterAccount;
      },
      unlinkAccount: async ({ provider, providerAccountId }) => {
        const key = `${provider}:${providerAccountId}`;
        const existing = this.state.accounts[key];
        if (!existing) return undefined;
        delete this.state.accounts[key];
        this.save();
        return existing as AdapterAccount;
      },
      createVerificationToken: async (token: VerificationToken) => {
        const record: StoredVerificationToken = {
          identifier: normalizeEmail(token.identifier),
          tokenHash: hashToken(token.token),
          expiresAt: token.expires.getTime(),
        };
        this.state.verificationTokens = this.state.verificationTokens.filter(
          (entry) => entry.identifier !== record.identifier || entry.tokenHash !== record.tokenHash,
        );
        this.state.verificationTokens.push(record);
        // Keep only tokens that are not long expired and cap total growth.
        const cutoff = this.now() - 24 * 60 * 60 * 1000;
        this.state.verificationTokens = this.state.verificationTokens
          .filter((entry) => entry.expiresAt >= cutoff)
          .slice(-200);
        this.save();
        return token;
      },
      useVerificationToken: async ({ identifier, token }) => {
        const normalized = normalizeEmail(identifier);
        const tokenHash = hashToken(token);
        const index = this.state.verificationTokens.findIndex(
          (entry) => entry.identifier === normalized && entry.tokenHash === tokenHash,
        );
        if (index === -1) return null;
        const [found] = this.state.verificationTokens.splice(index, 1);
        this.save();
        return {
          identifier: found.identifier,
          token: found.tokenHash,
          expires: new Date(found.expiresAt),
        };
      },
    };
  }

  /** Test/maintenance helper: inspect stored verification tokens without exposing raw tokens. */
  verificationTokenCount(): number {
    return this.state.verificationTokens.length;
  }

  /** Confirm the store never persists a raw credential or email token. */
  serializedSnapshot(): string {
    return JSON.stringify(this.state);
  }
}

export function createAuthStore(options: { dataFile?: string | null; now?: () => number } = {}): JsonAuthStore {
  return new JsonAuthStore(options);
}
