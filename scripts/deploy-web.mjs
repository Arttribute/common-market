import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'

const origin = new URL(process.env.PUBLIC_API_URL || readFileSync('.market-build/api-url', 'utf8').trim())
if (origin.protocol !== 'https:' || origin.username || origin.password) throw new Error('Use a public HTTPS API origin.')
const target = resolve('.market-build/vercel')
const scope = process.env.VERCEL_MARKET_SCOPE || 'arttribute'
const project = process.env.VERCEL_MARKET_PROJECT || 'common-market'
const liveHost = process.env.MARKET_EVENTS_WS ?? (existsSync('.market-build/live.env')
  ? parseEnv(readFileSync('.market-build/live.env', 'utf8')).MARKET_EVENTS_WS : '')
if (liveHost && !/^[a-z0-9-]+\.appsync-realtime-api\.[a-z0-9-]+\.amazonaws\.com$/.test(liveHost)) {
  throw new Error('Use the AWS AppSync Event API real-time hostname.')
}
const siteHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Content-Security-Policy', value: "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'"
    + (liveHost ? "; connect-src 'self' wss://" + liveHost : '') },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }
]
mkdirSync(target, { recursive: true })
// Start from an empty copy so files removed from public/ are not deployed again.
rmSync(target + '/public', { recursive: true, force: true })
cpSync('public', target + '/public', { recursive: true })
writeFileSync(target + '/vercel.json', JSON.stringify({
  framework: null,
  outputDirectory: 'public',
  buildCommand: null,
  installCommand: 'true',
  rewrites: [{ source: '/api/:path*', destination: origin.origin + '/api/:path*' }],
  headers: ['/', '/:path*'].map(source => ({ source, headers: siteHeaders }))
}, null, 2) + '\n')
const cli = args => execFileSync('vercel', [...args, '--scope', scope], { cwd: target, stdio: 'inherit' })
cli(['link', '--project', project, '--yes'])
cli(['deploy', '--yes', '--prod', ...(process.env.VERCEL_MARKET_PROMOTE === 'off' ? ['--skip-domain'] : [])])
