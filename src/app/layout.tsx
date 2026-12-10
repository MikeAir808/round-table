import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Round Table',
  description: 'Ask several AI models the same question, compare their answers, then combine or challenge them.',
};

export const viewport: Viewport = {
  themeColor: '#0c0d0f',
  width: 'device-width',
  initialScale: 1,
  // When the on-screen keyboard opens, shrink the page (supported browsers) so
  // the Ask button and Stop stay above the keyboard instead of behind it.
  interactiveWidget: 'resizes-content',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
