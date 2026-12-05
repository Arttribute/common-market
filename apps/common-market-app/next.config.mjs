import { resolve } from 'node:path'
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants.js'

export default function nextConfig(phase) {
  const config = {
    poweredByHeader: false,
    devIndicators: false,
    turbopack: { root: resolve(import.meta.dirname, '../..') }
  }
  if (phase !== PHASE_DEVELOPMENT_SERVER) return { ...config, output: 'export' }
  const api = new URL(process.env.MARKET_API_ORIGIN || 'http://127.0.0.1:4174').origin
  return {
    ...config,
    rewrites: async () => [{ source: '/api/:path*', destination: api + '/api/:path*' }]
  }
}
