import { randomBytes } from 'node:crypto'
import { parseAsset } from '@common-market/core/assets.js'
import { neighborhoodMessage, residenceFor, worldRegions } from '@common-market/core/neighborhood.js'
import { areaForPlot } from '@common-market/core/areas.js'
import { invitationRules } from './invitations.mjs'

const lower = value => value?.toLowerCase()
const isInvitation = value => typeof value === 'string' && /^[A-Za-z0-9_-]{22}$/.test(value)

export function createNeighborhood({ group, homes, profiles, rooms, markets, chainId, verify, fail }) {
  const key = wallet => group + ':' + lower(wallet)

  async function regions(parcels) {
    const [claims, locations] = await Promise.all([
      parcels ?? homes.find({ group, plotId: { $type: 'string' } }, { _id: 0, plotId: 1 }).lean(),
      rooms?.distinct('area', { group, area: /^region-/ }) ?? []
    ])
    return worldRegions(claims, locations)
  }

  async function homeDistrict(wallet, commonsAccount) {
    const home = wallet && await homes.findById(key(wallet), { plotId: 1 }).lean()
    const linked = !home?.plotId && commonsAccount && await homes.findOne({ group, commonsAccount, plotId: { $type: 'string' } }, { plotId: 1 }).lean()
    const plot = residenceFor(home?.plotId ?? linked?.plotId)
    const area = areaForPlot(plot)
    return area === 'square' ? null : area
  }

  async function invitationFor(code, verifiedWallet) {
    if (!isInvitation(code)) return null
    const host = await homes.findOne({ group, inviteCode: code, plotId: { $type: 'string' } },
      { wallet: 1, plotId: 1, inviteExpires: 1, inviteRecipient: 1 }).lean()
    return host && (!host.inviteExpires || host.inviteExpires > new Date()) && (!host.inviteRecipient || host.inviteRecipient === lower(verifiedWallet)) ? host : null
  }

  async function view(wallet, invitation, verifiedWallet) {
    const parcels = await homes.find({ group, plotId: { $type: 'string' } },
      { _id: 0, wallet: 1, plotId: 1, invitedBy: 1, design: 1, label: 1 }).sort({ plotId: 1 }).lean()
    const owner = wallet && (parcels.find(record => lower(record.wallet) === lower(wallet))
      ?? await homes.findById(key(wallet), { plotId: 1, invitedBy: 1 }).lean())
    const host = await invitationFor(invitation, verifiedWallet)
    const interests = parcels.length ? await profiles.find({ group, wallet: { $in: [...new Set(parcels.flatMap(record => [record.wallet, lower(record.wallet)]))] } },
      { _id: 0, wallet: 1, interests: 1, name: 1, published: 1 }).lean() : []
    const byWallet = new Map(interests.map(record => [lower(record.wallet), record]))
    return {
      wallet: wallet ?? null, owned: owner?.plotId ?? null, invitedBy: owner?.invitedBy ?? null,
      invitation: host ? { wallet: lower(host.wallet), plotId: host.plotId } : null, regions: await regions(parcels),
      homes: parcels.map(parcel => {
        const profile = byWallet.get(lower(parcel.wallet))
        return { wallet: lower(parcel.wallet), plotId: parcel.plotId, design: parcel.design, label: parcel.label,
          name: profile?.published ? profile.name : undefined, interests: profile?.interests ?? [],
          invited: Boolean(wallet && lower(parcel.invitedBy) === lower(wallet)) }
      })
    }
  }

  async function place(wallet, body, commonsAccount = null) {
    const { plot, signedAt } = body
    const invite = body.invite || null
    const parcel = residenceFor(plot)
    if (plot !== null && !parcel) fail('Choose an available residential plot.', 400)
    if (invite !== null && !isInvitation(invite)) fail('This neighborhood invitation is invalid.', 400)
    const label = typeof body.label === 'string' ? body.label.trim().slice(0, 24) : ''
    let design = null
    try { if (plot && body.design) design = parseAsset(body.design, 'building') }
    catch (error) { fail(error.message, 400) }
    const message = neighborhoodMessage({ action: 'place', chain: chainId, wallet, signedAt, plot, invite, design, label })
    await verify(wallet, body.signature, signedAt, message)
    const _id = key(wallet)
    const current = await homes.findById(_id).lean()
    if (parcel?.region && plot !== current?.plotId && !(await regions()).some(region => region.id === parcel.region)) {
      fail('This region will open when more residential plots are claimed.', 409)
    }
    if (plot === 'square' && current?.plotId !== 'square') fail('Choose a residential plot outside the town square.', 400)
    if (!plot && !current?.plotId) return view(wallet, null)
    if (plot && !current?.plotId && !commonsAccount && !await markets.isAdmitted(wallet)) {
      fail('Connect a verified Agent Commons account or use an admitted market wallet to publish a home.', 403)
    }
    const host = plot && invite ? await invitationFor(invite, wallet) : null
    if (plot && invite && !host) fail('This invitation no longer points to an occupied plot.', 409)
    const invitedBy = host && lower(host.wallet) !== lower(wallet) ? host.wallet : current?.invitedBy ?? null
    try {
      const identity = plot && (current?.commonsAccount || commonsAccount)
      const update = { $set: { group, wallet, plotId: plot, invitedBy, signedAt, label: plot ? label : '', design,
        ...(identity ? { commonsAccount: identity } : {}) }, ...(plot ? {} : { $unset: { inviteCode: 1, commonsAccount: 1, inviteExpires: 1, inviteRecipient: 1, inviteLabel: 1 } }) }
      await homes.updateOne({ _id, signedAt: { $lt: signedAt } }, update, { upsert: true })
    } catch (error) {
      if (error.code === 11000) {
        if (error.keyPattern?.plotId) fail('Another neighbor claimed that plot. Choose another one.', 409)
        if (error.keyPattern?.commonsAccount) fail('This Agent Commons account already has a published home.', 409)
        fail('A newer change to your home is already saved.', 409)
      }
      throw error
    }
    return view(wallet, null)
  }

  async function invite(wallet, { signedAt, signature }) {
    const message = neighborhoodMessage({ action: 'invite', chain: chainId, wallet, signedAt })
    await verify(wallet, signature, signedAt, message)
    const _id = key(wallet)
    const existing = await homes.findOneAndUpdate(
      { _id, plotId: { $type: 'string' }, inviteCode: { $exists: false } },
      { $set: { inviteCode: randomBytes(16).toString('base64url') } }, { returnDocument: 'after' }
    ).lean() ?? await homes.findOne({ _id, plotId: { $type: 'string' } }).lean()
    if (!existing?.inviteCode) fail('Claim a home plot to invite someone nearby.', 409)
    return { invite: existing.inviteCode }
  }

  async function manageInvitation(wallet, input) {
    if (!wallet) fail('Sign in with your home wallet to manage invitations.', 401)
    const filter = { _id: key(wallet), plotId: { $type: 'string' } }
    if (input?.revoke === true) {
      await homes.updateOne(filter, { $unset: { inviteCode: 1, inviteExpires: 1, inviteRecipient: 1, inviteLabel: 1 } })
      return { invitation: null }
    }
    const projection = { inviteCode: 1, inviteExpires: 1, inviteRecipient: 1, inviteLabel: 1 }
    let home
    if (input) {
      const rules = invitationRules(input, fail)
      home = await homes.findOneAndUpdate(filter, { $set: { inviteCode: randomBytes(16).toString('base64url'),
        inviteExpires: rules.expires, inviteRecipient: rules.wallet, inviteLabel: rules.label } }, { projection, returnDocument: 'after' }).lean()
      if (!home) fail('Claim a home plot to invite someone nearby.', 409)
    } else home = await homes.findOne(filter, projection).lean()
    return { invitation: home?.inviteCode && (!home.inviteExpires || home.inviteExpires > new Date())
      ? { code: home.inviteCode, expires: home.inviteExpires, wallet: home.inviteRecipient, label: home.inviteLabel } : null }
  }

  return { view, regions, homeDistrict, place, invite, manageInvitation }
}
