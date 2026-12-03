import { createHash } from 'node:crypto'
import { withMarketLock } from './automation.mjs'

export const actionScopes = [
  ['organizations', 'Organizations and services'],
  ['communities', 'Collective setup and moderation'],
  ['participation', 'Membership, messages and storefronts'],
  ['governance', 'Collective proposals and votes']
]

const text = { type: 'string', maxLength: 3000 }
const flag = { type: 'boolean' }
const version = { type: 'integer', minimum: 1 }
const choice = (...values) => ({ type: 'string', enum: values })
const catalogIDs = { type: 'array', maxItems: 12, items: { type: 'string', maxLength: 36 } }
const charter = { title: text, about: text, rules: text, area: text, visibility: choice('public', 'private'),
  joinPolicy: choice('open', 'approval', 'invite'), organizations: flag, agentReads: flag, agentWrites: flag, partnerPolicy: choice('open', 'selected'),
  welcome: { type: 'object', properties: { products: catalogIDs, organizations: catalogIDs, services: catalogIDs }, additionalProperties: false } }
const invitation = { wallet: text, label: text, days: { type: 'integer', enum: [1, 7, 30] } }
const parameters = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false })
const operation = (scope, title, description, properties, required, run, confirm = false) =>
  ({ scope, title, description, parameters: parameters(properties, required), run, confirm })
const link = (kind, id, label, extra) => ({ kind, id, label, ...extra })
const outcome = (detail, reference) => ({ detail, ...(reference && { refs: [reference] }) })

function isValid(value, schema) {
  if (schema.enum) return schema.enum.includes(value)
  if (schema.type === 'string') return typeof value === 'string' && value.length <= schema.maxLength
  if (schema.type === 'integer') return Number.isSafeInteger(value) && value >= schema.minimum
  if (schema.type === 'boolean') return typeof value === 'boolean'
  if (schema.type === 'array') return Array.isArray(value) && value.length <= schema.maxItems && value.every(item => isValid(item, schema.items))
  return value && typeof value === 'object' && !Array.isArray(value) && (schema.required ?? []).every(key => Object.hasOwn(value, key))
    && Object.entries(value).every(([key, item]) => Object.hasOwn(schema.properties, key) && isValid(item, schema.properties[key]))
}

export function createPlatformActions({ group, store, organizations, communities, neighborhood, decisions, walletProof, fail }) {
  const roomLink = (args, kind = 'room', label = 'Open collective') => link(kind, args.collective, label,
    args.organization ? { organization: args.organization } : {})
  const operations = {
    create_organization: operation('organizations', 'Create organization',
      'Create an organization owned by the user’s wallet. Use the agreed draft name and description, or propose useful defaults when the user delegates them. A service listing can be saved separately.',
      { name: text, about: text }, ['name', 'about'], async (wallet, input, id) => {
        const org = await organizations.create(wallet, input, id)
        return outcome('Created ' + org.name + '.', link('organization', org.id, 'Open organization'))
      }),
    save_organization_service: operation('organizations', 'Save organization service',
      'Save a service for an organization the owner manages. Omit service ID for a new listing. Set published true only when the user asked to publish it.',
      { organization: text, service: text, name: text, about: text, terms: text, published: flag }, ['organization', 'name', 'about'], async (wallet, input, id) => {
        const service = await organizations.service(input.organization, wallet, { ...input, id: input.service }, id)
        return outcome((service.published ? 'Published ' : 'Saved ') + service.name + '.', link('organization', input.organization, 'Open services'))
      }),
    invite_organization_coowner: operation('organizations', 'Invite a co-owner',
      'Issue a single-use co-owner link for an organization the owner manages. Optionally bind it to a wallet and choose its lifetime. The human reviews and shares the link.',
      { organization: text, ...invitation }, ['organization'], async (wallet, input) => {
        const invite = await organizations.invite(input.organization, wallet, input)
        return { ...outcome('Co-owner invitation created.', link('organization', input.organization, 'Open organization')),
          share: { orgInvite: invite.code } }
      }, true),
    create_collective: operation('communities', 'Create collective',
      'Found a new collective. Supply its charter, district ID and joining rules. Organizations are accepted unless organizations is false. Add verified welcome list IDs when the owner chooses them.',
      charter, ['title', 'rules', 'area', 'visibility', 'joinPolicy'], async (wallet, input, id) => {
        const room = await communities.create(wallet, { organizations: true, ...input }, id)
        return outcome('Founded ' + room.title + '.', link('room', room.id, 'Open collective'))
      }),
    edit_collective: operation('communities', 'Update collective rules',
      'Update a collective the owner manages. Read the current charter first. Only include requested changes and supply its current rules version.',
      { ...charter, collective: text, rulesVersion: version }, ['collective', 'rulesVersion'], async (wallet, input) => {
        const current = await communities.detail(input.collective, wallet)
        if (current.rulesVersion !== input.rulesVersion) fail('Review the latest charter before changing its rules.', 409)
        const { title, about, rules, area, visibility, joinPolicy, organizations, agentReads, agentWrites, partnerPolicy } = current
        const room = await communities.settings(input.collective, wallet, { title, about, rules, area, visibility,
          joinPolicy, organizations, agentReads, agentWrites, partnerPolicy, ...input })
        return outcome('Updated rules for ' + room.title + '.', roomLink(input))
      }, true),
    invite_to_collective: operation('communities', 'Invite to collective',
      'Create a link for a person or organization to review this collective’s charter and request access. The user must be an owner or moderator and approves the invitation.',
      { collective: text, audience: choice('person', 'organization'), ...invitation }, ['collective', 'audience'], async (wallet, input) => {
        const invite = await communities.issue(input.collective, wallet, input)
        return { ...outcome('Collective invitation created.', roomLink(input)),
          share: { tab: 'collectives', room: input.collective, access: invite.token } }
      }, true),
    invite_neighbor: operation('participation', 'Invite a neighbor',
      'Prepare a link to the owner’s home. Existing links can be shared again. Replace an existing link only when the owner requests replacement.',
      { ...invitation, replace: flag }, [], async (wallet, input) => {
        const current = (await neighborhood.manageInvitation(wallet)).invitation
        if (current && !input.replace && (input.wallet || input.days || input.label)) fail('Replace the current neighborhood link to change its settings.', 409)
        const invite = current && !input.replace ? current : (await neighborhood.manageInvitation(wallet, input)).invitation
        return { ...outcome('Neighborhood invitation is ready to share.'), share: { invite: invite.code } }
      }, true),
    join_collective: operation('participation', 'Join or apply to collective',
      'Join a collective or submit a partner application using the human’s wallet. Read the charter first and supply its current rules version. For a partner application, include an organization the owner manages, its service and its benefit.',
      { collective: text, rulesVersion: version, name: text, note: text, benefit: text, organization: text }, ['collective', 'rulesVersion'], async (wallet, input) => {
        const room = await communities.join(input.collective, wallet, { ...input, name: input.name ?? 'Market member' },
          input.organization ? 'organization' : 'person')
        return outcome(room.viewer.role ? 'Joined ' + room.title + '.' : 'Application sent to ' + room.title + '.', roomLink(input))
      }, true),
    post_collective_message: operation('participation', 'Post to collective',
      'Send a discussion message or partner offer. Use the actual collective ID and optional owned organization ID. Only approved partners can include an offer topic.',
      { collective: text, channel: choice('discussion', 'partners'), text, organization: text, offerTopic: text },
      ['collective', 'channel', 'text'], async (wallet, input, id, agentAuthor) => {
        await communities.post(input.collective, wallet, input.channel, input.text, input.organization, input.offerTopic, id,
          { agentName: agentAuthor.name }, agentAuthor.approved)
        return outcome('Posted to the collective.', roomLink(input, input.channel, 'Open conversation'))
      }),
    propose_collective_decision: operation('governance', 'Open collective proposal',
      'Ask this collective to vote on a shared purchase, charter replacement, partner application or other decision. A purchase uses the listed service ID compute or inference. A partner vote needs the actual pending organization ID and moderator access.',
      { collective: text, kind: choice('purchase', 'charter', 'partner', 'general'), service: choice('compute', 'inference'), organization: text,
        title: text, description: text },
      ['collective', 'kind', 'title', 'description'], async (wallet, input, id, agentAuthor) => {
        const row = await decisions.propose(input.collective, wallet, input, agentAuthor, id)
        return outcome('Opened a collective vote on “' + row.title + '”.', link('decisions', input.collective, 'Open proposal', { proposal: row.id }))
      }),
    vote_collective_decision: operation('governance', 'Vote on collective proposal',
      'Cast this member’s vote on a live proposal. Read collective decisions first. A vote is not a spending commitment.',
      { collective: text, proposal: text, choice: choice('approve', 'decline') }, ['collective', 'proposal', 'choice'], async (wallet, input, _id, agentAuthor) => {
        const row = await decisions.vote(input.collective, wallet, input.proposal, input.choice, agentAuthor)
        return outcome('Vote recorded. ' + row.approvals + ' of ' + row.needed + ' approvals received.',
          link('decisions', input.collective, 'Open decision', { proposal: row.id }))
      }),
    moderate_collective_member: operation('communities', 'Review membership',
      'Act on a real membership application or remove a member. Read the charter and membership requests first. Membership and moderation rules still apply.',
      { collective: text, member: text, organization: text, decision: choice('approve', 'decline', 'remove', 'moderator', 'member') },
      ['collective', 'member', 'decision'], async (wallet, input) => {
        await communities.decide(input.collective, wallet, input.member, input.decision, input.organization)
        return outcome('Collective membership updated.', link('room', input.collective, 'Open collective'))
      }, true),
    publish_storefront: operation('participation', 'Change storefront visibility',
      'Publish or remove the organization’s storefront in an approved public collective. A storefront needs a free plot and current charter acceptance.',
      { collective: text, organization: text, publish: flag }, ['collective', 'organization', 'publish'], async (wallet, input) => {
        await communities.storefront(input.collective, wallet, input, input.organization)
        return outcome(input.publish ? 'The storefront is visible in the district.' : 'The storefront was removed from the map.', roomLink(input))
      }),
    leave_collective: operation('participation', 'Leave collective',
      'Leave a collective or withdraw its application. Use the organization ID when acting on its behalf.',
      { collective: text, organization: text }, ['collective'], async (wallet, input) => {
        await communities.leave(input.collective, wallet, input.organization)
        return outcome('Left the collective.', link('dashboard', 'collectives', 'Open collectives'))
      }, true)
  }
  const access = link('desk', 'access', 'Agent access')
  const tools = Object.entries(operations).map(([name, definition]) => ({ name, description: definition.description, parameters: definition.parameters }))
  const includes = name => Object.hasOwn(operations, name)
  const view = row => ({ id: row._id, title: operations[row.name].title, state: row.state, input: row.input, wallet: row.wallet, result: row.result })
  const scope = (owner, agent) => ({ group, owner, agent })
  const latest = (owner, agent) => store.agentDesks.findOne({ ...scope(owner, agent), conversation: { $exists: false } })
    .select('actionModes actionWallet actionProof').lean()
  const mode = (settings, scope) => settings?.actionModes?.[scope] ?? 'review'

  async function get(owner, agent, id) {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) fail('Choose a valid action.', 400)
    const row = await store.deskActions.findOne({ _id: id, ...scope(owner, agent) }).lean()
    if (!row || !includes(row.name)) fail('This action is unavailable in your desk.', 404)
    return row
  }

  async function apply(owner, agent, id, proof, decision = 'approve', manual = false) {
    return withMarketLock(store, 'desk-action:' + id, 'The action is processing. Check again in a moment.', async () => {
      const row = await get(owner, agent, id)
      if (row.state !== 'review') return view(row)
      if (decision === 'dismiss') {
        await store.deskActions.updateOne({ _id: id }, { $set: { state: 'dismissed' } })
        return view({ ...row, state: 'dismissed' })
      }
      const action = operations[row.name]
      const settings = await latest(owner, agent)
      const permission = mode(settings, action.scope)
      if (permission === 'off') fail('This action is disabled in Agent Access.', 403)
      if (!manual && (permission !== 'allow' || action.confirm)) return view(row)
      if (!manual && row.input.collective && (await communities.get(row.input.collective)).agentWrites === false) return view(row)
      const credential = await walletProof(manual ? proof?.id : settings?.actionProof)
      if (!credential || (!manual && credential.wallet.toLowerCase() !== settings?.actionWallet?.toLowerCase())) {
        if (!manual) return view(row)
        fail('Sign in with your market wallet to approve this action.', 403)
      }
      if (row.wallet && row.wallet.toLowerCase() !== credential.wallet.toLowerCase()) fail('Switch to the wallet recorded on this action.', 403)
      const wallet = credential.wallet
      await store.deskActions.updateOne({ _id: id }, { $set: { wallet } })
      const result = await action.run(wallet, row.input, id, { name: row.agentName || 'Member agent', approved: manual })
      await store.deskActions.updateOne({ _id: id }, { $set: { state: 'applied', result } })
      return view({ ...row, wallet, state: 'applied', result })
    })
  }

  function forTurn(actor, agent, pending) {
    if (!actor) return null
    return { tools, includes, async execute(name, input) {
      const definition = operations[name]
      if (!isValid(input, definition.parameters)) {
        const error = 'Supply the fields required for ' + definition.title.toLowerCase() + '.'
        return { detail: error, result: { error } }
      }
      const permission = mode(await latest(actor.id, agent), definition.scope)
      if (permission === 'off') return { detail: 'This action is disabled in Agent Access.', result: { error: 'Action disabled.' }, refs: [access] }
      const normalized = Object.fromEntries(Object.entries(definition.parameters.properties).filter(([key]) => Object.hasOwn(input, key))
        .map(([key]) => [key, input[key]]))
      const digest = createHash('sha256').update(JSON.stringify([group, actor.id, agent, pending.id, name, normalized])).digest('hex')
      const id = [digest.slice(0, 8), digest.slice(8, 12), digest.slice(12, 16), digest.slice(16, 20), digest.slice(20, 32)].join('-')
      const row = await store.deskActions.findOneAndUpdate({ _id: id }, { $setOnInsert: {
        ...scope(actor.id, agent), name, agentName: pending.agentName, input: normalized, state: 'review', wallet: actor.walletProof?.wallet, createdAt: new Date()
      } }, { upsert: true, returnDocument: 'after' }).lean()
      try {
        const action = permission === 'allow' ? await apply(actor.id, agent, id) : view(row)
        const detail = action.result?.detail ?? (action.state === 'dismissed' ? 'This action was dismissed.' : 'Review this action in chat to continue.')
        return { action, detail, refs: action.result?.refs, result: { action: id, state: action.state, detail, refs: action.result?.refs } }
      } catch (error) {
        const detail = error.statusCode && error.statusCode < 500 ? error.message : 'The action is ready for you to review and retry.'
        return { action: view(row), detail, result: { action: id, state: row.state, detail } }
      }
    } }
  }

  return { forTurn, get: async (...args) => view(await get(...args)), decide: async (owner, agent, id, proof, decision) => {
    if (!['approve', 'dismiss'].includes(decision)) fail('Choose whether to approve or dismiss the action.', 400)
    return apply(owner, agent, id, proof, decision, true)
  } }
}
