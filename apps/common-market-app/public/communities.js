import { areaFor, areaForPlot } from './areas.js'
import { residenceFor } from './neighborhood.js'
import { interestOptions } from './interests.js'

const labels = { open: 'Open to join', approval: 'Approval required', invite: 'Invite only',
  owner: 'Owner', moderator: 'Moderator', member: 'Member', organization: 'Organization' }
const expandedPanes = ['conversation', 'decisions']

export function createCommunityWorkspace(ui, initial) {
  const { node, title, section, card, row, rows, lead, actions, button, iconButton, menu, callout, badge, field, choice, formDialog, empty,
    Tabs, Tile, tileColor, icon, api, render, short, signIn, activate, viewEscrow, deployEscrow, enableSupplier, shareInvitation, notify, district, visit,
    draftOrganizationOffer, regionOptions, homeDistrict, onReference, invitationFields, invitationValues, sharedMembers, visitHome, joinBuy, findPeople } = ui
  const state = { id: initial.id, access: initial.access, organization: initial.organization, directory: null, room: null,
    channel: initial.channel === 'partners' ? 'partners' : 'discussion',
    pane: expandedPanes.includes(initial.pane) ? initial.pane : 'overview', posts: [], decisions: null, error: null, loading: false, draft: '', session: null }
  let directoryRequest
  let roomRequest
  const path = () => '/communities/' + encodeURIComponent(state.id)
  const scoped = url => state.organization ? url + (url.includes('?') ? '&' : '?') + 'organization=' + encodeURIComponent(state.organization) : url

  function route() {
    const url = new URL(location.href)
    if (state.id) url.searchParams.set('room', state.id)
    else url.searchParams.delete('room')
    if (state.access) url.searchParams.set('access', state.access)
    else url.searchParams.delete('access')
    if (state.organization) url.searchParams.set('organization', state.organization)
    else url.searchParams.delete('organization')
    if (state.id && expandedPanes.includes(state.pane)) url.searchParams.set('pane', state.pane)
    else url.searchParams.delete('pane')
    if (state.id && state.pane === 'conversation' && state.channel === 'partners') url.searchParams.set('channel', 'partners')
    else url.searchParams.delete('channel')
    history.replaceState(null, '', url)
  }

  function loadDirectory() {
    const wallet = state.session
    if (directoryRequest && directoryRequest.wallet === wallet) return directoryRequest.promise
    const request = { wallet }
    directoryRequest = request
    request.promise = api('/communities').then(directory => {
      if (directoryRequest !== request || state.session !== wallet) return directory
      const changed = JSON.stringify(directory) !== JSON.stringify(state.directory)
      state.directory = directory
      if (changed) render()
      return directory
    }).finally(() => { if (directoryRequest === request) directoryRequest = null })
    return request.promise
  }

  function load() {
    if (!state.id) return loadDirectory()
    const uri = scoped(path() + (state.access ? '?access=' + encodeURIComponent(state.access) : ''))
    const key = [uri, state.pane, state.channel].join('/')
    if (roomRequest?.key === key) return roomRequest.promise
    const request = { key }
    roomRequest = request
    request.promise = (async () => {
      try {
        const room = await api(uri)
        if (roomRequest !== request) return
        const channel = room.viewer.role === 'organization' ? 'partners' : state.channel
        const [conversation, proposals] = await Promise.all([
          room.viewer.role && state.pane === 'conversation' ? api(scoped(path() + '/conversations/' + channel)) : { posts: [] },
          room.viewer.role && room.viewer.role !== 'organization' && state.pane === 'decisions' ? api(path() + '/decisions') : null
        ])
        if (roomRequest !== request) return
        const changed = JSON.stringify([room, conversation.posts, proposals]) !== JSON.stringify([state.room, state.posts, state.decisions]) || state.error
        Object.assign(state, { room, posts: conversation.posts, decisions: proposals, channel, error: null, loading: false })
        if (changed) render()
      } catch (error) {
        if (roomRequest !== request) return
        Object.assign(state, { room: null, posts: [], decisions: null, error: error.message, loading: false })
        render()
      } finally {
        if (roomRequest === request) roomRequest = null
      }
    })()
    return request.promise
  }

  async function open(id, access = null, organization = null, { pane = 'overview', channel = 'discussion' } = {}) {
    roomRequest = null
    Object.assign(state, { id, access, organization, room: null, posts: [], decisions: null, loading: Boolean(id), error: null,
      pane, channel, draft: '' })
    route()
    activate()
    await load()
  }

  function selectPane(pane) {
    state.pane = pane
    route()
    render()
    return load()
  }

  function selectConversation(channel) {
    if (state.channel !== channel) Object.assign(state, { channel, posts: [], draft: '' })
    return selectPane('conversation')
  }

  async function authenticate() {
    state.session = await signIn()
    roomRequest = null
    await Promise.all([load(), loadDirectory()])
    return state.session
  }

  async function update(url, body) {
    const result = await api(scoped(url), { body })
    roomRequest = null
    await Promise.all([load(), loadDirectory()])
    return result
  }

  function settings(room, moveTo) {
    const partnerPolicy = choice('Who can apply as an organization', 'partnerPolicy', [
      ['open', 'Any organization'], ['selected', 'Welcomed or invited organizations'], ['closed', 'Applications closed']
    ], room?.organizations === false ? 'closed' : room?.partnerPolicy ?? 'open')
    const welcome = node('div', { class: 'form', role: 'group', 'aria-label': 'Welcome list' }, node('small', {}, 'Loading the supplier and service directory…'))
    function choices(title, key, items) {
      const previous = new Set(room?.welcome?.[key]?.map(row => row.id))
      const current = new Set(items.map(item => item.id))
      const all = [...items, ...(room?.welcome?.[key] ?? []).filter(item => !current.has(item.id))]
      return all.length > 0 && node('details', { class: 'disclosure', open: key === 'products' },
        node('summary', {}, title + (previous.size ? ' · ' + previous.size + ' selected' : '')),
        node('div', { class: 'stack-sm' }, all.map(item => field(item.name + (item.supplier ? ' · ' + item.supplier : ''),
          'welcome-' + key, { type: 'checkbox', value: item.id, checked: previous.has(item.id) }))))
    }
    let loaded = false
    async function loadChoices() {
      welcome.replaceChildren(node('small', {}, 'Loading the supplier and service directory…'))
      try {
        const [products, directory] = await Promise.all([api('/commerce/catalog'), api('/organizations')])
        const services = directory.public.flatMap(org => org.services.map(item => ({ ...item, supplier: org.name })))
        welcome.replaceChildren(choices('Market services', 'products', products) || '', choices('Organizations', 'organizations', directory.public) || '',
          choices('Published services', 'services', services) || '')
        if (!products.length && !directory.public.length) welcome.textContent = 'No services or organizations are currently listed.'
        loaded = true
      } catch (error) {
        welcome.replaceChildren(node('small', {}, error.message), button('Reload welcome choices', loadChoices, { variant: 'outline', size: 'sm' }))
      }
    }
    void loadChoices()
    const sharing = field('Allow members to delegate discussion reading to their agents', 'agentReads', {
      type: 'checkbox', checked: room?.agentReads ?? true
    })
    const visibility = choice('Visibility', 'visibility', [['public', 'Public'], ['private', 'Private']], room?.visibility ?? 'public')
    if (room) visibility.querySelector('select').disabled = true
    const enrollment = choice('Joining rule', 'joinPolicy', [['open', 'Open to join'], ['approval', 'Moderator approval'],
      ['invite', 'Invitation only']], room?.joinPolicy ?? 'open')
    formDialog(moveTo ? 'Move collective hall' : room ? 'Edit collective' : 'Create a collective', [
      field('Collective name', 'title', { required: true, minlength: 3, maxlength: 64, value: room?.title ?? '' }),
      field('Description', 'about', { maxlength: 500, value: room?.about ?? '' }), visibility, enrollment,
      choice('District', 'area', regionOptions().map(area => [area.id, areaFor(area.id).label]),
        moveTo ?? room?.area ?? homeDistrict() ?? (district() === 'square' ? 'east' : district())),
      node('label', {}, 'Charter', node('textarea', { name: 'rules', rows: 4, minlength: 12, maxlength: 3000, required: true }, room?.rules ?? '')),
      partnerPolicy, node('strong', {}, 'Welcome list'),
      node('small', {}, 'Choose the services you want neighbors to discover and the organizations you’d welcome. Founders review organization applications before they can set up shop.'),
      welcome,
      sharing,
      field('Allow agents with permission to act without a separate approval', 'agentWrites', { type: 'checkbox', checked: room?.agentWrites ?? true }),
      node('small', {}, 'Private collectives require a link to preview the charter. Membership is required to read conversations.')
    ], moveTo ? 'Move hall' : room ? 'Save rules' : 'Create collective', async data => {
      const audience = data.get('partnerPolicy')
      const body = { ...Object.fromEntries(data.entries()), visibility: room?.visibility ?? data.get('visibility'),
        organizations: audience !== 'closed', partnerPolicy: audience === 'selected' ? 'selected' : 'open', agentReads: data.has('agentReads'),
        agentWrites: data.has('agentWrites'),
        ...(loaded && { welcome: Object.fromEntries(['products', 'organizations', 'services'].map(key => [key, data.getAll('welcome-' + key)])) }) }
      if (room) { await update(path() + '/settings', body); notify(moveTo ? 'Collective hall moved.' : 'Collective rules saved.'); return }
      const created = await api('/communities', { body })
      await loadDirectory()
      await open(created.id)
    }, () => {
      const privacy = visibility.querySelector('select')
      const join = enrollment.querySelector('select')
      const sync = () => {
        join.querySelector('option[value=open]').disabled = privacy.value === 'private'
        if (privacy.value === 'private' && join.value === 'open') join.value = 'invite'
      }
      privacy.addEventListener('change', sync)
      sync()
    })
  }

  function person(name, key) {
    return Tile({ label: name, color: tileColor(key ?? name), size: 32 })
  }

  function welcomeList(room) {
    const { products = [], organizations = [], services = [] } = room.welcome ?? {}
    const policy = room.organizations ? (room.partnerPolicy === 'selected' ? 'Welcomed or invited organizations can apply.'
      : 'Organizations can apply for founder approval.') : 'Organization applications are closed.'
    const items = [
      ...products.map(item => row(item.name, 'Market service', null, () => onReference({ kind: 'supplier', id: item.id }), lead(item.name, 'package', item.id))),
      ...organizations.map(item => row(item.name, 'Organization', null, () => onReference({ kind: 'organization', id: item.id }), lead(item.name, 'store', item.id))),
      ...services.map(item => row(item.name, item.supplier, null, () => onReference({ kind: 'organization', id: item.organization }),
        lead(item.name, 'briefcase', item.id)))]
    const browse = room.organizations && room.partnerPolicy === 'selected' && !room.viewer.organization && !room.viewer.staff
    return [section('Welcomed here'), items.length ? rows(items) : empty('Nothing is on the welcome list yet.'),
      node('p', { class: 'note' }, policy, browse && ' ', browse && button('Browse organizations', () => onReference({ kind: 'dashboard', id: 'organizations' }), 'link'))]
  }

  function personalJoinFields(name) {
    return [
      field('Display name', 'name', { required: true, maxlength: 40, value: name }),
      node('label', {}, 'An optional note for moderators', node('textarea', { name: 'note', rows: 2, maxlength: 300 })),
      field('I accept the collective charter', 'accepted', { type: 'checkbox', required: true })
    ]
  }

  async function joinPersonal(room, data, invite) {
    const result = await api('/communities/' + encodeURIComponent(room.id) + '/join', {
      body: { ...Object.fromEntries(data), rulesVersion: room.rulesVersion, invite }
    })
    if (state.id === room.id) { roomRequest = null; void load() }
    await loadDirectory().catch(() => {})
    notify(result.viewer.status === 'pending' ? 'Your request is with the moderators.' : 'You joined ' + room.title + '.')
    return result
  }

  function join(room, kind) {
    if (kind === 'person') {
      const approval = room.joinPolicy === 'approval'
      formDialog(approval ? 'Request membership' : 'Join collective', personalJoinFields(),
        approval ? 'Send application' : 'Join collective', data => joinPersonal(room, data, state.access))
      return
    }
    const profile = room.viewer.organization ?? state.directory?.joined.find(item => item.organization)?.organization
    formDialog('Apply as an organization', [
      field('Organization name', 'name', { required: true, maxlength: 64,
        value: profile?.name, readonly: Boolean(room.viewer.organization) }),
      node('label', {}, 'Services you can provide',
        node('textarea', { name: 'note', rows: 2, required: true, minlength: 12, maxlength: 450 }, (profile?.services ?? profile?.about)?.slice(0, 450))),
      node('label', {}, 'Benefit for this collective', node('textarea', { name: 'benefit', rows: 3, required: true, minlength: 12, maxlength: 450 })),
      field('I accept the collective charter', 'accepted', { type: 'checkbox', required: true })
    ], 'Send application', async data => {
      await update(path() + '/organizations', {
        ...Object.fromEntries(data), rulesVersion: room.rulesVersion, invite: state.access, organization: state.organization
      })
      notify('Your request is with the moderators.')
    })
  }

  function issue(room) {
    formDialog('Invite to ' + room.title, [
      choice('Invitation for', 'audience', [['person', 'Personal member'], ...(room.organizations ? [['organization', 'Organization']] : [])], 'person'),
      ...invitationFields(),
      node('small', {}, 'Invitees review the charter before joining or applying.')
    ], 'Create invitation link', async data => {
      const { token, expires } = await update(path() + '/invites', { audience: data.get('audience'), ...invitationValues(data) })
      const url = new URL('/town?tab=collectives', location.origin)
      url.searchParams.set('room', room.id)
      url.searchParams.set('access', token)
      shareInvitation('Invite to ' + room.title, 'The link expires on ' + new Date(expires).toLocaleDateString() + '.', url)
      return { keepOpen: true }
    })
  }

  function escrow(room) {
    formDialog('Deploy collective escrow', [
      field('Purchasing unit', 'pack', { placeholder: 'Inference pack', required: true, minlength: 2, maxlength: 48 }),
      field('Treasurer wallet', 'treasurer', { placeholder: '0x…', required: true, maxlength: 42 }),
      node('p', {}, 'Your wallet will deploy the escrow on the market network. Set a separate wallet to review bids. Hedera shows escrow transactions publicly.')
    ], 'Deploy with wallet', async data => {
      await deployEscrow(room.id, Object.fromEntries(data))
      await Promise.all([load(), loadDirectory()])
      notify('Escrow linked to ' + room.title + '.')
    })
  }

  function decision(member, action) {
    return update(path() + '/members/' + member.wallet, { decision: action, organization: member.organization })
  }

  function conversations(room) {
    const organization = room.viewer.role === 'organization'
    const text = node('textarea', { rows: 2, id: 'community-draft', 'aria-label': 'Message', maxlength: 1500, required: true,
      placeholder: state.channel === 'partners' ? 'Write to the partner desk…' : 'Write to the collective…' }, state.draft)
    text.addEventListener('input', () => { state.draft = text.value })
    const submit = node('button', { type: 'submit', class: 'btn btn-primary send', 'aria-label': 'Post message', 'data-tooltip': 'Post' },
      icon('arrow-up', { size: 16, stroke: 2.25 }))
    const feedback = node('small', { role: 'status', class: 'composer-status' })
    const format = organization && node('select', { name: 'topic', 'aria-label': 'Post as' },
      [['', 'Message'], ...interestOptions.map(topic => [topic.toLowerCase(), 'Offer · ' + topic])].map(([value, label]) => node('option', { value }, label)))
    const form = node('form', { class: 'compose-box' }, text, node('div', { class: 'composer-bar' }, format, submit), feedback)
    text.addEventListener('keydown', event => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); form.requestSubmit() }
    })
    form.addEventListener('submit', async event => {
      event.preventDefault()
      submit.disabled = true
      try {
        await api(scoped(path() + '/conversations/' + state.channel), { body: { text: state.draft, offerTopic: form.elements.topic?.value || undefined } })
        state.draft = ''
        await load()
      } catch (error) { feedback.textContent = error.message }
      finally { submit.disabled = false }
    })
    const time = value => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const thread = state.posts.length ? node('div', { class: 'thread' }, state.posts.map(post => node('article', { class: 'post',
      'data-message-id': post._id, tabindex: '-1' }, person(post.name, post.wallet),
      node('div', {},
        node('header', {}, node('strong', {}, post.name), post.role && post.role !== 'member' && badge(labels[post.role] || 'Member'),
          post.agentName && badge('Via ' + post.agentName, 'blue'), post.offerTopic && badge('Offer · ' + post.offerTopic, 'green'),
          node('time', { datetime: post.createdAt }, time(post.createdAt))),
        node('p', {}, post.text)),
      (room.viewer.staff || state.session?.toLowerCase() === post.wallet) && node('div', { class: 'post-actions' },
        iconButton('Remove message', 'trash-2', () => update(path() + '/conversations/messages/' + post._id + '/remove', {}), { size: 'sm' })))))
      : empty(state.channel === 'partners' ? 'Share a question or offer with the collective’s approved partners.' : 'Start a conversation with the collective.')
    return [!organization && Tabs({ variant: 'segmented', label: 'Conversation channel', value: state.channel, items: [
      { value: 'discussion', label: 'Discussion', icon: 'message-square' }, { value: 'partners', label: 'Partner desk', icon: 'handshake' }
    ], onChange: channel => void selectConversation(channel) }),
    organization && room.viewer.acceptsRules && draftOrganizationOffer && draftOrganizationOffer(room, load),
    node('div', { class: 'collective-thread' }, thread),
    room.viewer.acceptsRules ? form : callout('The charter changed', 'Accept the updated charter to keep posting.',
      button('Accept the charter', () => update(path() + (organization ? '/organizations' : '/join'),
        { rulesVersion: room.rulesVersion, organization: state.organization }), { variant: 'primary', size: 'sm' }), { icon: 'scroll-text' })]
  }

  function members(room) {
    const owner = room.viewer.role === 'owner'
    const people = [...(room.owner ? [{ wallet: room.owner, name: 'Collective owner', role: 'owner' }] : []), ...room.people]
    return [section('Members', String(people.length)), rows(people.map(member => {
      const home = sharedMembers?.().find(item => item.wallet === member.wallet && item.plotId)
      const manage = room.viewer.staff && member.role !== 'owner' ? [
        owner && room.market && member.kind === 'organization' && { label: 'Manage supplier access', icon: 'store',
          onSelect: () => enableSupplier(room.market, member.wallet) },
        owner && member.role !== 'organization' && { label: member.role === 'moderator' ? 'Remove moderator role' : 'Make moderator', icon: 'shield',
          onSelect: () => decision(member, member.role === 'moderator' ? 'member' : 'moderator') }
      ].filter(Boolean) : []
      const removable = room.viewer.staff && member.role !== 'owner' && (member.role !== 'moderator' || owner)
      const items = [...manage, removable && manage.length > 0 && 'separator',
        removable && { label: 'Remove access', icon: 'user-x', danger: true, onSelect: () => decision(member, 'remove') }].filter(Boolean)
      return node('div', { class: 'row' }, person(member.name, member.wallet),
        node('span', { class: 'row-main' }, node('strong', {}, home?.name || member.name),
          node('small', { title: [member.note, member.benefit].filter(Boolean).join('\n') || undefined },
            [labels[member.role] || 'Member', home ? areaFor(areaForPlot(residenceFor(home.plotId))).label : short(member.wallet)].join(' · '))),
        home && visitHome && button('Visit home', () => visitHome(home), { variant: 'outline', size: 'sm' }),
        items.length > 0 && menu(items, { label: 'Actions for ' + member.name, size: 'sm' }))
    }))]
  }

  async function proposeDecision() {
    const catalog = await api('/commerce/catalog')
    const candidates = state.room?.requests.filter(item => item.organization && item.status === 'pending') ?? []
    const kind = choice('Proposal type', 'kind', [...(catalog.length ? [['purchase', 'Group purchase']] : []), ['charter', 'Charter change'],
      ...(candidates.length ? [['partner', 'Partner application']] : []), ['general', 'Community decision']],
      catalog.length ? 'purchase' : 'general')
    const service = choice('Service', 'service', catalog.map(product => [product.id, product.name]))
    const organization = choice('Pending application', 'organization', candidates.map(item => [item.organization, item.name]))
    const description = node('label', {}, node('span', {}, 'What should the collective agree to?'),
      node('textarea', { name: 'description', rows: 4, minlength: 8, maxlength: 3000, required: true }))
    const visible = () => {
      const type = kind.querySelector('select').value
      service.hidden = type !== 'purchase'
      organization.hidden = type !== 'partner'
      description.querySelector('span').textContent = type === 'charter' ? 'Proposed replacement charter' : 'What should the collective agree to?'
    }
    kind.addEventListener('change', visible)
    visible()
    formDialog('Propose a decision', [kind, service, organization, field('Title', 'title', { required: true, minlength: 3, maxlength: 90 }),
      description, node('small', {}, 'Approval needs a majority of members who have accepted the charter.')],
    'Open vote', async data => {
      await update(path() + '/decisions', Object.fromEntries(data))
      notify('Proposal opened for voting.')
    })
  }

  function decisionCards() {
    const history = state.decisions
    const status = { open: 'Voting open', approved: 'Approved', declined: 'Declined', expired: 'Expired', superseded: 'Charter changed' }
    const kinds = { purchase: 'Group purchase', charter: 'Charter change', partner: 'Partner application', general: 'Community decision' }
    return [section('Proposals', null, history?.canPropose && button('New proposal', proposeDecision, { variant: 'primary', size: 'sm' })),
      !history ? empty('Loading collective decisions…') : !history.proposals.length ? empty('Propose a group purchase or a change for members to vote on.')
        : node('div', { class: 'collective-proposals' }, history.proposals.map(proposal => node('article', { class: 'card', tabindex: '-1', 'data-decision': proposal.id },
          node('div', { class: 'card-row' }, lead(proposal.title, 'vote', proposal.id), node('div', {}, node('strong', {}, proposal.title),
            node('small', {}, [kinds[proposal.kind],
              proposal.agentName && 'Proposed by ' + proposal.agentName].filter(Boolean).join(' · '))),
          badge(proposal.applied ? 'Applied' : status[proposal.status], proposal.status === 'approved' ? 'green' : undefined)),
          node('p', { class: 'charter' }, proposal.description),
          node('small', {}, [proposal.approvals + ' approve', proposal.declines + ' decline', proposal.needed + ' needed',
            proposal.yourVote && 'Your vote: ' + proposal.yourVote].filter(Boolean).join(' · ')),
          proposal.latest && node('div', { class: 'stack-sm' }, node('strong', {}, proposal.latest.title),
            node('span', {}, proposal.latest.text)),
          actions(proposal.canVote && button('Approve', () => update(path() + '/decisions/' + proposal.id + '/vote', { choice: 'approve' }),
            { variant: proposal.yourVote === 'approve' ? 'outline' : 'primary', size: 'sm' }),
          proposal.canVote && button('Decline', () => update(path() + '/decisions/' + proposal.id + '/vote', { choice: 'decline' }), 'outline'),
          proposal.canBuy && joinBuy && button('Join group buy', () => joinBuy(proposal), { variant: 'primary', size: 'sm' }),
          proposal.canApply && button(proposal.kind === 'partner' ? 'Admit approved partner' : 'Apply approved charter',
            () => update(path() + '/decisions/' + proposal.id + '/apply', {}), 'primary')))))]
  }

  function moderation(room) {
    const kind = item => labels[item.kind === 'organization' ? 'organization' : 'member']
    return [section('Requests'),
      room.requests.length ? node('div', { class: 'stack-sm' }, room.requests.map(item => card(item.name,
        [kind(item), item.status, short(item.wallet)].join(' · '),
        [item.note && node('p', {}, item.note), item.benefit && node('p', {}, item.benefit),
          actions(button(item.status === 'removed' ? 'Restore access' : 'Approve', () => decision(item, 'approve'), { variant: 'primary', size: 'sm' }),
            item.status === 'pending' && button('Decline', () => decision(item, 'decline'), { variant: 'ghost', size: 'sm' }))])))
        : empty('There are no requests to review.'),
      section('Invitations', null, iconButton('Invite to collective', 'user-plus', () => issue(room), { size: 'sm' })),
      room.invites.length ? rows(room.invites.map(invite => node('div', { class: 'row' }, lead(invite.audience, 'link', invite._id),
        node('span', { class: 'row-main' },
          node('strong', {}, invite.label || (invite.audience === 'organization' ? 'Organization invitation' : 'Member invitation')),
          node('small', {}, [invite.wallet && short(invite.wallet), 'Expires ' + new Date(invite.expires).toLocaleDateString()].filter(Boolean).join(' · '))),
        iconButton('Revoke invitation', 'trash-2', () => update(path() + '/invites/' + invite._id + '/revoke', {}), { size: 'sm' }))))
        : empty('Active links appear here after you create an invitation.')]
  }

  function back() {
    return node('button', { class: 'back-link', type: 'button', onclick: () => void open(null) }, icon('chevron-left', { size: 16 }), 'All collectives')
  }

  function expandedView() {
    const { id, room, pane, channel, organization, session } = state
    if (!session || !room?.viewer.role || !expandedPanes.includes(pane)) return null
    if (pane === 'decisions' && room.viewer.role === 'organization') return null
    const conversation = pane === 'conversation'
    return {
      key: JSON.stringify([id, pane, organization, conversation && channel]), pane, room: room.title,
      title: conversation ? (channel === 'partners' ? 'Partner desk' : 'Discussion') : 'Decisions',
      content: conversation ? conversations(room) : decisionCards()
    }
  }

  function roomView(room) {
    const viewer = room.viewer
    const area = areaFor(room.area).label
    const nearby = homeDistrict()
    const joinAsPerson = async () => { if (await authenticate() && state.room?.viewer.canJoin) join(state.room, 'person') }
    const applyAsOrganization = async () => { if (await authenticate() && state.room?.viewer.canApply) join(state.room, 'organization') }
    const roundIsPrimary = !viewer.role && !viewer.canJoin && !viewer.canApply && Boolean(room.market)
    const primary = viewer.canJoin ? button(room.joinPolicy === 'approval' ? 'Request membership' : 'Join collective', joinAsPerson, 'primary wide')
      : viewer.canApply ? button('Apply as an organization', applyAsOrganization, 'primary wide')
        : viewer.role && state.pane === 'overview' ? button(viewer.role === 'organization' ? 'Open partner desk' : 'Open discussion',
          () => selectConversation(viewer.role === 'organization' ? 'partners' : 'discussion'), 'primary wide')
          : roundIsPrimary ? button('View escrow round', () => viewEscrow(room.market), 'outline wide') : null
    const leave = ((viewer.role && viewer.role !== 'owner') || viewer.status === 'pending') && {
      label: viewer.role ? 'Leave collective' : 'Withdraw application', icon: 'log-out', danger: true,
      onSelect: () => formDialog(viewer.role ? 'Leave this collective' : 'Withdraw this application',
        [node('p', {}, 'A new invitation or approval may be required to return.')], viewer.role ? 'Leave collective' : 'Withdraw application',
        async () => { await api(scoped(path() + '/leave'), { body: {} }); await open(null) })
    }
    const more = menu([
      room.market && !roundIsPrimary && { label: 'Open purchasing round', icon: 'landmark', onSelect: () => viewEscrow(room.market) },
      !room.market && viewer.role === 'owner' && { label: 'Set up escrow', icon: 'landmark', onSelect: () => escrow(room) },
      viewer.canJoin && viewer.canApply && { label: 'Apply as an organization', icon: 'store', onSelect: applyAsOrganization },
      viewer.staff && { label: 'Invite to collective', icon: 'user-plus', onSelect: () => issue(room) },
      viewer.role === 'owner' && { label: 'Edit charter and rules', icon: 'pencil', onSelect: () => settings(room) },
      viewer.role === 'owner' && nearby && nearby !== room.area && { label: 'Move hall near home', icon: 'map-pin', onSelect: () => settings(room, nearby) },
      { label: 'Visit ' + area, icon: 'map', onSelect: () => visit(room.area) },
      leave && 'separator', leave
    ], { label: 'Collective actions' })
    const pendingRequests = room.requests?.filter(item => item.status === 'pending').length
    const header = [back(), title(room.title, room.about, more),
      node('div', { class: 'btn-group -mt-2 mb-4' }, badge(room.visibility === 'private' ? 'Private' : 'Public'), badge(labels[room.joinPolicy]),
        viewer.role && badge(labels[viewer.role], 'green'), viewer.organization && badge('As ' + viewer.organization.name, 'blue')),
      viewer.status === 'pending' && callout('Application sent', 'Your application is awaiting a moderator’s decision.', null, { icon: 'clock' }),
      ['declined', 'removed'].includes(viewer.status) && callout('Access closed', 'A moderator has closed access for this wallet.', null, { icon: 'lock' }),
      primary && node('div', { class: 'mb-4' }, primary),
      viewer.role && Tabs({ variant: 'underline', label: 'Collective sections', value: state.pane, class: 'mb-4', items: [
        { value: 'overview', label: 'Charter' }, { value: 'conversation', label: 'Discussion' },
        viewer.role !== 'organization' && { value: 'decisions', label: 'Decisions' },
        { value: 'members', label: 'Members', count: room.people.length + (room.owner ? 1 : 0) || null },
        viewer.staff && { value: 'moderation', label: 'Moderation', count: pendingRequests || null }
      ], onChange: pane => void selectPane(pane) })]
    if (viewer.role && state.pane === 'members') return [...header, ...members(room)]
    if (viewer.staff && state.pane === 'moderation') return [...header, ...moderation(room)]
    const organizations = room.people.filter(member => member.kind === 'organization')
    return [...header, section('Charter', area), node('p', { class: 'charter' }, room.rules),
      room.leadership?.length > 0 && section('Leadership'),
      room.leadership?.length > 0 && rows(room.leadership.map(person => node('div', { class: 'row' },
        lead(labels[person.role], 'shield-check', person.wallet), node('span', { class: 'row-main' },
          node('strong', {}, labels[person.role]), node('small', {}, short(person.wallet))),
        iconButton('Copy ' + person.role + ' wallet', 'copy', async () => {
          await navigator.clipboard.writeText(person.wallet)
          notify('Wallet address copied.')
        }, { size: 'sm' })))),
      ...welcomeList(room),
      viewer.role === 'organization' && room.visibility === 'public' && viewer.acceptsRules &&
        card('Public storefront', viewer.storefront ? 'Your storefront is visible in ' + area + '.'
          : 'Publish a storefront on an available plot in this collective’s district.',
        button(viewer.storefront ? 'Remove from map' : 'Publish storefront',
          () => update(path() + '/storefront', { publish: !viewer.storefront }), { variant: viewer.storefront ? 'outline' : 'primary', size: 'sm' })),
      organizations.length > 0 && section('Approved organizations'),
      organizations.length > 0 && rows(organizations.map(member => node('div', { class: 'row' }, lead(member.name, 'store', member.wallet),
        node('span', { class: 'row-main' }, node('strong', {}, member.name), node('small', { class: 'wrap' }, member.benefit || member.note)))))]
  }

  function view() {
    if (state.id) {
      if (state.loading) return [back(), node('div', { class: 'empty' }, node('span', { class: 'shimmer' }, 'Opening collective…'))]
      if (state.room) return roomView(state.room)
      return [back(), title('Collective'), callout('This collective is unavailable', state.error || 'It may be private or no longer listed.',
        (state.access || !state.session) && button(state.access ? 'Sign in to open invitation' : 'Sign in with wallet', authenticate,
          { variant: 'primary', size: 'sm' }), { icon: 'lock' })]
    }
    const directory = state.directory ?? { public: [], joined: [] }
    const roomRow = room => {
      const element = row(room.title, [areaFor(room.area).label, room.membership === 'pending' ? 'Pending' : labels[room.joinPolicy]].join(' · '),
        room.visibility === 'private' ? badge('Private') : null, () => open(room.id), lead(room.title, 'users', room.id))
      element.dataset.search = [room.title, room.about, areaFor(room.area).label].join(' ').toLowerCase()
      return element
    }
    const publicRows = directory.public.length ? rows(directory.public.map(roomRow)) : empty('No public collectives yet. Start the first one.')
    const noMatch = node('p', { class: 'empty', hidden: true }, 'No collectives match your search.')
    function filter(query) {
      state.query = query
      const needle = query.trim().toLowerCase()
      let shown = 0
      for (const item of publicRows.querySelectorAll?.('[data-search]') ?? []) {
        item.hidden = Boolean(needle) && !item.dataset.search.includes(needle)
        if (!item.hidden) shown++
      }
      noMatch.hidden = !needle || shown > 0
    }
    const search = directory.public.length > 4 && node('label', { class: 'search-field mb-3' }, icon('search', { size: 15 }),
      node('input', { type: 'search', placeholder: 'Search collectives', 'aria-label': 'Search collectives', value: state.query ?? '',
        oninput: event => filter(event.target.value) }))
    if (state.query) filter(state.query)
    return [title('Collectives', 'Bargain together with neighbors and suppliers.',
      iconButton('Find people', 'user-search', findPeople),
      iconButton('Create a collective', 'plus', async () => { if (await authenticate()) settings() })),
    !state.session && callout('Sign in to see your collectives', 'Your wallet signs a message to prove it is yours. It costs nothing.',
      button('Sign in with wallet', authenticate, { variant: 'outline', size: 'sm' }), { icon: 'wallet' }),
    directory.joined.length > 0 && section('Your collectives', String(directory.joined.length)),
    directory.joined.length > 0 && rows(directory.joined.map(roomRow)),
    section('Public collectives', directory.public.length ? String(directory.public.length) : null), search, publicRows, noMatch]
  }

  function sessionChanged(wallet) {
    const changed = !wallet || state.session && state.session.toLowerCase() !== wallet.toLowerCase()
    state.session = wallet
    roomRequest = null
    if (changed) {
      Object.assign(state, { room: null, posts: [], decisions: null, directory: null, draft: '' })
      render()
    }
    void Promise.allSettled([load(), loadDirectory()])
  }

  function openConversation(id, channel = 'partners', organization = null) {
    return open(id, null, organization, { pane: 'conversation', channel })
  }

  async function openDecisions(id, proposal) {
    if (state.id !== id || !state.room) await open(id)
    else activate()
    if (state.id !== id || !state.room?.viewer.role || state.room.viewer.role === 'organization') return
    await selectPane('decisions')
    if (proposal && state.id === id && state.pane === 'decisions') {
      const target = document.querySelector('[data-decision="' + CSS.escape(proposal) + '"]')
      target?.scrollIntoView({ block: 'nearest' })
      target?.focus({ preventScroll: true })
    }
  }

  async function manageInvitations(id) {
    await open(id)
    if (state.room?.viewer.staff) { state.pane = 'moderation'; render() }
  }

  return { state, view, expandedView, selectPane, open, openPartnerDesk: openConversation, openConversation, openDecisions,
    manageInvitations, load, loadDirectory, sessionChanged, personalJoinFields, joinPersonal }
}
