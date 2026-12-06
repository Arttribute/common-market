import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'

const origin = new URL(process.env.PUBLIC_API_URL || readFileSync('.market-build/api-url', 'utf8').trim())
if (origin.protocol !== 'https:' || origin.username || origin.password) throw new Error('Use a public HTTPS API origin.')
const appDirectory = 'apps/common-market-app'
const exported = resolve(appDirectory, 'out')
const target = resolve('.market-build/vercel')
const output = resolve(target, '.vercel/output')
const scope = process.env.VERCEL_MARKET_SCOPE || 'arttribute'
const project = process.env.VERCEL_MARKET_PROJECT || 'common-market'
const liveHost = process.env.MARKET_EVENTS_WS ?? (existsSync('.market-build/live.env')
  ? parseEnv(readFileSync('.market-build/live.env', 'utf8')).MARKET_EVENTS_WS : '')
if (liveHost && !/^[a-z0-9-]+\.appsync-realtime-api\.[a-z0-9-]+\.amazonaws\.com$/.test(liveHost)) {
  throw new Error('Use the AWS AppSync Event API real-time hostname.')
}

// The static Next.js export contains inline bootstrap scripts with fixed contents.
// Trust those exact scripts while keeping the same-origin policy for the browser app.
const scriptHashes = new Set()
for (const page of readdirSync(exported, { recursive: true }).filter(name => name.endsWith('.html'))) {
  const html = readFileSync(resolve(exported, page), 'utf8')
  for (const [, attributes, content] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (content && !/\bsrc\s*=/.test(attributes)) {
      scriptHashes.add("'sha256-" + createHash('sha256').update(content).digest('base64') + "'")
    }
  }
}
const siteHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': [
    "default-src 'self'", "object-src 'none'", "frame-ancestors 'none'", "base-uri 'none'",
    ["script-src 'self'", ...scriptHashes].join(' '),
    "connect-src 'self'" + (liveHost ? ' wss://' + liveHost : '')
  ].join('; '),
  'Referrer-Policy': 'strict-origin-when-cross-origin'
}
const { dependencies } = JSON.parse(readFileSync(resolve(appDirectory, 'package.json'), 'utf8'))

rmSync(output, { recursive: true, force: true })
rmSync(resolve(target, 'vercel.json'), { force: true })
mkdirSync(output, { recursive: true })
// Vercel validates the linked project's root even when the build is already in .vercel/output.
mkdirSync(resolve(target, appDirectory), { recursive: true })
cpSync(exported, resolve(output, 'static'), { recursive: true })
writeFileSync(resolve(output, 'config.json'), JSON.stringify({
  version: 3,
  framework: { slug: 'nextjs', version: dependencies.next },
  routes: [
    { src: '^/api/(.*)$', dest: origin.origin + '/api/$1' },
    { src: '^/.*$', headers: siteHeaders, continue: true },
    { src: '^/_next/static/.*$', headers: { 'Cache-Control': 'public, max-age=31536000, immutable' }, continue: true },
    { src: '^/$', dest: '/index.html' },
    { src: '^/town/?$', dest: '/town.html' },
    { handle: 'filesystem' },
    { src: '^/.*$', status: 404, dest: '/404.html' }
  ]
}, null, 2) + '\n')
const cli = args => execFileSync('vercel', [...args, '--scope', scope], { cwd: target, stdio: 'inherit' })
cli(['link', '--project', project, '--yes'])
cli(['deploy', '--prebuilt', '--yes', '--prod', ...(process.env.VERCEL_MARKET_PROMOTE === 'off' ? ['--skip-domain'] : [])])
