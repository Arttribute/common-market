import Script from 'next/script'

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#8cc65a'
}

export default function TownLayout({ children }) {
  return (
    <>
      <link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      <link rel="stylesheet" href="/market.css" precedence="default" />
      {children}
      <Script src="/market.js" type="module" strategy="afterInteractive" />
    </>
  )
}
