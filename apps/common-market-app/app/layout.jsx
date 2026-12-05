import Script from 'next/script'

export const metadata = {
  title: 'Common Market',
  description: 'Common Market brings funded purchasing commitments together so people can bargain through their agents.',
  icons: { icon: '/brand.svg' }
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#8cc65a'
}

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
        <link rel="stylesheet" href="/market.css" />
      </head>
      <body>
        {children}
        <Script src="/market.js" type="module" strategy="afterInteractive" />
      </body>
    </html>
  )
}
