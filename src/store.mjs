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

const profileSchema = new Schema({
  _id: { type: String, required: true },
  group: { type: String, required: true },
  wallet: { type: String, required: true },
  name: String,
  interests: [String],
  signedAt: { type: Number, required: true }
}, { versionKey: false, collection: 'interest_profiles' })
profileSchema.index({ group: 1, interests: 1 })

const presenceSchema = new Schema({
  _id: { type: String, required: true },
  roundKey: { type: String, required: true, index: true },
  supplier: { type: String, required: true },
  name: { type: String, required: true },
  benefit: { type: String, required: true },
  sharing: { type: String, enum: ['none', 'demand'], required: true },
  bid: { type: String, required: true },
  electorate: [String],
  threshold: { type: Number, required: true },
  votes: { type: Schema.Types.Mixed, default: {} },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false, collection: 'storefront_applications' })

const homeSchema = new Schema({
  _id: { type: String, required: true },
  group: { type: String, required: true },
  wallet: { type: String, required: true },
  plotId: { type: String, default: null },
  invitedBy: { type: String, default: null },
  inviteCode: String,
  label: String,
  design: Schema.Types.Mixed,
  signedAt: { type: Number, required: true }
}, { versionKey: false, collection: 'home_plots' })
homeSchema.index({ group: 1, plotId: 1 }, { unique: true, partialFilterExpression: { plotId: { $type: 'string' } } })
homeSchema.index({ group: 1, inviteCode: 1 })

const recommendationSchema = new Schema({
  _id: { type: String, required: true },
  marketId: { type: String, required: true },
  round: { type: String, required: true },
  kind: { type: String, enum: ['person', 'collective'], required: true },
  target: { type: String, required: true },
  reason: { type: String, required: true },
  proposedBy: { type: String, required: true },
  votes: { type: Schema.Types.Mixed, default: {} },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false, collection: 'collective_recommendations' })
recommendationSchema.index({ marketId: 1, round: 1, proposedBy: 1, kind: 1 }, { unique: true })

const transactionSchema = new Schema({
  _id: { type: String, required: true },
  marketId: { type: String, required: true },
  events: [Schema.Types.Mixed],
  createdAt: { type: Date, required: true, default: Date.now, expires: 3600 }
}, { versionKey: false, collection: 'recent_collective_transactions' })
transactionSchema.index({ marketId: 1, createdAt: -1 })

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
    const profiles = connection.model('InterestProfile', profileSchema)
    const presences = connection.model('StorefrontApplication', presenceSchema)
    const homes = connection.model('HomePlot', homeSchema)
    const recommendations = connection.model('CollectiveRecommendation', recommendationSchema)
    const transactions = connection.model('RecentCollectiveTransaction', transactionSchema)
    await Promise.all([
      markets.init(), reports.init(), signerLocks.init(), usage.init(), profiles.init(),
      presences.init(), homes.init(), recommendations.init(), transactions.init()
    ])
    return {
      markets, reports, signerLocks, usage, profiles, presences, homes, recommendations, transactions,
      ping: () => connection.db.command({ ping: 1 }),
      close: () => connection.close()
    }
  } catch (error) {
    await connection.close()
    throw error
  }
}
