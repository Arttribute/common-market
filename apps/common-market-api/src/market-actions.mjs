import { createHash } from 'node:crypto'
import { withMarketLock } from './automation.mjs'
import { isCollectiveId } from './communities.mjs'
import { areaFor } from '@common-market/core/areas.js'
import { discussionPostRequest, forumAudience, namedDiscussionPost } from './market-agent-tools.mjs'

export const actionScopes = [
  ['organizations', 'Organizations and services'],
  ['communities', 'Collective setup and moderation'],
  ['participation', 'Membership, partner messages and storefronts'],
  ['discussion', 'Collective discussion posts'],
  ['moderation', 'Personal membership requests'],
  ['governance', 'Collective proposals and votes'],
  ['announcements', 'Public district announcements']
]

const text = { type: 'string', maxLength: 3000 }
const flag = { type: 'boolean' }
const version = { type: 'integer', minimum: 1 }
const choice = (...values) => ({ type: 'string', enum: values })
const catalogIDs = { type: 'array', maxItems: 12, items: { type: 'string', maxLength: 36 } }
const charterDetails = { title: text, about: text, rules: text, area: text, visibility: choice('public', 'private'),
  joinPolicy: choice('open', 'approval', 'invite'), organizations: flag, agentReads: flag, agentWrites: flag, partnerPolicy: choice('open', 'selected') }
const charter = { ...charterDetails, welcome: { type: 'object', properties: { products: catalogIDs, organizations: catalogIDs, services: catalogIDs }, additionalProperties: false } }
const invitation = { wallet: text, label: text, days: { type: 'integer', enum: [1, 7, 30] } }
const parameters = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false })
const operation = (scope, title, description, properties, required, run, confirm = false) =>
  ({ scope, title, description, parameters: parameters(properties, required), run, confirm })
const link = (kind, id, label, extra) => ({ kind, id, label, ...extra })
const outcome = (detail, reference) => ({ detail, ...(reference && { refs: [reference] }) })
const collectiveDirectory = link('dashboard', 'collectives', 'Browse collectives')
const personRoles = new Set(['owner', 'moderator', 'member'])

export function actionMode(settings, scope) {
  const modes = settings?.actionModes
  if (scope === 'discussion') return modes?.discussion ?? modes?.participation ?? 'direct'
  return modes?.[scope] ?? 'review'
}

const isDiscussionPost = (name, input) => name === 'post_to_forum' ? Boolean(input.collective)
  : name === 'post_collective_message' && input.channel === 'discussion' && !input.organization
const routineModeration = input => !input.organization && ['approve', 'decline'].includes(input.decision)

function isValid(value, schema) {
  if (schema.enum) return schema.enum.includes(value)
  if (schema.type === 'string') return typeof value === 'string' && value.length <= schema.maxLength
  if (schema.type === 'integer') return Number.isSafeInteger(value) && value >= schema.minimum
  if (schema.type === 'boolean') return typeof value === 'boolean'
  if (schema.type === 'array') return Array.isArray(value) && value.length <= schema.maxItems && value.every(item => isValid(item, schema.items))
  return value && typeof value === 'object' && !Array.isArray(value) && (schema.required ?? []).every(key => Object.hasOwn(value, key))
    && Object.entries(value).every(([key, item]) => Object.hasOwn(schema.properties, key) && isValid(item, schema.properties[key]))
}

export function createPlatformActions({ group, store, organizations, communities, neighborhood, decisions, sharedWorld, walletProof, catalog = () => [], fail }) {
  async function placement(actor, wallet, pending, requested, allowSquare = false) {
    const [regions, home] = await Promise.all([neighborhood.regions(), neighborhood.homeDistrict(wallet, actor)])
    const open = new Set(regions.map(region => region.id))
    if (allowSquare) open.add('square')
    const current = open.has(pending?.world?.area) ? pending.world.area : null
    const candidate = typeof requested === 'string' ? requested.trim().toLowerCase().replace(/\s+/g, '-') : ''
    const district = [...open].find(id => id === candidate || areaFor(id).label.toLowerCase().replace(/\s+/g, '-') === candidate)
    const instruction = pending?.text?.toLowerCase() ?? ''
    const named = district && [district, areaFor(district).label.toLowerCase()].some(word =>
      new RegExp('\\b' + word.replace(/-/g, '[- ]') + '\\b').test(instruction))
    const here = /\b(?:here|this (?:area|district|region))\b/.test(instruction)
    return (named && district) || (here && current) || (open.has(home) && home) || current || (open.has('east') ? 'east' : regions[0]?.id)
  }

  function createDefaults(input, product) {
    const visibility = input.visibility ?? 'public'
    return { ...input,
      ...(product && { title: input.title ?? product.name + ' Buying Group',
        about: input.about ?? 'Coordinate group purchases of ' + product.unit + 's from ' + product.name + '.',
        rules: input.rules ?? 'Members discuss terms and vote on shared purchases. Each member sets their own budget and approves their own payment.',
        welcome: input.welcome ?? { products: [product.id] } }),
      visibility, joinPolicy: input.joinPolicy ?? (visibility === 'private' ? 'invite' : 'open'),
      organizations: input.organizations ?? true, agentReads: input.agentReads ?? true, agentWrites: input.agentWrites ?? true }
  }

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
      'Found a new collective near the owner’s home. Supply a title and charter. Omit area unless the owner names a district. Keep agent reading and delegated actions enabled unless the owner requested restrictions. For a collective to bargain for compute or inference, use start_collective_bargain.',
      charter, ['title', 'rules'], async (wallet, input, id) => {
        const room = await communities.create(wallet, input, id)
        return outcome('Founded ' + room.title + ' in ' + areaFor(room.area).label + '.', link('room', room.id, 'Open collective', { area: room.area }))
      }),
    edit_collective: operation('communities', 'Update collective rules',
      'Update a collective the owner manages. Read the current charter and supply its rules version. Only include requested changes. For a request to move the collective near the owner, set area to home. Leave area out when the hall should stay in place.',
      { ...charter, collective: text, rulesVersion: version }, ['collective', 'rulesVersion'], async (wallet, input) => {
        const current = await communities.detail(input.collective, wallet)
        if (current.rulesVersion !== input.rulesVersion) fail('Review the latest charter before changing its rules.', 409)
        const { title, about, rules, area, visibility, joinPolicy, organizations, agentReads, agentWrites, partnerPolicy } = current
        const room = await communities.settings(input.collective, wallet, { title, about, rules, area, visibility,
          joinPolicy, organizations, agentReads, agentWrites, partnerPolicy, ...input })
        return outcome(input.area && input.area !== area ? 'Moved ' + room.title + ' to ' + areaFor(room.area).label + '.' : 'Updated rules for ' + room.title + '.',
          link('room', room.id, 'Open collective', { area: room.area }))
      }, true),
    start_collective_bargain: operation(['participation', 'governance'], 'Start collective bargaining',
      'Open a purchase vote and a discussion for Common OS compute or CommonRouter inference. Set create true if the owner asks to found a group. Omit charter settings the owner did not request. The selected service is automatically welcomed. Otherwise use the current or recently founded collective, or give an actual collective ID. This opens a vote and does not place an order.',
      { ...charterDetails, service: choice('compute', 'inference'), collective: text, create: flag }, ['service'], async (wallet, input, id, agentAuthor) => {
        const product = catalog().find(item => item.id === input.service)
        if (!product) fail('This supplier is unavailable.', 404)
        const room = input.create ? await communities.create(wallet, input, id) : await communities.get(input.collective)
        const collective = input.create ? room.id : input.collective
        const label = product.unit + 's from ' + product.name
        const { proposal: ballot, started } = await decisions.openPurchase(collective, wallet, product, agentAuthor, id)
        if (started) await communities.post(collective, wallet, 'discussion', 'We’re proposing a group buy for ' + label + '. What quantity and terms would make it worthwhile for you?',
          undefined, undefined, id, { agentName: agentAuthor.name }, agentAuthor.approved)
        return { detail: (input.create ? 'Founded ' + room.title + ' in ' + areaFor(room.area).label + ' and opened a purchase vote.'
          : started ? 'Opened a purchase vote in ' + room.title + '.' : 'Found the existing purchase proposal in ' + room.title + '.') + ' Members can discuss the terms. The supplier starts bargaining when enough funded buyers join.',
        refs: [link('bargain', collective, 'Open purchase vote', { proposal: ballot.id, area: room.area, service: product.id }),
          link('decisions', collective, 'View collective decision', { proposal: ballot.id, area: room.area }),
          link('discussion', collective, 'Open discussion', { area: room.area }), link('room', collective, 'Open collective', { area: room.area })] }
      }),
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
      'Post to a collective discussion or partner desk. Omit the collective ID to use the open collective. Sending an authorized post works independently of reading earlier messages. A partner offer requires its organization.',
      { collective: text, collectiveTitle: { type: 'string', maxLength: 64 }, channel: choice('discussion', 'partners'), text, organization: text, offerTopic: text },
      ['channel', 'text'], async (wallet, input, id, agentAuthor) => {
        await communities.post(input.collective, wallet, input.channel, input.text, input.organization, input.offerTopic, id,
          { agentName: agentAuthor.name }, agentAuthor.approved)
        return outcome('Posted in ' + (input.roomTitle ?? 'the collective') + '.', roomLink(input, input.channel, 'Open conversation'))
      }),
    post_to_forum: operation('announcements', 'Post to the forum',
      'Use for an unqualified request to post to the discussion forum, or a request to post in the public district forum. Write a useful short original message if they leave the wording to you. Use post_collective_message instead when the user names a collective or its member discussion. Member reading access is not needed to post.',
      { text: { type: 'string', maxLength: 240 } }, ['text'], async (wallet, input, id, author) => {
        if (input.collective) return operations.post_collective_message.run(wallet, { ...input, channel: 'discussion' }, id, author)
        const post = await sharedWorld.announce(author.owner, author.agent, wallet, input.area, input.text, id, author.name)
        return outcome('Posted publicly in ' + areaFor(input.area).label + '.', link('district-forum', input.area, 'Open public post', { post }))
      }),
    announce_in_district: operation('announcements', 'Make a public announcement',
      'Say a short message publicly in a town district only when the owner asks for a public announcement. Everyone viewing that district can see it. Never publish direct chats or members’ discussions. Use the current district, or name a different district only when the owner asks.',
      { text: { type: 'string', maxLength: 240 }, area: text }, ['text'], async (wallet, input, id, author) => {
        const post = await sharedWorld.announce(author.owner, author.agent, wallet, input.area, input.text, id)
        return outcome('Announced publicly in ' + areaFor(input.area).label + '.', link('district-forum', input.area, 'Open public post', { post }))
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
      'Act on a real membership request. Read the charter and pending requests first. Routine personal approvals and declines can be delegated. Staff, removals and organization decisions require a human review.',
      { collective: text, member: text, organization: text, decision: choice('approve', 'decline', 'remove', 'moderator', 'member') },
      ['collective', 'member', 'decision'], async (wallet, input, _id, author) => {
        await communities.decide(input.collective, wallet, input.member, input.decision, input.organization, { pendingOnly: !author.approved })
        return outcome('Collective membership updated.', link('room', input.collective, 'Open collective'))
      }, input => !routineModeration(input)),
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
  const view = row => ({ id: row._id, title: row.name === 'post_to_forum' ? row.input.collective ? 'Post to collective discussion' : 'Post publicly in district forum'
    : operations[row.name].title, state: row.state, input: row.input, wallet: row.wallet, result: row.result })
  const scope = (owner, agent) => ({ group, owner, agent })
  const latest = (owner, agent) => store.agentDesks.findOne({ ...scope(owner, agent), conversation: { $exists: false } })
    .select('actionModes actionWallet actionProof').lean()
  const permissions = (settings, name, input) => {
    if (isDiscussionPost(name, input)) return [actionMode(settings, 'discussion')]
    if (name === 'moderate_collective_member' && routineModeration(input)) return [actionMode(settings, 'moderation')]
    const scopes = [operations[name].scope].flat()
    if (name === 'start_collective_bargain' && input.create) scopes.push('communities')
    return scopes.map(scope => actionMode(settings, scope))
  }

  async function prepare(name, input, actor, wallet, pending) {
    if (name === 'post_to_forum') {
      if (!discussionPostRequest(pending.text)) fail('Ask your agent to post to the forum or discussion.', 400)
      const audience = forumAudience(pending.text)
      if (audience === 'collective') fail('Use the selected collective’s discussion for this post.', 400)
      const collective = audience === 'district' ? null : pending.world?.collective
      if (collective) input = { ...input, collective }
      else input = { ...input, area: await placement(actor, wallet, { ...pending, text: pending.text + ' here' }, undefined, true) }
    }
    if (name === 'post_collective_message' && !input.collective) {
      if (input.collectiveTitle) {
        const explicit = namedDiscussionPost(pending.text)
        if (!explicit || explicit.collectiveTitle !== input.collectiveTitle) fail('Open the intended collective to post here.', 400)
        const result = await communities.agentDirectory(wallet, { query: explicit.collectiveTitle })
        const exact = result.rooms.filter(room => room.title.toLowerCase() === explicit.collectiveTitle.toLowerCase())
        const target = exact.find(room => room.id === pending.world?.collective) ?? (exact.length === 1 ? exact[0] : null)
        if (!target) fail('Open the intended collective to post here.', 400)
        input = { collective: target.id, channel: 'discussion', text: explicit.text }
      } else input = { ...input, collective: pending.world?.collective ?? pending.lastCollective }
    }
    if (name === 'start_collective_bargain') {
      const product = catalog().find(item => item.id === input.service)
      if (!product) fail('This supplier is unavailable.', 404)
      if (input.create) {
        const { collective, ...draft } = input
        input = createDefaults(draft, product)
      } else {
        input = { ...input, collective: input.collective || pending.world?.collective || pending.lastCollective }
        if (!input.collective) fail('Open a collective you belong to, or ask your agent to start a buying group near your home.', 400)
      }
    }
    if (name === 'create_collective') input = createDefaults(input)
    if (name === 'create_collective' || (name === 'start_collective_bargain' && input.create)) {
      input.area = await placement(actor, wallet, pending, input.area)
      await communities.validateCreation(input)
    }
    if (name === 'edit_collective' && input.area !== undefined) input.area = await placement(actor, wallet, pending, input.area)
    if (name === 'announce_in_district') {
      const request = pending.text ?? ''
      const publication = /\b(?:announce|broadcast|publicly|tell everyone|let everyone|say to (?:the|this) district|share (?:it |this |the message )?with (?:the|this) (?:district|region|neighborhood))\b/i
      const privateRequest = /\b(?:privately|keep (?:it|this) private|(?:never|do not|don['’]t)\s+(?:announce|broadcast|publish))\b/i
      if (!publication.test(request) || privateRequest.test(request)) {
        fail('Ask to make a public announcement before sharing a message with the district.', 400)
      }
      input.area = await placement(actor, wallet, { ...pending, text: request + ' here' }, input.area, true)
    }
    if (Object.hasOwn(input, 'collective')) {
      if (!isCollectiveId(input.collective)) fail('Choose a real collective to continue. The Forum is a landmark. Open an existing collective or start a new group.', 400)
      const room = await communities.detail(input.collective, wallet, undefined, input.organization)
      if (wallet && ['start_collective_bargain', 'propose_collective_decision', 'vote_collective_decision'].includes(name)
        && (!personRoles.has(room.viewer.role) || !room.viewer.acceptsRules)) fail('Join the collective and accept its current charter before opening a vote.', 403)
      if (name === 'post_collective_message' || name === 'post_to_forum') {
        if (wallet && (!room.viewer.role || isDiscussionPost(name, input) && room.viewer.role === 'organization')) fail('Join this collective to post in its discussion.', 403)
        if (wallet && !room.viewer.acceptsRules) fail('Accept the current charter before posting.', 403)
        input = { ...input, roomTitle: room.title }
      }
    }
    return input
  }

  async function get(owner, agent, id) {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) fail('Choose a valid action.', 400)
    const row = await store.deskActions.findOne({ _id: id, ...scope(owner, agent) }).lean()
    if (!row || !includes(row.name)) fail('This action is unavailable in your desk.', 404)
    return row
  }

  async function apply(owner, agent, id, proof, decision = 'approve', { manual = false, direct = false } = {}) {
    return withMarketLock(store, 'desk-action:' + id, 'The action is processing. Check again in a moment.', async () => {
      const row = await get(owner, agent, id)
      if (row.state !== 'review') return view(row)
      if (decision === 'dismiss') {
        await store.deskActions.updateOne({ _id: id }, { $set: { state: 'dismissed' } })
        return view({ ...row, state: 'dismissed' })
      }
      const action = operations[row.name]
      const settings = await latest(owner, agent)
      const modes = permissions(settings, row.name, row.input)
      if (modes.includes('off')) fail('This action is disabled in Agent Access.', 403)
      const confirmation = typeof action.confirm === 'function' ? action.confirm(row.input) : action.confirm
      const directPost = direct && isDiscussionPost(row.name, row.input) && modes.every(mode => ['direct', 'allow'].includes(mode))
      if (!manual && (confirmation || !directPost && modes.some(mode => mode !== 'allow'))) return view(row)
      const credential = await walletProof(manual || directPost ? proof?.id : settings?.actionProof)
      if (!credential || (!manual && !directPost && credential.wallet.toLowerCase() !== settings?.actionWallet?.toLowerCase())) {
        if (!manual) return view(row)
        fail('Sign in with your market wallet to approve this action.', 403)
      }
      if (row.wallet && row.wallet.toLowerCase() !== credential.wallet.toLowerCase()) fail('Switch to the wallet recorded on this action.', 403)
      const wallet = credential.wallet
      if (row.input.collective && !isCollectiveId(row.input.collective)) {
        const result = outcome('This draft needs an actual collective. Open a collective or ask your agent to start a local buying group.', collectiveDirectory)
        await store.deskActions.updateOne({ _id: id }, { $set: { state: 'needs-changes', result } })
        return view({ ...row, state: 'needs-changes', result })
      }
      if (row.name === 'create_collective' && !['east', 'west'].includes(row.input.area)
        && !(await neighborhood.regions()).some(region => region.id === row.input.area)) {
        const input = { ...createDefaults(row.input), area: await placement(owner, wallet, null) }
        const result = { detail: 'The hall is now set for ' + areaFor(input.area).label + '. Confirm the updated location to create the collective.' }
        await store.deskActions.updateOne({ _id: id }, { $set: { wallet, input, result } })
        return view({ ...row, wallet, input, result })
      }
      if (!manual && row.input.collective && (await communities.get(row.input.collective)).agentWrites === false) return view(row)
      await store.deskActions.updateOne({ _id: id }, { $set: { wallet } })
      const result = await action.run(wallet, row.input, id, { name: row.agentName || 'Member agent', approved: manual, owner, agent })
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
      const settings = await latest(actor.id, agent)
      const argumentsInOrder = Object.fromEntries(Object.entries(definition.parameters.properties).filter(([key]) => Object.hasOwn(input, key))
        .map(([key]) => [key, input[key]]))
      const wallet = (actor.walletProof ?? (settings?.actionProof && await walletProof(settings.actionProof)))?.wallet
      let normalized
      try { normalized = await prepare(name, argumentsInOrder, actor.id, wallet, pending) }
      catch (error) {
        const detail = error.statusCode < 500 ? error.message : 'The action could not be prepared. Try again shortly.'
        return { detail, result: { error: detail }, refs: name === 'start_collective_bargain' || name === 'post_to_forum' || argumentsInOrder.collective ? [collectiveDirectory] : undefined }
      }
      const modes = permissions(settings, name, normalized)
      if (modes.includes('off')) return { detail: 'This action is disabled in Agent Access.', result: { error: 'Action disabled.' }, refs: [access] }
      const scopedReply = pending.discussion?.engage && pending.discussion.collective === normalized.collective
      const discussion = isDiscussionPost(name, normalized) && (scopedReply || discussionPostRequest(pending.text))
      const targeted = discussion && forumAudience(pending.text) === 'collective'
      const addressed = discussion && (scopedReply || pending.text.toLowerCase().includes(normalized.roomTitle.toLowerCase())
        || normalized.collective === pending.world?.collective && (!targeted || /\b(?:this|our|the (?:current|open)) collective\b/i.test(pending.text)))
      const direct = addressed && Boolean(actor.walletProof)
      const actionArguments = name === 'post_to_forum' ? null : normalized
      const digest = createHash('sha256').update(JSON.stringify([group, actor.id, agent, pending.id, name, actionArguments])).digest('hex')
      const id = [digest.slice(0, 8), digest.slice(8, 12), digest.slice(12, 16), digest.slice(16, 20), digest.slice(20, 32)].join('-')
      const row = await store.deskActions.findOneAndUpdate({ _id: id }, { $setOnInsert: {
        ...scope(actor.id, agent), name, agentName: pending.agentName, input: normalized, state: 'review', wallet: actor.walletProof?.wallet, createdAt: new Date()
      } }, { upsert: true, returnDocument: 'after' }).lean()
      try {
        const action = direct || (!targeted || addressed) && modes.every(mode => mode === 'allow')
          ? await apply(actor.id, agent, id, direct ? actor.walletProof : undefined, 'approve', { direct }) : view(row)
        const detail = action.result?.detail ?? (action.state === 'dismissed' ? 'This action was dismissed.'
          : action.title + ' is ready for your approval in chat.')
        return { action, detail, refs: action.result?.refs, result: { action: id, state: action.state, detail, refs: action.result?.refs } }
      } catch (error) {
        const detail = error.statusCode && error.statusCode < 500 ? error.message : 'The action is ready for you to review and retry.'
        return { action: view(row), detail, result: { action: id, state: row.state, detail } }
      }
    } }
  }

  async function recent(owner, agent, ids) {
    if (!ids.length) return []
    const actions = await store.deskActions.find({ ...scope(owner, agent), _id: { $in: ids } }).sort({ createdAt: -1 }).limit(8).lean()
    return actions.filter(action => includes(action.name)).map(action => ({ name: action.name, state: action.state,
      title: action.input.title, area: action.input.area, collective: action.input.collective,
      result: action.result && { detail: action.result.detail, refs: action.result.refs } }))
  }

  return { forTurn, recent, get: async (...args) => view(await get(...args)), decide: async (owner, agent, id, proof, decision) => {
    if (!['approve', 'dismiss'].includes(decision)) fail('Choose whether to approve or dismiss the action.', 400)
    return apply(owner, agent, id, proof, decision, { manual: true })
  } }
}
