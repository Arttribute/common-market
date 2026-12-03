import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const origin = new URL(process.env.PUBLIC_API_URL || readFileSync('.market-build/api-url', 'utf8').trim())
if (origin.protocol !== 'https:' || origin.username || origin.password) throw new Error('Use a public HTTPS API origin.')
const target = resolve('.market-build/vercel')
const scope = process.env.VERCEL_MARKET_SCOPE || 'arttribute'
const project = process.env.VERCEL_MARKET_PROJECT || 'common-market'
mkdirSync(target, { recursive: true })
cpSync('public', target + '/public', { recursive: true })
writeFileSync(target + '/vercel.json', JSON.stringify({
  framework: null,
  outputDirectory: 'public',
  buildCommand: null,
  installCommand: 'true',
  rewrites: [{ source: '/api/:path*', destination: origin.origin + '/api/:path*' }],
  headers: [{
    source: '/:path*',
    headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Content-Security-Policy', value: "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'" },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' }
    ]
  }]
}, null, 2) + '\n')
const cli = args => execFileSync('vercel', [...args, '--scope', scope], { cwd: target, stdio: 'inherit' })
cli(['link', '--project', project, '--yes'])
cli(['deploy', '--yes', '--prod'])
