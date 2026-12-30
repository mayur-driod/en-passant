import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createTransport, type Transporter } from 'nodemailer';

export interface MailboxMessage {
  id: string;
  email: string;
  url: string;
  expiresAt: number;
  createdAt: number;
}

export interface AuthEmailParams {
  email: string;
  url: string;
  expires: Date;
}

type AuthEnv = Record<string, string | undefined>;

function envValue(env: AuthEnv, key: string): string | undefined {
  const value = env[key];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

export function isDevMailboxEnabled(env: AuthEnv = process.env): boolean {
  if (envValue(env, 'AUTH_DEV_MAILBOX') === '1') return true;
  return envValue(env, 'NODE_ENV') !== 'production';
}

export function isSmtpConfigured(env: AuthEnv = process.env): boolean {
  return Boolean(
    (envValue(env, 'EMAIL_SERVER') || envValue(env, 'EMAIL_SERVER_HOST')) &&
      envValue(env, 'EMAIL_FROM'),
  );
}

export function authDataDir(env: AuthEnv = process.env): string {
  return envValue(env, 'EP_DATA_DIR') || join(process.cwd(), '.data');
}

function mailboxFile(env: AuthEnv = process.env): string {
  return join(authDataDir(env), 'auth-mailbox.json');
}

let memoryMailbox: MailboxMessage[] = [];

function readMailboxFile(env: AuthEnv): MailboxMessage[] {
  const file = mailboxFile(env);
  if (!existsSync(/*turbopackIgnore: true*/ file)) return [];
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is MailboxMessage =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as MailboxMessage).id === 'string' &&
        typeof (item as MailboxMessage).email === 'string' &&
        typeof (item as MailboxMessage).url === 'string',
    );
  } catch {
    return [];
  }
}

function writeMailboxFile(env: AuthEnv, messages: MailboxMessage[]): void {
  const file = mailboxFile(env);
  try {
    const dir = dirname(file);
    if (!existsSync(/*turbopackIgnore: true*/ dir)) mkdirSync(/*turbopackIgnore: true*/ dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(messages), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, file);
  } catch {
    // Fall back to the in-memory mailbox when the filesystem is read-only.
  }
}

function recordDevMailboxMessage(params: AuthEmailParams, env: AuthEnv): void {
  const message: MailboxMessage = {
    id: randomUUID(),
    email: params.email.toLowerCase(),
    url: params.url,
    expiresAt: params.expires.getTime(),
    createdAt: Date.now(),
  };
  const fileMessages = readMailboxFile(env);
  const merged = [...fileMessages, ...memoryMailbox, message]
    .filter(
      (item, index, all) =>
        all.findIndex((other) => other.id === item.id) === index,
    )
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-20);
  memoryMailbox = merged;
  writeMailboxFile(env, merged);
}

export function listDevMailbox(options: { env?: AuthEnv; email?: string; limit?: number } = {}): MailboxMessage[] {
  const env = options.env ?? process.env;
  const fileMessages = readMailboxFile(env);
  const merged = [...fileMessages, ...memoryMailbox]
    .filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index)
    .sort((a, b) => b.createdAt - a.createdAt);
  const email = options.email?.trim().toLowerCase();
  const filtered = email ? merged.filter((message) => message.email === email) : merged;
  return filtered.slice(0, options.limit ?? 10);
}

export function clearDevMailbox(env: AuthEnv = process.env): void {
  memoryMailbox = [];
  writeMailboxFile(env, []);
}

function parseJsonServer(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

export function resolveEmailTransport(env: AuthEnv = process.env): string | Record<string, unknown> {
  const server = envValue(env, 'EMAIL_SERVER');
  const host = envValue(env, 'EMAIL_SERVER_HOST');
  if (host) {
    const port = Number(envValue(env, 'EMAIL_SERVER_PORT') ?? '587');
    const user = envValue(env, 'EMAIL_SERVER_USER');
    const pass = envValue(env, 'EMAIL_SERVER_PASSWORD');
    return {
      host,
      port,
      secure: envValue(env, 'EMAIL_SERVER_SECURE') === 'true' || port === 465,
      ...(user ? { auth: { user, pass: pass ?? '' } } : {}),
    };
  }
  if (!server) throw new Error('EMAIL_SERVER is not configured.');
  if (server.startsWith('{') || server.startsWith('[')) {
    const parsed = parseJsonServer(server);
    if (parsed && typeof parsed === 'object') return parsed as Record<string, unknown>;
    throw new Error('EMAIL_SERVER JSON is not valid.');
  }
  return server;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildMagicLinkEmail(url: string, host: string): { subject: string; text: string; html: string } {
  const safeUrl = escapeHtml(url);
  const safeHost = escapeHtml(host);
  return {
    subject: `Sign in to En Passant`,
    text: `Sign in to En Passant (${host}):\n${url}\n\nThis link can be used once and expires soon. If you did not request it, you can ignore this email.\n`,
    html: `<div style="font-family:system-ui,sans-serif;line-height:1.5;color:#12141C">
  <h1 style="font-size:20px">Sign in to En Passant</h1>
  <p>Open this one-time link to finish signing in to ${safeHost}:</p>
  <p><a href="${safeUrl}" style="display:inline-block;padding:10px 16px;border-radius:8px;background:#12141C;color:#fff;text-decoration:none">Sign in</a></p>
  <p style="font-size:12px;color:#555">This link can be used once and expires soon. If you did not request it, you can ignore this email.</p>
</div>`,
  };
}

async function transportFor(env: AuthEnv): Promise<Transporter> {
  return createTransport(resolveEmailTransport(env));
}

export async function sendAuthEmail(
  params: AuthEmailParams,
  options: { env?: AuthEnv; transport?: (env: AuthEnv) => Promise<Transporter> } = {},
): Promise<void> {
  const env = options.env ?? process.env;
  if (isDevMailboxEnabled(env) && envValue(env, 'AUTH_DEV_MAILBOX') === '1') {
    recordDevMailboxMessage(params, env);
    console.info(`[auth] Magic sign-in link for ${params.email}: ${params.url}`);
    return;
  }
  if (isSmtpConfigured(env)) {
    const from = envValue(env, 'EMAIL_FROM');
    if (!from) throw new Error('EMAIL_FROM is not configured.');
    const host = new URL(params.url).host;
    const message = buildMagicLinkEmail(params.url, host);
    const transport = await (options.transport ?? transportFor)(env);
    const result = await transport.sendMail({
      to: params.email,
      from,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    const failed = [...(result.rejected ?? []), ...(result.pending ?? [])].filter(Boolean);
    if (failed.length > 0) throw new Error('The sign-in email could not be delivered.');
    return;
  }
  if (isDevMailboxEnabled(env)) {
    // Local/dev fallback: keep the link out of the console only if SMTP is absent.
    recordDevMailboxMessage(params, env);
    console.info(`[auth] Magic sign-in link for ${params.email} written to .data/auth-mailbox.json`);
    return;
  }
  throw new Error('Email sign-in is not configured on this server.');
}

export function magicLinkProviderAvailable(env: AuthEnv = process.env): boolean {
  return isSmtpConfigured(env) || isDevMailboxEnabled(env);
}
