import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/space-grotesk';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource/pixelify-sans';
import './globals.css';
import { AppShell } from '@/components/app-shell';
import { Providers } from '@/components/providers';
import { ToastViewport } from '@/components/ui/toast';
import { APP_CONFIG } from '@/lib/config';
import { Analytics } from '@vercel/analytics/next';

export const metadata: Metadata = {
  title: {
    default: 'En Passant — Catch what you passed by.',
    template: '%s · En Passant',
  },
  description: APP_CONFIG.description,
  applicationName: APP_CONFIG.name,
  icons: { icon: '/icon.png' },
  other: { 'google-adsense-account': 'ca-pub-5075115846042751' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#12141C' },
    { media: '(prefers-color-scheme: light)', color: '#F7F4EC' },
  ],
  width: 'device-width',
  initialScale: 1,
};

// Sets the theme before paint so there is no flash of the wrong palette.
const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('ep:theme')||'dark';var r=t==='system'?(window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):t;document.documentElement.dataset.theme=r==='light'?'light':'dark';}catch(e){document.documentElement.dataset.theme='dark';}})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Providers>
          <AppShell>{children}</AppShell>
          <ToastViewport />
          {process.env.VERCEL && <Analytics />}
        </Providers>
      </body>
    </html>
  );
}
