import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildAuthConfig, getAuthProviderFlags } from '@/server/auth/config';
import {
  clearDevMailbox,
  isDevMailboxEnabled,
  listDevMailbox,
  magicLinkProviderAvailable,
  resolveEmailTransport,
  sendAuthEmail,
} from '@/server/auth/mail';
import {
  AuthStoreError,
  JsonAuthStore,
  hashPassword,
  verifyPassword,
} from '@/server/auth/store';

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'ep-auth-'));
}

describe('auth password hashing and user store', () => {
  it('hashes passwords with scrypt and verifies only the matching password', () => {
    const first = hashPassword('correct horse battery staple');
    const second = hashPassword('correct horse battery staple');
    expect(first).not.toContain('correct horse battery staple');
    expect(first).toMatch(/^scrypt\$16384\$8\$1\$/);
    expect(first).not.toBe(second);
    expect(verifyPassword('correct horse battery staple', first)).toBe(true);
    expect(verifyPassword('wrong password', first)).toBe(false);
    expect(verifyPassword('anything', 'not-a-valid-hash')).toBe(false);
    expect(verifyPassword('anything', 'scrypt$999999999$8$1$aa$bb')).toBe(false);
  });

  it('registers credentials users, enforces unique email/username, and signs in by email or username', () => {
    const store = new JsonAuthStore();
    const user = store.registerUser({ username: 'Alice_One', email: 'Alice@Example.com', password: 's3cret-pass' });
    expect(user).toMatchObject({ username: 'alice_one', email: 'alice@example.com', name: 'alice_one' });
    expect(user.hasPassword).toBe(true);

    try {
      store.registerUser({ username: 'alice_one', email: 'other@example.com', password: 's3cret-pass' });
      throw new Error('Expected username conflict');
    } catch (error) {
      expect(error).toBeInstanceOf(AuthStoreError);
      expect((error as AuthStoreError).code).toBe('USERNAME_TAKEN');
    }
    try {
      store.registerUser({ username: 'other_user', email: 'ALICE@example.com', password: 's3cret-pass' });
      throw new Error('Expected email conflict');
    } catch (error) {
      expect(error).toBeInstanceOf(AuthStoreError);
      expect((error as AuthStoreError).code).toBe('EMAIL_TAKEN');
    }

    expect(store.verifyCredentials({ identifier: 'alice@example.com', password: 's3cret-pass' })?.id).toBe(user.id);
    expect(store.verifyCredentials({ identifier: 'ALICE_ONE', password: 's3cret-pass' })?.id).toBe(user.id);
    expect(store.verifyCredentials({ identifier: 'alice_one', password: 'wrong' })).toBeNull();
    expect(store.verifyCredentials({ identifier: 'nobody', password: 's3cret-pass' })).toBeNull();
    expect(store.serializedSnapshot()).not.toContain('s3cret-pass');
  });

  it('rejects invalid registration input with validation errors', () => {
    const store = new JsonAuthStore();
    expect(() => store.registerUser({ username: 'ab', email: 'not-an-email', password: 'short' })).toThrow();
    expect(store.listUsers()).toHaveLength(0);
  });

  it('persists users and OAuth links across restarts', () => {
    const dir = tempDir();
    const file = join(dir, 'auth.json');
    try {
      const first = new JsonAuthStore({ dataFile: file });
      const registered = first.registerUser({ username: 'persist', email: 'persist@example.com', password: 'password123' });
      const second = new JsonAuthStore({ dataFile: file });
      expect(second.getPublicUserById(registered.id)?.email).toBe('persist@example.com');
      expect(second.verifyCredentials({ identifier: 'persist', password: 'password123' })?.id).toBe(registered.id);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('implements the Auth.js adapter for OAuth users, accounts and verification tokens', async () => {
    const store = new JsonAuthStore();
    const adapter = store.adapter;
    const created = await adapter.createUser!({
      id: 'ignored',
      name: 'OAuth Person',
      email: 'OAuth@Example.com',
      emailVerified: new Date(1_700_000_000_000),
      image: 'https://example.com/avatar.png',
    });
    expect(created.id).not.toBe('ignored');
    expect(created.email).toBe('oauth@example.com');
    expect(created.emailVerified?.getTime()).toBe(1_700_000_000_000);

    expect((await adapter.getUserByEmail!('oauth@example.com'))?.id).toBe(created.id);
    expect(await adapter.getUserByEmail!('missing@example.com')).toBeNull();

    await adapter.linkAccount!({
      userId: created.id,
      type: 'oauth',
      provider: 'google',
      providerAccountId: 'google-123',
      access_token: 'token-value',
      token_type: 'bearer',
    });
    expect((await adapter.getUserByAccount!({ provider: 'google', providerAccountId: 'google-123' }))?.id).toBe(created.id);
    expect(await adapter.getUserByAccount!({ provider: 'github', providerAccountId: 'google-123' })).toBeNull();

    const updated = await adapter.updateUser!({ id: created.id, name: 'Updated Name' });
    expect(updated.name).toBe('Updated Name');

    const token = { identifier: 'Magic@Example.com', token: 'hashed-token-from-authjs', expires: new Date(Date.now() + 60_000) };
    await adapter.createVerificationToken!(token);
    expect(store.verificationTokenCount()).toBe(1);
    expect(store.serializedSnapshot()).not.toContain('hashed-token-from-authjs');
    const used = await adapter.useVerificationToken!({
      identifier: 'magic@example.com',
      token: 'hashed-token-from-authjs',
    });
    expect(used?.identifier).toBe('magic@example.com');
    expect(used?.expires.getTime()).toBe(token.expires.getTime());
    // Single use: a second callback with the same token fails.
    expect(
      await adapter.useVerificationToken!({ identifier: 'magic@example.com', token: 'hashed-token-from-authjs' }),
    ).toBeNull();
    expect(store.verificationTokenCount()).toBe(0);

    await adapter.unlinkAccount!({ provider: 'google', providerAccountId: 'google-123' });
    expect((await adapter.getUserByAccount!({ provider: 'google', providerAccountId: 'google-123' }))).toBeNull();
  });
});

describe('auth providers and email delivery', () => {
  it('enables each provider only when its environment configuration is present', () => {
    expect(getAuthProviderFlags({ NODE_ENV: 'production' })).toEqual({
      credentials: true,
      google: false,
      github: false,
      magicLink: false,
    });
    const configured = getAuthProviderFlags({
      NODE_ENV: 'production',
      AUTH_GOOGLE_ID: 'gid',
      AUTH_GOOGLE_SECRET: 'gsecret',
      AUTH_GITHUB_ID: 'ghid',
      AUTH_GITHUB_SECRET: 'ghsecret',
      EMAIL_SERVER: 'smtp://user:pass@localhost:1025',
      EMAIL_FROM: 'En Passant <no-reply@example.com>',
    });
    expect(configured).toEqual({ credentials: true, google: true, github: true, magicLink: true });
    expect(
      getAuthProviderFlags({
        NODE_ENV: 'production',
        GOOGLE_CLIENT_ID: 'alt-id',
        GOOGLE_CLIENT_SECRET: 'alt-secret',
      }).google,
    ).toBe(true);
  });

  it('builds NextAuth providers from the enabled configuration', () => {
    const store = new JsonAuthStore();
    const none = buildAuthConfig({ env: { NODE_ENV: 'production' }, store, secret: 'a'.repeat(32) });
    expect((none.providers ?? []).map((provider) => (provider as { id?: string }).id)).toEqual(['credentials']);
    const all = buildAuthConfig({
      env: {
        NODE_ENV: 'production',
        AUTH_GOOGLE_ID: 'gid',
        AUTH_GOOGLE_SECRET: 'gsecret',
        AUTH_GITHUB_ID: 'ghid',
        AUTH_GITHUB_SECRET: 'ghsecret',
        EMAIL_SERVER: 'smtp://user:pass@localhost:1025',
        EMAIL_FROM: 'En Passant <no-reply@example.com>',
      },
      store,
      secret: 'a'.repeat(32),
    });
    expect((all.providers ?? []).map((provider) => (provider as { id?: string }).id).sort()).toEqual([
      'credentials',
      'github',
      'google',
      'nodemailer',
    ]);
  });

  it('records magic links in the dev mailbox and never requires SMTP in development', async () => {
    const dir = tempDir();
    const env = { AUTH_DEV_MAILBOX: '1', EP_DATA_DIR: dir, NODE_ENV: 'production' };
    try {
      expect(isDevMailboxEnabled(env)).toBe(true);
      expect(magicLinkProviderAvailable(env)).toBe(true);
      clearDevMailbox(env);
      const expires = new Date(Date.now() + 15 * 60_000);
      await sendAuthEmail({ email: 'Dev@Example.com', url: 'http://localhost:3000/api/auth/callback/nodemailer?token=abc', expires }, { env });
      const messages = listDevMailbox({ env, email: 'dev@example.com' });
      expect(messages).toHaveLength(1);
      expect(messages[0].url).toContain('token=abc');
      expect(messages[0].email).toBe('dev@example.com');
      const file = join(dir, 'auth-mailbox.json');
      expect(readFileSync(file, 'utf8')).toContain('token=abc');
      clearDevMailbox(env);
      expect(listDevMailbox({ env })).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sends a magic link email through nodemailer when SMTP is configured', async () => {
    const sent: { to?: string; from?: string; subject?: string; text?: string; html?: string }[] = [];
    const env = {
      NODE_ENV: 'production',
      EMAIL_SERVER: 'smtp://user:pass@localhost:1025',
      EMAIL_FROM: 'En Passant <no-reply@example.com>',
    };
    expect(resolveEmailTransport(env)).toBe('smtp://user:pass@localhost:1025');
    await sendAuthEmail(
      { email: 'player@example.com', url: 'http://localhost:3000/api/auth/callback/nodemailer?token=xyz', expires: new Date(Date.now() + 60_000) },
      {
        env,
        transport: async () =>
          ({
            sendMail: async (message: (typeof sent)[number]) => {
              sent.push(message);
              return { accepted: ['player@example.com'], rejected: [], pending: [] };
            },
          }) as never,
      },
    );
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('player@example.com');
    expect(sent[0].from).toBe(env.EMAIL_FROM);
    expect(sent[0].text).toContain('token=xyz');
    expect(sent[0].html).toContain('token=xyz');
  });

  it('supports host/port SMTP env variables and refuses unconfigured production delivery', async () => {
    expect(
      resolveEmailTransport({
        EMAIL_SERVER_HOST: 'smtp.example.com',
        EMAIL_SERVER_PORT: '465',
        EMAIL_SERVER_USER: 'user',
        EMAIL_SERVER_PASSWORD: 'pass',
      }),
    ).toEqual({
      host: 'smtp.example.com',
      port: 465,
      secure: true,
      auth: { user: 'user', pass: 'pass' },
    });
    await expect(
      sendAuthEmail(
        { email: 'player@example.com', url: 'http://localhost:3000/x', expires: new Date(Date.now() + 60_000) },
        { env: { NODE_ENV: 'production' } },
      ),
    ).rejects.toThrow(/not configured/i);
  });
});
