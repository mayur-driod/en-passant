import { expect, test } from '@playwright/test';

const unique = () => `${Date.now()}_${Math.floor(Math.random() * 100000)}`;

test.describe('Account sign-in', () => {
  test('creates an account, signs in with email and username, signs out and binds Play display name', async ({ page }) => {
    const suffix = unique();
    const username = `e2e_${suffix}`;
    const email = `e2e_${suffix}@example.com`;
    const password = 'Password123!';
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error' && !message.text().includes('status of 409')) consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => consoleErrors.push(error.message));

    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Sign in to En Passant' })).toBeVisible();
    await expect(page.getByTestId('auth-password')).toHaveAttribute('type', 'password');
    await page.getByTestId('auth-signin-password-toggle').click();
    await expect(page.getByTestId('auth-password')).toHaveAttribute('type', 'text');
    await page.getByTestId('auth-signin-password-toggle').click();
    await expect(page.getByTestId('auth-password')).toHaveAttribute('type', 'password');
    await page.getByTestId('auth-mode-signup').click();
    await page.getByTestId('auth-username').fill(username);
    await page.getByTestId('auth-email').fill(email);
    await page.getByTestId('auth-password').fill(password);
    await page.getByTestId('auth-signup-submit').click();

    await page.waitForURL('**/');
    await expect(page.getByTestId('nav-user')).toContainText(username);
    await expect(page.getByTestId('nav-signout')).toBeVisible();

    // A signed-in player's display name is suggested in Play Together, but signing in is optional.
    await page.goto('/play');
    await expect(page.getByTestId('host-name')).toHaveValue(username);

    await page.getByTestId('nav-signout').click();
    await expect(page.getByTestId('nav-signin')).toBeVisible();

    // Sign in with email.
    await page.goto('/login');
    await page.getByTestId('auth-identifier').fill(email);
    await page.getByTestId('auth-password').fill(password);
    await page.getByTestId('auth-signin-submit').click();
    await page.waitForURL('**/');
    await expect(page.getByTestId('nav-user')).toContainText(username);

    // Sign out, then sign in with username instead of email.
    await page.getByTestId('nav-signout').click();
    await expect(page.getByTestId('nav-signin')).toBeVisible();
    await page.goto('/login');
    await page.getByTestId('auth-identifier').fill(username);
    await page.getByTestId('auth-password').fill(password);
    await page.getByTestId('auth-signin-submit').click();
    await page.waitForURL('**/');
    await expect(page.getByTestId('nav-user')).toContainText(username);

    // Sign out and verify a wrong password fails with a non-revealing error.
    await page.getByTestId('nav-signout').click();
    await expect(page.getByTestId('nav-signin')).toBeVisible();
    await page.goto('/login');
    await page.getByTestId('auth-identifier').fill(email);
    await page.getByTestId('auth-password').fill('WrongPassword123');
    await page.getByTestId('auth-signin-submit').click();
    await expect(page.getByTestId('auth-error')).toContainText('did not match an account');

    // Duplicate username and email are rejected with helpful copy.
    await page.getByTestId('auth-mode-signup').click();
    await page.getByTestId('auth-username').fill(username);
    await page.getByTestId('auth-email').fill(`other_${email}`);
    await page.getByTestId('auth-password').fill(password);
    await page.getByTestId('auth-signup-submit').click();
    await expect(page.getByTestId('auth-error')).toContainText('username is already taken');
    await page.getByTestId('auth-username').fill(`other_${suffix}`);
    await page.getByTestId('auth-email').fill(email);
    await page.getByTestId('auth-password').fill(password);
    await page.getByTestId('auth-signup-submit').click();
    await expect(page.getByTestId('auth-error')).toContainText('email already exists');

    // Password validation is enforced before the request is sent.
    await page.getByTestId('auth-username').fill(`short_${suffix}`);
    await page.getByTestId('auth-email').fill(`short_${suffix}@example.com`);
    await page.getByTestId('auth-password').fill('short');
    await expect(page.getByTestId('auth-signup-submit')).toBeDisabled();

    expect(consoleErrors).toEqual([]);
  });

  test('magic link signs in through the captured local mailbox and is single-use', async ({ browser }) => {
    const suffix = unique();
    const email = `magic_${suffix}@example.com`;
    const firstContext = await browser.newContext();
    const secondContext = await browser.newContext();
    const first = await firstContext.newPage();
    const second = await secondContext.newPage();
    try {
      await first.goto('/login');
      await expect(first.getByTestId('magic-email')).toBeVisible();
      await first.request.delete('/api/auth/dev-mailbox');
      await first.getByTestId('magic-email').fill(email);
      await first.getByTestId('magic-submit').click();
      await first.waitForURL(/\/login\?.*provider=nodemailer/);
      await expect(first.getByText('Check your email', { exact: true })).toBeVisible();

      const mailboxResponse = await first.request.get(`/api/auth/dev-mailbox?email=${encodeURIComponent(email)}`);
      expect(mailboxResponse.ok()).toBe(true);
      const mailbox = (await mailboxResponse.json()) as { messages: { url: string; email: string }[] };
      expect(mailbox.messages).toHaveLength(1);
      expect(mailbox.messages[0].email).toBe(email);
      const magicUrl = mailbox.messages[0].url;
      expect(magicUrl).toContain('/api/auth/callback/nodemailer?');
      expect(new URL(magicUrl).searchParams.get('token')).toBeTruthy();

      await first.goto(magicUrl, { waitUntil: 'domcontentloaded' });
      await first.waitForURL('**/', { timeout: 15000 });
      await expect(first.getByTestId('nav-user')).toContainText(email);
      await expect(first.getByTestId('nav-signout')).toBeVisible();

      // The same link cannot be used again from a fresh browser.
      await second.goto(magicUrl, { waitUntil: 'domcontentloaded' });
      await expect(second).toHaveURL(/\/login\?.*error=Verification/, { timeout: 15000 });
      await expect(second.getByTestId('auth-error')).toContainText('invalid or has expired');
      await expect(second.getByTestId('nav-signin')).toBeVisible();
    } finally {
      await firstContext.close();
      await secondContext.close();
    }
  });

  test('OAuth providers are exposed and redirect to Google and GitHub with the correct callback', async ({ page }) => {
    await page.route('https://accounts.google.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Google mock</body></html>' }),
    );
    await page.route('https://github.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>GitHub mock</body></html>' }),
    );

    const providersResponse = await page.request.get('/api/auth/providers');
    expect(providersResponse.ok()).toBe(true);
    const providers = (await providersResponse.json()) as Record<string, { id: string; signinUrl: string; callbackUrl: string }>;
    expect(providers.google?.id).toBe('google');
    expect(providers.github?.id).toBe('github');
    expect(providers.credentials?.id).toBe('credentials');
    expect(providers.nodemailer?.id).toBe('nodemailer');
    expect(providers.google?.callbackUrl).toContain('/api/auth/callback/google');
    expect(providers.github?.callbackUrl).toContain('/api/auth/callback/github');

    await page.goto('/login');
    await expect(page.getByTestId('oauth-google')).toBeVisible();
    await expect(page.getByTestId('oauth-github')).toBeVisible();

    await page.getByTestId('oauth-google').click();
    await page.waitForURL(/accounts\.google\.com/);
    const googleUrl = new URL(page.url());
    expect(googleUrl.searchParams.get('client_id')).toBe('e2e-google-client-id');
    expect(googleUrl.searchParams.get('redirect_uri')).toContain('/api/auth/callback/google');
    expect(googleUrl.searchParams.get('response_type')).toBe('code');

    await page.goto('/login');
    await page.getByTestId('oauth-github').click();
    await page.waitForURL(/github\.com/);
    const githubUrl = new URL(page.url());
    expect(githubUrl.searchParams.get('client_id')).toBe('e2e-github-client-id');
    expect(githubUrl.searchParams.get('redirect_uri')).toContain('/api/auth/callback/github');
    expect(githubUrl.searchParams.get('response_type')).toBe('code');
  });
});
