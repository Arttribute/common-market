import { createApp, safeError } from './api.mjs'

try {
  const app = await createApp(process.env)
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void app.close())
  const url = await app.listen({
    host: process.env.HOST || '127.0.0.1',
    port: Number(process.env.PORT || 4174)
  })
  console.log('Common Market API is listening on ' + url)
} catch (error) {
  console.error(safeError(error))
  process.exitCode = 1
}
