import type { Metadata, Viewport } from 'next';
import { Albert_Sans, Young_Serif } from 'next/font/google';
import './globals.css';

const body = Albert_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-body' });
const display = Young_Serif({ subsets: ['latin'], weight: '400', variable: '--font-display' });

export const metadata: Metadata = {
  title: 'Worth the Wait',
  description: "Talk for a while, and you'll be introduced to one person when it's right.",
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#1E0E18' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${body.variable} ${display.variable}`}>
      <body>{children}</body>
    </html>
  );
}
