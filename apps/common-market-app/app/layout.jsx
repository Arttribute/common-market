export const metadata = {
  title: 'Common Market',
  description: 'An open market where people bargain together through their agents.',
  icons: { icon: '/brand.svg' }
}

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#f7f3e8'
}

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  )
}
