import type { Metadata } from 'next';
import { Instrument_Sans, Instrument_Serif, JetBrains_Mono, Space_Grotesk } from 'next/font/google';
import { Providers } from '@/components/providers';
import { siteDescription, siteName, siteUrl } from '@/lib/seo';
import './globals.css';

const instrumentSerif = Instrument_Serif({
  weight: '400',
  subsets: ['latin'],
  variable: '--font-serif',
  display: 'swap',
});

const instrumentSans = Instrument_Sans({
  weight: 'variable',
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

/** Marketing pages use Space Grotesk (applied in the (marketing) layout via `--font-grotesk`). */
const spaceGrotesk = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-grotesk',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: siteName, template: '%s | Paper' },
  description: siteDescription,
  applicationName: siteName,
  openGraph: {
    type: 'website',
    siteName,
    description: siteDescription,
    locale: 'en_US',
  },
  twitter: { card: 'summary', description: siteDescription },
  robots: { index: true, follow: true, googleBot: { index: true, follow: true } },
  formatDetection: { email: false, address: false, telephone: false },
  referrer: 'strict-origin-when-cross-origin',
  icons: {
    icon: [{ url: '/icon.png', type: 'image/png' }],
    apple: [{ url: '/apple-icon.png', type: 'image/png' }],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="bg-white" suppressHydrationWarning>
      <body
        className={`${instrumentSans.className} ${instrumentSerif.variable} ${instrumentSans.variable} ${jetbrainsMono.variable} ${spaceGrotesk.variable} min-h-dvh bg-white text-sm font-sans antialiased text-neutral-800`}
      >
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
