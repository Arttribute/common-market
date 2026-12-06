import { collectiveInterests } from './interests.js'
import { areaFor } from './areas.js'

const pendingSignIn = 'common-market-setup-agent'
const paths = {
  buyer: ['wallet', 'interests', 'agent', 'permissions', 'collective', 'buy'],
  supplier: ['wallet', 'organization', 'listing', 'partners']
}
const steps = {
  wallet: ['Connect your wallet', 'Sign a message to link your wallet to this town. The signature is free.'],
  interests: ['Choose your interests', 'We’ll use these to suggest collectives and buying opportunities. Your choices stay in this browser.'],
  agent: ['Connect your agent', 'Your Agent Commons agent can compare offers and help you buy with others.'],
  permissions: ['Set your agent’s permissions', 'Choose what your agent can read and when it can post in your collectives. Collective rules still apply.'],
  collective: ['Find your first collective', 'Review the charter of a group you’d like to buy with.'],
  buy: ['Find a group buy', 'See what members are buying or give your agent a budget to look for a deal.'],
  organization: ['Create your organization', 'Set up a profile for your business, institution or shared organization.'],
  listing: ['List a service', 'Give collectives enough detail to know whether your service is a fit.'],
  partners: ['Find collectives to serve', 'Review a collective’s charter and apply to work with its members. Each collective decides which organizations it welcomes.']
}

export function createOnboarding({
  node, button, choice, inlineForm, modal, close, isOpen, api, context, refresh, signIn, interestsFields, saveInterests,
  commonsLink, beginAgentSignIn, selectAgent, directory, joinFields, joinCollective, browseCollectives,
  browseBuys, authorizeBuy, fundAgent, organizations, organizationFields, serviceFields, createOrganization, saveService, openSupplier
}) {
  const progress = new Map()
  let role = 'buyer'

  const storageKey = () => 'common-market-setup:' + (context().wallet?.toLowerCase() ?? 'visitor')

  function preferences() {
    const key = storageKey()
    if (!progress.has(key)) {
      try { progress.set(key, JSON.parse(localStorage.getItem(key)) ?? {}) }
      catch { progress.set(key, {}) }
    }
    return progress.get(key)
  }

  function save(changes) {
    const saved = preferences()
    Object.assign(saved, changes)
    try { localStorage.setItem(storageKey(), JSON.stringify(saved)) } catch { /* Setup still works in the current tab. */ }
    refresh()
  }

  function currentRole() { return preferences().role }
  function finishedBuying() { save({ buyerStarted: true }) }

  function nextStep(kind = currentRole() ?? 'buyer') {
    const state = context()
    if (!state.wallet) return 'wallet'
    if (kind === 'supplier') {
      const org = state.organizations?.[0]
      if (!org) return 'organization'
      if (!org.services.some(service => service.published)) return 'listing'
      return org.affiliations?.length ? null : 'partners'
    }
    if (!state.interests.length) return 'interests'
    if (!state.agent || !state.account?.verified) return 'agent'
    if (preferences().agentAccess !== state.account.id + ':' + state.agent.id) return 'permissions'
    if (!state.memberships.some(room => !room.organization)) return 'collective'
    return preferences().buyerStarted ? null : 'buy'
  }

  function shell(step) {
    const position = paths[role].indexOf(step)
    const content = node('div', { class: 'form' })
    modal(heading(step), node('div', { class: 'onboarding form' },
      node('div', { class: 'onboarding-progress' },
        node('small', {}, (role === 'supplier' ? 'Supplier setup' : 'Buyer setup') + ' · Step ' + (position + 1) + ' of ' + paths[role].length),
        node('div', { class: 'onboarding-rail', 'aria-hidden': 'true' },
          paths[role].map((_, index) => node('i', { class: index <= position ? 'is-reached' : '' })))),
      node('p', {}, steps[step][1]), content,
      node('div', { class: 'form-actions' }, button('Finish later', close, 'ghost'))))
    return content
  }

  function heading(step) {
    return step === 'wallet' && context().walletConnected ? 'Sign in with your wallet' : steps[step][0]
  }

  async function load(content, read, paint) {
    content.replaceChildren(node('p', { role: 'status' }, 'Loading…'))
    try {
      const result = await read()
      if (isOpen(content)) paint(result)
    } catch (error) {
      if (isOpen(content)) content.replaceChildren(node('p', { role: 'status' }, error.message),
        button('Try again', () => load(content, read, paint), 'outline'))
    }
  }

  function welcome() {
    modal('Welcome to Common Market', node('div', { class: 'onboarding form' },
      node('p', {}, 'What would you like to do first? You can buy and offer services from the same account.'),
      node('div', { class: 'onboarding-roles' },
        button('Buy together', () => open('buyer'), { variant: 'primary', block: true, icon: 'users' }),
        button('Offer a service', () => open('supplier'), { variant: 'outline', block: true, icon: 'store' })),
      node('div', { class: 'form-actions' }, button('Explore the town', close, 'ghost'))))
  }

  function putAgentSignIn() {
    try { sessionStorage.setItem(pendingSignIn, context().wallet.toLowerCase()) } catch { /* The Home card can resume setup after sign-in. */ }
    beginAgentSignIn()
  }

  function returnedFromAgentSignIn(status) {
    if (!status) return false
    let wallet
    try {
      wallet = sessionStorage.getItem(pendingSignIn)
      sessionStorage.removeItem(pendingSignIn)
    } catch { return false }
    return Boolean(wallet && context().wallet?.toLowerCase() === wallet)
  }

  async function open(kind = currentRole() ?? 'buyer') {
    role = kind
    if (currentRole() !== kind) save({ role: kind })
    const step = nextStep(kind)
    if (!step) { close(); return kind === 'supplier' ? openSupplier() : browseBuys() }
    const content = shell(step)
    const advance = () => { if (isOpen(content)) return open(kind) }
    const state = context()
    const wallet = state.wallet
    function requireWallet() {
      if (context().wallet !== wallet) throw new Error('Reopen setup with the wallet you want to use.')
    }

    if (step === 'wallet') {
      if (!state.canSign) {
        content.append(node('p', { class: 'note' }, 'To connect a wallet, open this town in a browser with an EVM wallet extension or in your wallet’s browser.'))
        return
      }
      content.append(inlineForm([], state.walletConnected ? 'Sign in' : 'Connect and sign in', async () => {
        const signed = await signIn()
        if (!signed) return
        save({ role: kind })
        await advance()
      }))
    } else if (step === 'interests') {
      content.append(inlineForm(interestsFields(state.interests), 'Save interests', async data => {
        requireWallet()
        saveInterests(data, { requireInterest: true })
        await advance()
      }))
    } else if (step === 'agent') {
      if (!state.account?.verified && !state.canConnectAgent) {
        content.append(node('p', { class: 'note' }, 'Agent Commons sign-in is unavailable here. You can still browse the market.'))
      } else if (!state.account?.verified) {
        if (state.account) content.append(node('p', { class: 'note' }, 'Verify your email in Agent Commons, then reconnect.'))
        content.append(
          button(state.account ? 'Reconnect Agent Commons' : 'Sign in with Agent Commons', putAgentSignIn, { variant: 'primary', block: true }))
      } else void load(content, () => api('/personal-agents'), ({ agents }) => {
        if (!agents.length) {
          content.replaceChildren(node('p', {}, 'Create an agent in Agent Commons, then return here to connect it.'),
            commonsLink('Create an Agent Commons agent', '/studio/agents/create'), button('Find my agent', advance, 'outline'))
          return
        }
        const preferred = agents.find(agent => agent.id === (state.account.agent ?? state.account.previous?.agent)) ?? agents[0]
        content.replaceChildren(inlineForm([
          choice('Your agent', 'agent', agents.map(agent => [agent.id, agent.name]), preferred.id)
        ], 'Connect agent', async data => {
          requireWallet()
          await selectAgent(agents, data.get('agent'))
          await advance()
        }))
      })
    } else if (step === 'permissions') {
      const path = '/agents/' + encodeURIComponent(state.agent.id) + '/desk'
      void load(content, () => api(path), ({ reading, permissions }) => {
        const original = permissions.modes.discussion
        const otherWallet = permissions.wallet && permissions.wallet.toLowerCase() !== wallet.toLowerCase()
        content.replaceChildren(inlineForm([
          choice('Market reading', 'reading', [['direct', 'Public information and discussions I request'],
            ['wallet', 'Discussions in my collectives'], ['public', 'Public information only'], ['off', 'Paused']],
          reading.scope === 'wallet' && reading.wallet?.toLowerCase() !== wallet.toLowerCase() ? 'direct' : reading.scope),
          !otherWallet && choice('Collective discussion posts', 'discussion', [['direct', 'Post when I ask in chat'],
            ['review', 'Ask me to approve'], ['allow', 'Allow while my wallet is signed in'], ['off', 'Disable posts']], original),
          otherWallet && node('p', { class: 'note' }, 'Your existing action permissions are tied to another wallet. You can manage them in Agent settings.'),
          node('p', { class: 'note' }, 'You can authorize a capped buying plan separately. These settings don’t authorize payments.')
        ], 'Save permissions', async data => {
          requireWallet()
          if (context().agent?.id !== state.agent.id) throw new Error('Reopen setup for the selected agent.')
          const scope = data.get('reading')
          const discussion = data.get('discussion')
          const changes = discussion && discussion !== original ? { actionModes: { discussion } } : {}
          await api(path + '/settings', { body: { reading: scope, offerTopics: scope === 'wallet'
            ? reading.topics?.length ? reading.topics : state.interests : [], ...changes } })
          requireWallet()
          save({ agentAccess: state.account.id + ':' + state.agent.id })
          await advance()
        }))
      })
    } else if (step === 'collective') {
      showCollectives(content, state, requireWallet, advance)
    } else if (step === 'buy') {
      const rooms = state.memberships.filter(room => !room.organization)
      const active = rooms.filter(room => room.membership === 'active')
      const eligible = active.find(item => item.agentReads && item.agentWrites)
      const room = eligible ?? active[0] ?? rooms[0]
      content.append(...[
        node('p', { class: 'onboarding-status' }, room.title + (active.length ? ' · Member' : ' · Membership requested')),
        node('p', { class: 'note' }, eligible ? 'Your agent pays from its own Base Sepolia wallet. You set the quantity, price cap and payment approval.'
          : active.length ? 'Your collective limits agent actions. You can still browse and join eligible buys yourself.'
            : 'You can browse while the moderators review your request.'),
        eligible && button('Delegate a group buy', () => authorizeBuy(room), { variant: 'primary', block: true, icon: 'bot' }),
        button('Browse group buys', () => { finishedBuying(); close(); return browseBuys(room) },
          { variant: eligible ? 'outline' : 'primary', block: true, icon: 'search' }),
        active.length > 0 && button('Fund my agent wallet', fundAgent, 'link')
      ].filter(Boolean))
    } else if (!state.organizations) {
      void load(content, organizations, () => void advance())
    } else if (step === 'organization') {
      content.append(inlineForm(organizationFields(), 'Create organization', async data => {
        requireWallet()
        await createOrganization(data)
        requireWallet()
        await advance()
      }))
    } else if (step === 'listing') {
      const org = state.organizations[0]
      content.append(node('p', { class: 'onboarding-status' }, org.name),
        inlineForm(serviceFields(org.services[0], { publish: false }), 'Publish service', async data => {
          requireWallet()
          await saveService(org, org.services[0], data, true)
          requireWallet()
          await advance()
        }))
    } else {
      const org = state.organizations[0]
      content.append(node('p', { class: 'onboarding-status' }, org.name + ' · Service published'),
        button('Find a collective', () => { close(); return openSupplier(org) }, 'primary'),
        button('Open supplier workspace', () => { close(); return openSupplier() }, 'outline'))
    }
  }

  function showCollectives(content, state, requireWallet, advance) {
    const review = (id, invite, back) => load(content, () => api('/communities/' + encodeURIComponent(id)
      + (invite ? '?access=' + encodeURIComponent(invite) : '')), room => {
      const approval = room.joinPolicy === 'approval'
      content.replaceChildren(button('Back to collectives', back, 'link'), node('h3', {}, room.title),
        node('p', {}, room.about), node('div', { class: 'charter' }, room.rules),
        room.viewer.canJoin ? inlineForm(joinFields(), approval ? 'Request membership' : 'Join collective', async data => {
          requireWallet()
          await joinCollective(room, data, invite)
          requireWallet()
          await advance()
        }) : node('p', { class: 'note' }, room.viewer.role ? 'This wallet already belongs to the collective.'
          : 'This collective can’t be joined from here. Review it in the town for more details.'))
    })
    const list = () => load(content, directory, result => {
      const options = result.public.filter(room => room.joinPolicy !== 'invite')
        .map(room => ({ room, score: collectiveInterests({ title: room.title, pack: room.about }, state.interests).length * 2 + Number(room.area === state.area) }))
        .sort((a, b) => b.score - a.score || a.room.title.localeCompare(b.room.title)).slice(0, 3)
      content.replaceChildren(...[
        state.invitation && button('Review your invitation', () => review(state.invitation.id, state.invitation.access, list), 'primary'),
        ...options.map(({ room }) => node('div', { class: 'onboarding-collective' },
          node('div', {}, node('strong', {}, room.title), node('small', {}, areaFor(room.area).label + ' · '
            + (room.joinPolicy === 'approval' ? 'Moderator approval' : 'Open to join'))),
          reviewButton(room))),
        !options.length && node('p', { class: 'note' }, 'No public collectives are open to new members right now.'),
        button('Browse all collectives', () => { close(); return browseCollectives() }, 'link')
      ].filter(Boolean))
    })
    function reviewButton(room) {
      const action = button('Review', () => review(room.id, null, list), { variant: 'outline', size: 'sm' })
      action.setAttribute('aria-label', 'Review ' + room.title)
      return action
    }
    void list()
  }

  function next() {
    const id = nextStep()
    if (!id) return null
    return { id, title: heading(id), copy: steps[id][1], position: paths[currentRole() ?? 'buyer'].indexOf(id) + 1,
      total: paths[currentRole() ?? 'buyer'].length }
  }

  return { welcome, open, next, currentRole, returnedFromAgentSignIn, finishedBuying }
}
