import { randomUUID } from 'node:crypto';
import type { Adapter, AdapterAccount, AdapterUser, VerificationToken } from 'next-auth/adapters';
import { getDbPool } from '@/server/db/pool';
import { ensureSchema } from '@/server/db/schema';
import {
  AuthStoreError,
  credentialLoginSchema,
  hashPassword,
  normalizeEmailExport,
  registerUserSchema,
  verifyPassword,
  type PublicUser,
  type StoredAccount,
  type StoredUser,
} from './store';

/** PostgreSQL-backed Auth.js store. Keeps the existing public interface so
 * NextAuth config and credentials provider require no code changes. */
export class PostgresAuthStore {
  private readonly now: () => number;

  constructor(options: { now?: () => number } = {}) {
    this.now = options.now ?? (() => Date.now());
  }

  private async ready() {
    const pool = getDbPool();
    await ensureSchema(pool);
    return pool;
  }

  private toPublicUser(user: StoredUser): PublicUser {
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

  private toAdapterUser(user: StoredUser): AdapterUser {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified !== null ? new Date(user.emailVerified) : null,
      image: user.image,
    };
  }

  private async findUserByEmail(email: string): Promise<StoredUser | null> {
    const pool = await this.ready();
    const normalized = normalizeEmailExport(email);
    const result = await pool.query('SELECT data FROM auth_users WHERE email = $1 LIMIT 1', [normalized]);
    return (result.rows[0]?.data as StoredUser | undefined) ?? null;
  }

  private async findUserByUsername(username: string): Promise<StoredUser | null> {
    const pool = await this.ready();
    const normalized = username.trim().toLowerCase();
    const result = await pool.query('SELECT data FROM auth_users WHERE username = $1 LIMIT 1', [normalized]);
    return (result.rows[0]?.data as StoredUser | undefined) ?? null;
  }

  async getUserById(id: string): Promise<StoredUser | null> {
    const pool = await this.ready();
    const result = await pool.query('SELECT data FROM auth_users WHERE id = $1 LIMIT 1', [id]);
    return (result.rows[0]?.data as StoredUser | undefined) ?? null;
  }

  async getPublicUserById(id: string): Promise<PublicUser | null> {
    const user = await this.getUserById(id);
    return user ? this.toPublicUser(user) : null;
  }

  async getPublicUserByEmail(email: string): Promise<PublicUser | null> {
    const user = await this.findUserByEmail(email);
    return user ? this.toPublicUser(user) : null;
  }

  async registerUser(raw: Parameters<typeof registerUserSchema.parse>[0]): Promise<PublicUser> {
    const input = registerUserSchema.parse(raw);
    const pool = await this.ready();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [input.email]);
      const existingEmail = await client.query('SELECT 1 FROM auth_users WHERE email = $1 LIMIT 1', [input.email]);
      if (existingEmail.rowCount) throw new AuthStoreError('EMAIL_TAKEN', 'An account with that email already exists.');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [input.username]);
      const existingUsername = await client.query('SELECT 1 FROM auth_users WHERE username = $1 LIMIT 1', [input.username]);
      if (existingUsername.rowCount) throw new AuthStoreError('USERNAME_TAKEN', 'That username is already taken.');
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
      await client.query(
        'INSERT INTO auth_users (id, email, username, data) VALUES ($1, $2, $3, $4)',
        [user.id, user.email, user.username, JSON.stringify(user)],
      );
      await client.query('COMMIT');
      return this.toPublicUser(user);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async verifyCredentials(raw: unknown): Promise<PublicUser | null> {
    const parsed = credentialLoginSchema.safeParse(raw);
    if (!parsed.success) return null;
    const identifier = parsed.data.identifier.trim();
    const user = identifier.includes('@')
      ? await this.findUserByEmail(identifier)
      : await this.findUserByUsername(identifier);
    if (!user?.passwordHash) return null;
    if (!verifyPassword(parsed.data.password, user.passwordHash)) return null;
    return this.toPublicUser(user);
  }

  async listUsers(): Promise<PublicUser[]> {
    const pool = await this.ready();
    const result = await pool.query('SELECT data FROM auth_users ORDER BY (data->>\'createdAt\') ASC');
    return (result.rows as { data: StoredUser }[]).map((row) => this.toPublicUser(row.data));
  }

  get adapter(): Adapter {
    return {
      createUser: async (rawUser) => {
        const email = rawUser.email ? normalizeEmailExport(rawUser.email) : '';
        if (!email) throw new AuthStoreError('EMAIL_REQUIRED', 'An email address is required to create an account.');
        const existing = await this.findUserByEmail(email);
        if (existing) return this.toAdapterUser(existing);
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
        const pool = await this.ready();
        await pool.query(
          'INSERT INTO auth_users (id, email, username, data) VALUES ($1, $2, NULL, $3) ON CONFLICT (email) DO NOTHING',
          [user.id, user.email, JSON.stringify(user)],
        );
        const found = await this.findUserByEmail(email);
        return this.toAdapterUser(found ?? user);
      },
      getUser: async (id) => {
        const user = await this.getUserById(id);
        return user ? this.toAdapterUser(user) : null;
      },
      getUserByEmail: async (email) => {
        const user = await this.findUserByEmail(email);
        return user ? this.toAdapterUser(user) : null;
      },
      getUserByAccount: async ({ provider, providerAccountId }) => {
        const pool = await this.ready();
        const key = `${provider}:${providerAccountId}`;
        const result = await pool.query('SELECT user_id FROM auth_accounts WHERE key = $1 LIMIT 1', [key]);
        const userId = result.rows[0]?.user_id as string | undefined;
        if (!userId) return null;
        const user = await this.getUserById(userId);
        return user ? this.toAdapterUser(user) : null;
      },
      updateUser: async (patch) => {
        const existing = await this.getUserById(patch.id);
        if (!existing) throw new Error('User not found');
        const updated: StoredUser = {
          ...existing,
          name: patch.name !== undefined ? patch.name : existing.name,
          email: patch.email !== undefined ? normalizeEmailExport(patch.email) : existing.email,
          emailVerified:
            patch.emailVerified !== undefined
              ? patch.emailVerified
                ? patch.emailVerified.getTime()
                : null
              : existing.emailVerified,
          image: patch.image !== undefined ? patch.image : existing.image,
          updatedAt: this.now(),
        };
        const pool = await this.ready();
        await pool.query(
          'UPDATE auth_users SET email = $1, username = $2, data = $3 WHERE id = $4',
          [updated.email, updated.username, JSON.stringify(updated), updated.id],
        );
        return this.toAdapterUser(updated);
      },
      deleteUser: async (userId) => {
        const pool = await this.ready();
        const existing = await this.getUserById(userId);
        if (!existing) return null;
        await pool.query('DELETE FROM auth_accounts WHERE user_id = $1', [userId]);
        await pool.query('DELETE FROM auth_users WHERE id = $1', [userId]);
        return this.toAdapterUser(existing);
      },
      linkAccount: async (rawAccount) => {
        const data: StoredAccount = {
          id: randomUUID(),
          userId: rawAccount.userId,
          type: rawAccount.type,
          provider: rawAccount.provider,
          providerAccountId: rawAccount.providerAccountId,
          refresh_token: rawAccount.refresh_token ?? undefined,
          access_token: rawAccount.access_token ?? undefined,
          expires_at: rawAccount.expires_at ?? undefined,
          token_type: rawAccount.token_type ?? undefined,
          scope: typeof rawAccount.scope === 'string' ? rawAccount.scope : undefined,
          id_token: rawAccount.id_token ?? undefined,
          session_state: typeof rawAccount.session_state === 'string' ? rawAccount.session_state : undefined,
        };
        const pool = await this.ready();
        const key = `${data.provider}:${data.providerAccountId}`;
        await pool.query(
          'INSERT INTO auth_accounts (key, user_id, data) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET user_id = EXCLUDED.user_id, data = EXCLUDED.data',
          [key, data.userId, JSON.stringify(data)],
        );
        return data as AdapterAccount;
      },
      unlinkAccount: async ({ provider, providerAccountId }) => {
        const pool = await this.ready();
        const key = `${provider}:${providerAccountId}`;
        const result = await pool.query('DELETE FROM auth_accounts WHERE key = $1 RETURNING data', [key]);
        return (result.rows[0]?.data as StoredAccount | undefined) as AdapterAccount | undefined;
      },
      createVerificationToken: async (token: VerificationToken) => {
        const pool = await this.ready();
        const identifier = normalizeEmailExport(token.identifier);
        const { createHash } = await import('node:crypto');
        const tokenHash = createHash('sha256').update(token.token).digest('hex');
        await pool.query(
          'INSERT INTO auth_verification_tokens (identifier, token_hash, expires_at) VALUES ($1, $2, $3) ON CONFLICT (identifier, token_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at',
          [identifier, tokenHash, token.expires.getTime()],
        );
        await pool.query('DELETE FROM auth_verification_tokens WHERE expires_at < $1', [this.now() - 24 * 60 * 60 * 1000]);
        return token;
      },
      useVerificationToken: async ({ identifier, token }) => {
        const pool = await this.ready();
        const normalized = normalizeEmailExport(identifier);
        const { createHash } = await import('node:crypto');
        const tokenHash = createHash('sha256').update(token).digest('hex');
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await client.query(
            'DELETE FROM auth_verification_tokens WHERE identifier = $1 AND token_hash = $2 RETURNING identifier, expires_at',
            [normalized, tokenHash],
          );
          await client.query('COMMIT');
          const found = result.rows[0] as { identifier: string; expires_at: number } | undefined;
          if (!found) return null;
          if (found.expires_at < this.now()) return null;
          return { identifier: found.identifier, token: tokenHash, expires: new Date(found.expires_at) };
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw error;
        } finally {
          client.release();
        }
      },
    };
  }

  async verificationTokenCount(): Promise<number> {
    const pool = await this.ready();
    const result = await pool.query('SELECT COUNT(*)::int AS count FROM auth_verification_tokens');
    return result.rows[0]?.count ?? 0;
  }

  serializedSnapshot(): Promise<string> {
    return this.listUsers().then((users) => JSON.stringify({ users }));
  }
}
