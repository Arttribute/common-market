import { areaFor } from './areas.js'
import { interestOptions } from './interests.js'

const labels = { open: 'Open to join', approval: 'Approval required', invite: 'Invite only',
  owner: 'Owner', moderator: 'Moderator', member: 'Member', organization: 'Organization' }

export function createCommunityWorkspace(ui, initial) {
  const { node, title, section, card, row, actions, button, badge, field, choice, formDialog, empty,
    api, render, short, signIn, activate, viewEscrow, deployEscrow, enableSupplier, shareInvitation, notify, district, visit,
    draftOrganizationOffer, regionOptions, onReference, invitationFields, invitationValues } = ui
  const state = { id: initial.id, access: initial.access, organization: initial.organization, directory: null, room: null, channel: 'discussion',
    pane: 'overview', posts: [], error: null, loading: false, draft: '', session: null }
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
    history.replaceState(null, '', url)
  }

  function loadDirectory() {
    if (directoryRequest) return directoryRequest
    directoryRequest = api('/communities').then(directory => {
      const changed = JSON.stringify(directory) !== JSON.stringify(state.directory)
      state.directory = directory
      if (changed) render()
    }).finally(() => { directoryRequest = null })
    return directoryRequest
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
        const { posts } = room.viewer.role && state.pane === 'conversation'
          ? await api(scoped(path() + '/conversations/' + channel)) : { posts: [] }
        if (roomRequest !== request) return
        const changed = JSON.stringify([room, posts]) !== JSON.stringify([state.room, state.posts]) || state.error
        Object.assign(state, { room, posts, channel, error: null, loading: false })
        if (changed) render()
      } catch (error) {
        if (roomRequest !== request) return
        Object.assign(state, { room: null, posts: [], error: error.message, loading: false })
        render()
      } finally {
        if (roomRequest === request) roomRequest = null
      }
    })()
    return request.promise
  }

  async function open(id, access = null, organization = null) {
    roomRequest = null
    Object.assign(state, { id, access, organization, room: null, posts: [], loading: Boolean(id), error: null,
      pane: 'overview', channel: 'discussion', draft: '' })
    route()
    activate()
    await load()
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

  function settings(room) {
    const partnerPolicy = choice('Who can apply as an organization', 'partnerPolicy', [
      ['open', 'Any organization'], ['selected', 'Welcomed or invited organizations'], ['closed', 'Applications closed']
    ], room?.organizations === false ? 'closed' : room?.partnerPolicy ?? 'open')
    const welcome = node('div', { class: 'form', role: 'group', 'aria-label': 'Welcome list' }, node('small', {}, 'Loading the supplier and service directory…'))
    function choices(title, key, items) {
      const previous = new Set(room?.welcome?.[key]?.map(row => row.id))
      const current = new Set(items.map(item => item.id))
      const all = [...items, ...(room?.welcome?.[key] ?? []).filter(item => !current.has(item.id))]
      return all.length > 0 && node('details', { class: 'purchase-review', open: key === 'products' },
        node('summary', {}, title + (previous.size ? ' · ' + previous.size + ' selected' : '')),
        node('div', { class: 'welcome-options' }, all.map(item => field(item.name + (item.supplier ? ' · ' + item.supplier : ''),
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
        welcome.replaceChildren(node('small', {}, error.message), button('Reload welcome choices', loadChoices))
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
    formDialog(room ? 'Edit collective' : 'Create a collective', [
      field('Collective name', 'title', { required: true, minlength: 3, maxlength: 64, value: room?.title ?? '' }),
      field('Description', 'about', { maxlength: 500, value: room?.about ?? '' }), visibility, enrollment,
      choice('District', 'area', regionOptions().map(area => [area.id, areaFor(area.id).label]),
        room?.area ?? (district() === 'square' ? 'east' : district())),
      node('label', {}, 'Charter', node('textarea', { name: 'rules', rows: 4, minlength: 12, maxlength: 3000, required: true }, room?.rules ?? '')),
      partnerPolicy, node('strong', {}, 'Welcome list'),
      node('small', {}, 'Choose the services you want neighbors to discover and the organizations you’d welcome. Founders review organization applications before they can set up shop.'),
      welcome,
      sharing,
      field('Allow agents with permission to act without a separate approval', 'agentWrites', { type: 'checkbox', checked: room?.agentWrites ?? true }),
      node('small', {}, 'Private collectives require a link to preview the charter. Membership is required to read conversations.')
    ], room ? 'Save rules' : 'Create collective', async data => {
      const audience = data.get('partnerPolicy')
      const body = { ...Object.fromEntries(data.entries()), visibility: room?.visibility ?? data.get('visibility'),
        organizations: audience !== 'closed', partnerPolicy: audience === 'selected' ? 'selected' : 'open', agentReads: data.has('agentReads'),
        agentWrites: data.has('agentWrites'),
        ...(loaded && { welcome: Object.fromEntries(['products', 'organizations', 'services'].map(key => [key, data.getAll('welcome-' + key)])) }) }
      if (room) { await update(path() + '/settings', body); notify('Collective rules saved.'); return }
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

  function welcomeCard(room) {
    const { products = [], organizations = [], services = [] } = room.welcome ?? {}
    const heading = room.organizations ? (room.partnerPolicy === 'selected' ? 'Welcomed or invited organizations can apply.'
      : 'Organizations can apply for founder approval.') : 'Organization applications are closed.'
    return card('Organizations and services', heading, actions(
      ...products.map(item => button(item.name, () => onReference({ kind: 'supplier', id: item.id }))),
      ...organizations.map(item => button(item.name, () => onReference({ kind: 'organization', id: item.id }))),
      ...services.map(item => button(item.name + ' · ' + item.supplier, () => onReference({ kind: 'organization', id: item.organization }))),
      room.organizations && room.partnerPolicy === 'selected' && !room.viewer.organization && !room.viewer.staff
        && button('Open Organizations', () => onReference({ kind: 'dashboard', id: 'organizations' }))))
  }

  function join(room, kind) {
    const organization = kind === 'organization'
    const review = organization || room.joinPolicy === 'approval'
    const profile = organization && (room.viewer.organization ?? state.directory?.joined.find(item => item.organization)?.organization)
    formDialog(organization ? 'Apply as an organization' : review ? 'Request membership' : 'Join collective', [
      field(organization ? 'Organization name' : 'Display name', 'name', { required: true, maxlength: organization ? 64 : 40,
        value: profile?.name, readonly: Boolean(room.viewer.organization) }),
      node('label', {}, organization ? 'Services you can provide' : 'An optional note for moderators',
        node('textarea', { name: 'note', rows: 2, required: organization, minlength: organization ? 12 : undefined, maxlength: organization ? 450 : 300 }, (profile?.services ?? profile?.about)?.slice(0, 450))),
      organization && node('label', {}, 'Benefit for this collective', node('textarea', { name: 'benefit', rows: 3, required: true, minlength: 12, maxlength: 450 })),
      field('I accept the collective charter', 'accepted', { type: 'checkbox', required: true })
    ], review ? 'Send application' : 'Join collective', async data => {
      await update(path() + (organization ? '/organizations' : '/join'), {
        ...Object.fromEntries(data), rulesVersion: room.rulesVersion, invite: state.access, organization: state.organization
      })
      notify(review ? 'Your request is with the moderators.' : 'You joined ' + room.title + '.')
    })
  }

  function issue(room) {
    formDialog('Invite to ' + room.title, [
      choice('Invitation for', 'audience', [['person', 'Personal member'], ...(room.organizations ? [['organization', 'Organization']] : [])], 'person'),
      ...invitationFields(),
      node('small', {}, 'Invitees review the charter before joining or applying.')
    ], 'Create invitation link', async data => {
      const { token, expires } = await update(path() + '/invites', { audience: data.get('audience'), ...invitationValues(data) })
      const url = new URL('/?tab=collectives', location.origin)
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
    const switchTo = channel => { state.channel = channel; state.posts = []; state.draft = ''; render(); return load() }
    const field = node('textarea', { rows: 2, id: 'community-draft', 'aria-label': 'Message', maxlength: 1500, required: true }, state.draft)
    field.addEventListener('input', () => { state.draft = field.value })
    const submit = node('button', { type: 'submit', class: 'button primary' }, 'Post message')
    const feedback = node('small', { role: 'status' })
    const format = organization && choice('Post as', 'topic', [
      ['', 'Message'], ...interestOptions.map(topic => [topic.toLowerCase(), 'Offer · ' + topic])
    ])
    const form = node('form', { class: 'form community-compose' }, format, field, submit, feedback)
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
    return [actions(!organization && button('Discussion', () => switchTo('discussion'), state.channel === 'discussion' ? 'primary' : ''),
      button('Partner desk', () => switchTo('partners'), state.channel === 'partners' ? 'primary' : '')),
    section(state.channel === 'partners' ? 'Partner desk' : 'Discussion'),
    organization && room.viewer.acceptsRules && draftOrganizationOffer && draftOrganizationOffer(room, load),
    state.posts.length ? node('div', { class: 'community-thread' }, state.posts.map(post => node('article', { class: 'community-message',
      'data-message-id': post._id, tabindex: '-1' },
      node('header', {}, node('strong', {}, post.name), badge(labels[post.role] || 'Member'),
        post.agentName && badge(post.agentName + ' · Agent reply', 'green'),
        post.offerTopic && badge('Offer · ' + post.offerTopic, 'green'),
        node('time', { datetime: post.createdAt }, new Date(post.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))),
      node('p', {}, post.text), (room.viewer.staff || state.session?.toLowerCase() === post.wallet)
        && button('Remove message', () => update(path() + '/conversations/messages/' + post._id + '/remove', {}), 'source-link'))))
      : empty(state.channel === 'partners' ? 'Share a question or offer with the collective’s approved partners.' : 'Start a conversation with the collective.'),
    room.viewer.acceptsRules ? form : button('Accept the updated charter', () => update(path() + (organization ? '/organizations' : '/join'),
      { rulesVersion: room.rulesVersion, organization: state.organization }), 'primary')]
  }

  function members(room) {
    const people = [...(room.owner ? [{ wallet: room.owner, name: 'Collective owner', role: 'owner' }] : []), ...room.people]
    return [section('Members'), people.map(member => card(member.name, labels[member.role] || 'Member',
      node('div', { class: 'form' }, node('small', {}, short(member.wallet)), member.note && node('p', {}, member.note),
        member.benefit && node('p', {}, member.benefit), room.viewer.staff && member.role !== 'owner' && actions(
          room.viewer.role === 'owner' && room.market && member.kind === 'organization'
            && button('Manage supplier access', () => enableSupplier(room.market, member.wallet)),
          room.viewer.role === 'owner' && member.role !== 'organization' && button(member.role === 'moderator' ? 'Remove moderator role' : 'Make moderator',
            () => decision(member, member.role === 'moderator' ? 'member' : 'moderator')),
          (member.role !== 'moderator' || room.viewer.role === 'owner') && button('Remove access', () => decision(member, 'remove'), 'warn')))))]
  }

  function moderation(room) {
    return [section('Membership and organization requests'),
      room.requests.length ? room.requests.map(item => card(item.name, labels[item.kind === 'organization' ? 'organization' : 'member'] + ' · ' + item.status,
        node('div', { class: 'form' }, node('small', {}, short(item.wallet)), item.note && node('p', {}, item.note),
          item.benefit && node('p', {}, item.benefit), actions(button(item.status === 'removed' ? 'Restore access' : 'Approve', () => decision(item, 'approve'), 'primary'),
            item.status === 'pending' && button('Decline', () => decision(item, 'decline')))))) : empty('There are no requests to review.'),
      section('Active invitations'), button('Invite to collective', () => issue(room), 'primary'),
      room.invites.length ? room.invites.map(invite => card(invite.label || (invite.audience === 'organization' ? 'Organization invitation' : 'Member invitation'),
        (invite.audience === 'organization' ? 'Organization' : 'Personal member') + ' · '
        + (invite.wallet ? short(invite.wallet) + ' · ' : '') + 'Expires ' + new Date(invite.expires).toLocaleDateString(),
        button('Revoke invitation', () => update(path() + '/invites/' + invite._id + '/revoke', {}), 'warn')))
        : empty('Active links appear here after you create an invitation.')]
  }

  function roomView(room) {
    const viewer = room.viewer
    const pane = (id, label) => button(label, () => { state.pane = id; render(); return load() }, state.pane === id ? 'primary' : '')
    const header = [button('‹ All collectives', () => open(null), 'source-link'), title(room.title, room.about),
      viewer.organization && node('small', {}, 'Representing ' + viewer.organization.name),
      actions(badge(room.visibility === 'private' ? 'Private' : 'Public'), badge(labels[room.joinPolicy]), viewer.role && badge(labels[viewer.role], 'green'))]
    if (viewer.role) header.push(actions(pane('overview', 'Charter'), pane('conversation', 'Conversation'), pane('members', 'Members'),
      viewer.staff && pane('moderation', 'Moderation')))
    if (viewer.role && state.pane === 'conversation') return [...header, ...conversations(room)]
    if (viewer.role && state.pane === 'members') return [...header, ...members(room)]
    if (viewer.staff && state.pane === 'moderation') return [...header, ...moderation(room)]
    return [...header, section('Charter', areaFor(room.area).label), node('p', { class: 'community-charter' }, room.rules),
      button('Visit ' + areaFor(room.area).label, () => visit(room.area), 'source-link'),
      welcomeCard(room),
      viewer.role === 'organization' && room.visibility === 'public' && viewer.acceptsRules &&
        card('Public storefront', viewer.storefront ? 'Your storefront is visible in ' + areaFor(room.area).label + '.'
          : 'Publish a storefront on an available plot in this collective’s district.',
        button(viewer.storefront ? 'Remove storefront from map' : 'Publish storefront',
          () => update(path() + '/storefront', { publish: !viewer.storefront }), viewer.storefront ? '' : 'primary')),
      room.market && button('Open purchasing round', () => viewEscrow(room.market), 'primary wide'),
      viewer.role === 'owner' && !room.market && button('Set up escrow', () => escrow(room), 'wide'),
      viewer.staff && actions(button('Invite to collective', () => issue(room)), viewer.role === 'owner' && button('Edit rules', () => settings(room))),
      (viewer.role && viewer.role !== 'owner' || viewer.status === 'pending') && button(viewer.role ? 'Leave collective' : 'Withdraw application', () =>
        formDialog(viewer.role ? 'Leave this collective' : 'Withdraw this application',
          [node('p', {}, 'A new invitation or approval may be required to return.')], viewer.role ? 'Leave collective' : 'Withdraw application',
          async () => { await api(scoped(path() + '/leave'), { body: {} }); await open(null) }), 'source-link'),
      viewer.status === 'pending' && empty('Your application is awaiting a moderator’s decision.'),
      ['declined', 'removed'].includes(viewer.status) && empty('A moderator has closed access for this wallet.'),
      viewer.canJoin && button(room.joinPolicy === 'approval' ? 'Request membership' : 'Join collective', async () => {
        if (await authenticate() && state.room?.viewer.canJoin) join(state.room, 'person')
      }, 'primary wide'),
      viewer.canApply && button('Apply as an organization', async () => {
        if (await authenticate() && state.room?.viewer.canApply) join(state.room, 'organization')
      }, 'wide'),
      room.people.some(member => member.kind === 'organization') && section('Approved organizations'),
      ...room.people.filter(member => member.kind === 'organization').map(member => card(member.name, member.note,
        node('small', {}, member.benefit)))]
  }

  function view() {
    if (state.id) {
      if (state.loading) return [title('Collective'), empty('Opening collective…')]
      if (state.room) return roomView(state.room)
      return [title('Collective'), empty(state.error || 'This collective is unavailable.'),
        (state.access || !state.session) && button(state.access ? 'Sign in to open invitation' : 'Sign in with wallet', authenticate, 'primary'),
        button('Browse collectives', () => open(null))]
    }
    const directoryRows = rooms => rooms.length ? node('div', { class: 'rows' }, rooms.map(room =>
      row(room.title, [areaFor(room.area).label, room.membership === 'pending' ? 'Pending' : labels[room.joinPolicy]].join(' · '),
        room.visibility === 'private' ? 'Private' : '↗', () => open(room.id)))) : empty('Your collectives will appear here.')
    const directory = state.directory ?? { public: [], joined: [] }
    return [title('Collectives', 'Join a collective to discuss terms, invite neighbors and work with suppliers.'),
      actions(button('Create a collective', async () => { if (await authenticate()) settings() }, 'primary'),
        !state.session && button('Sign in with wallet', authenticate)),
      directory.joined.length > 0 && section('Your collectives'), directory.joined.length > 0 && directoryRows(directory.joined),
      section('Public collectives'), directoryRows(directory.public)]
  }

  function sessionChanged(wallet) {
    state.session = wallet
    roomRequest = null
    if (!wallet) { state.room = null; state.posts = []; state.directory = null }
    void Promise.allSettled([load(), loadDirectory()])
  }

  async function openConversation(id, channel = 'partners', organization = null) {
    await open(id, null, organization)
    if (state.room?.viewer.role) {
      Object.assign(state, { pane: 'conversation', channel: state.room.viewer.role === 'organization' ? 'partners' : channel })
      render()
      await load()
    }
  }

  async function manageInvitations(id) {
    await open(id)
    if (state.room?.viewer.staff) { state.pane = 'moderation'; render() }
  }

  return { state, view, open, openPartnerDesk: openConversation, openConversation, manageInvitations, load, loadDirectory, sessionChanged }
}
