import type { Metadata, Viewport } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

const geistSans = Geist({ variable: '--font-geist-sans', subsets: ['latin', 'vietnamese'] });
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'Mr. White — Party Boardgames',
  description: 'Private rooms, real-time party boardgames. One of you is faking it.',
};

export const viewport: Viewport = {
  themeColor: '#07060f',
  // The game is played on phones held in one hand; zooming breaks the layout
  // more often than it helps, but pinch-zoom stays available for accessibility.
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="vi" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      {/*
        Browser extensions (ColorZilla, password managers, Grammarly) add
        attributes to <body> before React hydrates, which React reports as a
        mismatch. This suppresses only this element's own attributes, not its
        children, so a real mismatch inside the app still surfaces.
      */}
      <body
        suppressHydrationWarning
        className="aurora relative flex min-h-full flex-col overflow-x-hidden"
      >
        {children}
      </body>
    </html>
  );
}
