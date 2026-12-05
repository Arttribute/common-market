export const interestOptions = ['AI', 'Compute', 'Internet', 'Subscriptions', 'Energy', 'Hardware']

const categories = {
  ai: /\b(ai|artificial intelligence|inference|language models?)\b/i,
  compute: /\b(compute|computing|gpu|inference|hosting|cloud)\b/i,
  internet: /\b(internet|broadband|fibre|fiber|connectivity)\b/i,
  subscriptions: /\b(subscriptions?|streaming|renewals?)\b/i,
  energy: /\b(energy|power|solar|electricity)\b/i,
  hardware: /\b(hardware|laptops?|devices?|equipment)\b/i
}

export function normalizeInterests(values) {
  if (!Array.isArray(values) || values.length > 12) throw new Error('Choose up to 12 interests.')
  const topics = values.map(value => {
    if (typeof value !== 'string') throw new Error('Enter an interest as text.')
    const topic = value.trim().toLocaleLowerCase('en').replace(/\s+/g, ' ')
    if (!/^[\p{L}\p{N}][\p{L}\p{N} +&.-]{0,31}$/u.test(topic)) throw new Error('Use short interest names, up to 32 characters each.')
    return topic
  })
  return [...new Set(topics)].sort()
}

export function collectiveInterests(entry, interests) {
  const description = [entry.title, entry.pack].filter(Boolean).join(' ').toLowerCase()
  const words = description.replace(/[^\p{L}\p{N}+& -]/gu, ' ')
  return interests.filter(interest => Object.hasOwn(categories, interest)
    ? categories[interest].test(description)
    : (' ' + words + ' ').includes(' ' + interest + ' '))
}

export function normalizeProfileName(value) {
  if (typeof value !== 'string' || value.trim().length > 32 || /\p{Cc}/u.test(value)) {
    throw new Error('Use a display name of up to 32 characters.')
  }
  return value.trim()
}

export function interestSignature({ wallet, chain, interests, signedAt, name }) {
  return ['Common Market interest profile', 'Wallet ' + wallet.toLowerCase(), 'Chain ' + chain,
    'Signed at ' + signedAt, 'Public interests ' + JSON.stringify(interests),
    ...(name === undefined ? [] : ['Public name ' + JSON.stringify(name)])].join('\n')
}
