import mongoose from 'mongoose'

const { Schema } = mongoose
const marketSchema = new Schema({
  _id: { type: String, required: true },
  group: { type: String, required: true, index: true },
  address: { type: String, required: true },
  title: { type: String, required: true },
  pack: { type: String, required: true },
  deployedBlock: { type: String, required: true },
  createdAt: { type: Date, required: true, default: Date.now }
}, { versionKey: false, collection: 'markets' })

const signerLockSchema = new Schema({
  _id: { type: String, required: true },
  expires: { type: Date, required: true }
}, { versionKey: false, collection: 'signer_locks' })

const usageSchema = new Schema({
  _id: { type: String, required: true },
  used: { type: Number, required: true },
  claims: [{
    _id: false,
    nonce: String,
    digest: String,
    state: String,
    startedAt: Date,
    text: String,
    taskId: String
  }]
}, { versionKey: false, collection: 'inference_usage' })

const reportSchema = new Schema({
  marketId: { type: String, required: true, index: true },
  round: { type: String, required: true },
  kind: { type: String, enum: ['review', 'mandate', 'quote', 'inference'], required: true },
  createdAt: { type: Date, required: true, default: Date.now },
  report: { type: Schema.Types.Mixed, required: true }
}, { versionKey: false, collection: 'agent_sessions' })

export async function connectStore({ uri, dbName = 'common_market' }) {
  if (!uri) throw new Error('Set MONGODB_URI or run pnpm local for local MongoDB.')
  const connection = mongoose.createConnection(uri, {
    dbName,
    bufferCommands: false,
    serverSelectionTimeoutMS: 8000,
    maxPoolSize: 6
  })
  try {
    await connection.asPromise()
    const markets = connection.model('Market', marketSchema)
    const reports = connection.model('AgentSession', reportSchema)
    const signerLocks = connection.model('SignerLock', signerLockSchema)
    const usage = connection.model('InferenceUsage', usageSchema)
    await Promise.all([markets.init(), reports.init(), signerLocks.init(), usage.init()])
    return {
      markets, reports, signerLocks, usage,
      ping: () => connection.db.command({ ping: 1 }),
      close: () => connection.close()
    }
  } catch (error) {
    await connection.close()
    throw error
  }
}
