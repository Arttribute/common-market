import mongoose from 'mongoose'

const { Schema } = mongoose
const marketSchema = new Schema({
  _id: { type: String, required: true },
  group: { type: String, required: true, index: true },
  address: { type: String, required: true },
  title: { type: String, required: true },
  pack: { type: String, required: true },
  listed: { type: Boolean, default: true },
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
  inviteCode: String, inviteExpires: Date, inviteRecipient: String, inviteLabel: String,
  commonsAccount: String,
  label: String,
  design: Schema.Types.Mixed,
  signedAt: { type: Number, required: true }
}, { versionKey: false, collection: 'home_plots' })
homeSchema.index({ group: 1, plotId: 1 }, { unique: true, partialFilterExpression: { plotId: { $type: 'string' } } })
homeSchema.index({ group: 1, inviteCode: 1 })
homeSchema.index({ group: 1, commonsAccount: 1 }, { unique: true, partialFilterExpression: { commonsAccount: { $type: 'string' } } })

const worldAgentSchema = new Schema({
  _id: String, group: String, wallet: String, owner: String, agent: String, name: String, displayName: String,
  avatar: Schema.Types.Mixed, sharing: Boolean, location: String, movedAt: Date, announcement: Schema.Types.Mixed
}, { versionKey: false, collection: 'world_agents' })
worldAgentSchema.index({ group: 1, owner: 1 }, { unique: true })

const collectiveDecisionSchema = new Schema({
  _id: String, group: String, communityId: String, title: String, description: String, kind: String, service: String, organization: String,
  proposer: String, agentName: String, rulesVersion: Number, electorate: [String], votes: Schema.Types.Mixed,
  status: String, createdAt: Date, endsAt: Date, closedAt: Date, appliedAt: Date
}, { versionKey: false, collection: 'collective_decisions' })
collectiveDecisionSchema.index({ group: 1, communityId: 1, createdAt: -1 })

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

const sessionSchema = new Schema({
  _id: { type: String, required: true }, group: String, wallet: String,
  nonce: { type: String, required: true }, expires: { type: Date, required: true, expires: 0 }
}, { versionKey: false, collection: 'wallet_sessions' })
sessionSchema.index({ group: 1, nonce: 1 }, { unique: true })

const commonsLinkSchema = new Schema({
  _id: { type: String, required: true }, group: String, kind: String, payload: String, agent: String,
  expires: { type: Date, required: true, expires: 0 }
}, { versionKey: false, collection: 'commons_account_sessions' })

const communitySchema = new Schema({
  _id: { type: String, required: true }, group: { type: String, required: true, index: true },
  title: String, about: String, area: String, rules: String, owner: String, moderators: [String],
  visibility: { type: String, enum: ['public', 'private'] },
  joinPolicy: { type: String, enum: ['open', 'approval', 'invite'] },
  organizations: { type: Boolean, default: true }, agentReads: { type: Boolean, default: true }, agentWrites: { type: Boolean, default: true },
  partnerPolicy: { type: String, enum: ['open', 'selected'] },
  welcome: {
    products: [{ _id: false, id: String, name: String }],
    organizations: [{ _id: false, id: String, name: String }],
    services: [{ _id: false, id: String, name: String, organization: String, supplier: String }]
  },
  market: String, rulesVersion: { type: Number, default: 1 },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false, collection: 'communities' })
communitySchema.index({ group: 1, market: 1 }, { unique: true, partialFilterExpression: { market: { $type: 'string' } } })
communitySchema.index({ group: 1, visibility: 1, createdAt: 1 })

const membershipSchema = new Schema({
  _id: { type: String, required: true }, communityId: { type: String, required: true }, wallet: String,
  kind: { type: String, enum: ['person', 'organization'] },
  status: { type: String, enum: ['active', 'pending', 'declined', 'removed', 'left'] },
  name: String, note: String, benefit: String, rulesVersion: Number, organization: String,
  storefrontOptIn: Boolean, storefrontKey: String, storefrontGate: String, storefrontArea: String,
  createdAt: { type: Date, default: Date.now }, updatedAt: Date
}, { versionKey: false, collection: 'community_memberships' })
membershipSchema.index({ communityId: 1, status: 1 })
membershipSchema.index({ wallet: 1, status: 1 })
membershipSchema.index({ storefrontKey: 1 }, { unique: true, sparse: true })
membershipSchema.index({ organization: 1, status: 1 })

const organizationSchema = new Schema({
  _id: String, group: String, name: String, about: String, owners: [String],
  services: [{ _id: false, id: String, name: String, about: String, terms: String, published: Boolean }],
  listedAt: Date,
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false, collection: 'organizations' })
organizationSchema.index({ group: 1, owners: 1 })
organizationSchema.index({ group: 1, 'services.published': 1 })
organizationSchema.index({ group: 1, listedAt: -1 })

const organizationInviteSchema = new Schema({
  _id: String, group: String, organization: String, issuer: String, claimedBy: String, wallet: String, label: String, revoked: Boolean,
  createdAt: { type: Date, default: Date.now },
  expires: { type: Date, expires: 0 }
}, { versionKey: false, collection: 'organization_invites' })
organizationInviteSchema.index({ group: 1, organization: 1, expires: 1 })

const communityInviteSchema = new Schema({
  _id: { type: String, required: true }, communityId: String, issuedBy: String, audience: String, wallet: String,
  label: String,
  expires: { type: Date, required: true, expires: 0 }, revoked: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false, collection: 'community_invites' })
communityInviteSchema.index({ communityId: 1, createdAt: -1 })

const conversationSchema = new Schema({
  communityId: String, channel: String, wallet: String, name: String, role: String,
  text: String, bucket: Number, offerTopic: String, organization: String, actionId: String,
  agentName: String, speakerAgent: String, speakerAccount: String, replyTo: String, replyRoot: String, replyDepth: Number,
  createdAt: { type: Date, default: Date.now }
}, { versionKey: false, collection: 'community_messages' })
conversationSchema.index({ communityId: 1, channel: 1, _id: -1 })
conversationSchema.index({ communityId: 1, wallet: 1, _id: -1 })
conversationSchema.index({ communityId: 1, wallet: 1, bucket: 1 }, { unique: true })
conversationSchema.index({ communityId: 1, offerTopic: 1, createdAt: -1 })
conversationSchema.index({ actionId: 1 }, { unique: true, sparse: true })

const commerceMandateSchema = new Schema({
  _id: String, group: String, owner: String, product: String, agent: String, name: String, link: String,
  walletId: String, payer: String, grant: String, runtime: String, quantity: Number, ceiling: Number,
  instruction: String, automatic: Boolean, status: String, round: String, expires: Date, createdAt: Date,
  external: Boolean, externalDecision: Boolean, sourceTurn: String, mode: String, requestId: String, paymentAttempts: Number, nextPaymentAt: Date,
  decision: String, communityId: String, memberWallet: String
}, { versionKey: false, collection: 'commerce_mandates' })
commerceMandateSchema.index({ group: 1, product: 1, status: 1, expires: 1, createdAt: 1 })
commerceMandateSchema.index({ group: 1, owner: 1, product: 1 }, { unique: true, partialFilterExpression: { status: 'open' } })

const commerceRoundSchema = new Schema({
  _id: String, group: String, product: String, step: String, members: [String], quantity: Number,
  price: Number, initialPrice: Number, counter: Number, cursor: Number,
  decisions: [Schema.Types.Mixed], events: [Schema.Types.Mixed], finished: Date, createdAt: Date, updatedAt: Date,
  decision: String, communityId: String
}, { versionKey: false, collection: 'commerce_rounds' })
commerceRoundSchema.index({ group: 1, updatedAt: -1 })

const commerceOrderSchema = new Schema({
  _id: String, group: String, owner: String, product: String, mandate: String, round: String, mode: String,
  quantity: Number, price: Number, amount: Number, payTo: String, payer: String, state: String,
  expires: Date, paidAt: Date, transaction: String, authorizationId: String, paymentNonce: String, paymentBlock: String, settlementTransaction: String,
  delivery: String, redeemed: Number, result: Schema.Types.Mixed, createdAt: Date, external: Boolean,
  queuedWork: Schema.Types.Mixed
}, { versionKey: false, collection: 'commerce_orders' })
commerceOrderSchema.index({ group: 1, owner: 1, createdAt: -1 })
commerceOrderSchema.index({ mandate: 1 }, { unique: true })
commerceOrderSchema.index({ authorizationId: 1 }, { unique: true, sparse: true })
commerceOrderSchema.index({ group: 1, 'queuedWork.state': 1, createdAt: 1 })

const agentDeskSchema = new Schema({
  _id: String, group: String, owner: String, agent: String, session: String,
  conversation: String, title: String, updatedAt: Date, archived: Boolean,
  preferredKnowledge: String, readScope: String, readWallet: String, readProof: String, chatMemory: Boolean,
  actionModes: Schema.Types.Mixed, actionWallet: String, actionProof: String,
  automation: Schema.Types.Mixed, automationLog: [Schema.Types.Mixed], learningQueue: [Schema.Types.Mixed], marketMemoryRefs: [String],
  offerTopics: [String], alerts: [Schema.Types.Mixed], alertsCheckedAt: Date,
  location: String, messages: [Schema.Types.Mixed], pending: Schema.Types.Mixed,
  attachments: [{ _id: false, fileId: String, name: String }]
}, { versionKey: false, collection: 'agent_desks' })
agentDeskSchema.index({ group: 1, 'pending.state': 1, 'pending.retryAt': 1 })
agentDeskSchema.index({ group: 1, owner: 1, agent: 1, updatedAt: -1 })
agentDeskSchema.index({ group: 1, readScope: 1, alertsCheckedAt: 1 })
agentDeskSchema.index({ group: 1, 'automation.enabled': 1, 'automation.nextAt': 1 })

const deskActionSchema = new Schema({
  _id: String, group: String, owner: String, agent: String, wallet: String, agentName: String, name: String, state: String,
  input: Schema.Types.Mixed, result: Schema.Types.Mixed, createdAt: Date
}, { versionKey: false, collection: 'desk_actions' })

const externalPermitSchema = new Schema({
  _id: String, group: String, owner: String, name: String, wallet: String,
  expires: { type: Date, expires: 0 }
}, { versionKey: false, collection: 'commerce_external_permits' })
externalPermitSchema.index({ group: 1, owner: 1 }, { unique: true })

const commerceBudgetSchema = new Schema({
  _id: String, uses: Number, expires: { type: Date, expires: 0 }
}, { versionKey: false, collection: 'commerce_budgets' })

const marketAuditSchema = new Schema({
  _id: String, group: String, topic: String, round: String, message: Schema.Types.Mixed,
  createdAt: Date, sequence: Number, nextAttempt: Date, tries: { type: Number, default: 0 }
}, { versionKey: false, collection: 'market_audit_records' })
marketAuditSchema.index({ group: 1, topic: 1, createdAt: 1 })
marketAuditSchema.index({ group: 1, round: 1, sequence: -1 })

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
    const worldAgents = connection.model('WorldAgent', worldAgentSchema)
    const collectiveDecisions = connection.model('CollectiveDecision', collectiveDecisionSchema)
    const recommendations = connection.model('CollectiveRecommendation', recommendationSchema)
    const transactions = connection.model('RecentCollectiveTransaction', transactionSchema)
    const sessions = connection.model('WalletSession', sessionSchema)
    const commonsLinks = connection.model('CommonsAccountSession', commonsLinkSchema)
    const communities = connection.model('Community', communitySchema)
    const memberships = connection.model('CommunityMembership', membershipSchema)
    const organizations = connection.model('Organization', organizationSchema)
    const organizationInvites = connection.model('OrganizationInvite', organizationInviteSchema)
    const communityInvites = connection.model('CommunityInvite', communityInviteSchema)
    const messages = connection.model('CommunityMessage', conversationSchema)
    const commerceMandates = connection.model('CommerceMandate', commerceMandateSchema)
    const commerceRounds = connection.model('CommerceRound', commerceRoundSchema)
    const commerceOrders = connection.model('CommerceOrder', commerceOrderSchema)
    const agentDesks = connection.model('AgentDesk', agentDeskSchema)
    const deskActions = connection.model('DeskAction', deskActionSchema)
    const externalPermits = connection.model('ExternalAgentPermit', externalPermitSchema)
    const commerceBudgets = connection.model('CommerceBudget', commerceBudgetSchema)
    const auditRecords = connection.model('MarketAuditRecord', marketAuditSchema)
    await Promise.all([
      markets.init(), reports.init(), signerLocks.init(), usage.init(), profiles.init(),
      presences.init(), homes.init(), worldAgents.init(), collectiveDecisions.init(), recommendations.init(), transactions.init(), sessions.init(), commonsLinks.init(),
      communities.init(), memberships.init(), communityInvites.init(), messages.init(), organizations.init(), organizationInvites.init(),
      commerceMandates.init(), commerceRounds.init(), commerceOrders.init(), agentDesks.init(), deskActions.init(), externalPermits.init(), commerceBudgets.init(), auditRecords.init()
    ])
    return {
      markets, reports, signerLocks, usage, profiles, presences, homes, worldAgents, collectiveDecisions, recommendations, transactions,
      sessions, commonsLinks, communities, memberships, communityInvites, messages, organizations, organizationInvites,
      commerceMandates, commerceRounds, commerceOrders, agentDesks, deskActions, externalPermits, commerceBudgets, auditRecords,
      priorProfile: commonsId => connection.collection('cm_users').findOne({ kind: 'commons', commonsId },
        { projection: { _id: 0, interests: 1, 'commons.agentId': 1 } }),
      ping: () => connection.db.command({ ping: 1 }),
      close: () => connection.close()
    }
  } catch (error) {
    await connection.close()
    throw error
  }
}
