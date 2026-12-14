import { ThemeProvider, themeScript } from '@comprobify/ui/theme';
import { Bricolage_Grotesque, Geist, Geist_Mono } from 'next/font/google';
import { headers } from 'next/headers';
import Script from 'next/script';
import { getLocale } from 'next-intl/server';
import type { ReactNode } from 'react';
import { NONCE_HEADER } from '../lib/security-headers';
import './globals.css';

const geistSans = Geist({ subsets: ['latin'], variable: '--font-sans' });

// Headings on the public pages and the sign-in panel (font-display).
const display = Bricolage_Grotesque({ subsets: ['latin'], variable: '--font-display' });

// Without this, font-mono falls back to the sans face (access keys, sequentials).
const geistMono = Geist_Mono({ subsets: ['latin'], variable: '--font-geist-mono' });

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  // The page's script policy only runs scripts carrying it (ADR-058).
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined;

  return (
    <html
      lang={locale}
      className={`${geistSans.variable} ${geistMono.variable} ${display.variable} h-full`}
      data-scroll-behavior="smooth"
      suppressHydrationWarning
    >
      <body className="h-full antialiased">
        <Script id="theme" strategy="beforeInteractive" nonce={nonce}>
          {themeScript}
        </Script>
        <ThemeProvider defaultTheme="system">{children}</ThemeProvider>
      </body>
    </html>
  );
}
