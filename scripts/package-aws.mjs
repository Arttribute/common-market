import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { mkdirSync, rmSync, utimesSync } from 'node:fs'

const output = resolve('.market-build/aws')
mkdirSync(output, { recursive: true })
execFileSync('pnpm', ['build:contracts'], { stdio: 'inherit' })
const binary = output + '/lambda.cjs'
await build({
  entryPoints: ['infra/aws/lambda.mjs'],
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  bundle: true,
  minify: true,
  legalComments: 'linked',
  mainFields: ['main', 'module'],
  external: ['mongodb-client-encryption', '@aws-sdk/credential-providers', 'kerberos',
    '@mongodb-js/zstd', 'gcp-metadata', 'snappy', 'socks'],
  outfile: binary
})
const timestamp = new Date('2000-01-01T00:00:00Z')
utimesSync(binary, timestamp, timestamp)
utimesSync(binary + '.LEGAL.txt', timestamp, timestamp)
const archive = output + '/common-market-api.zip'
rmSync(archive, { force: true })
execFileSync('zip', ['-q', '-X', '-j', archive, binary, binary + '.LEGAL.txt'])
console.log(archive)
