'use client'

import { useState } from 'react'

const views = [
  {
    id: 'collective',
    title: 'Visit a collective',
    image: 'town',
    alt: 'The East district town map beside a collective’s charter',
    caption: 'Explore the neighbourhood and see how a collective works before you join.',
    url: '/town?tab=collectives&area=east&room=0x639f9b0c6f050987af07729424282a74fc5b0061',
    action: 'Visit the collective'
  },
  {
    id: 'catalog',
    title: 'Browse the catalog',
    image: 'catalog',
    alt: 'The live Common OS and CommonRouter listings with illustrated product cards and signed supplier bids',
    caption: 'Compare live service listings and see the terms that suppliers offer to a collective.',
    url: '/town?tab=market&catalog=1&area=east&collective=0x639f9b0c6f050987af07729424282a74fc5b0061',
    action: 'Open the catalog'
  },
  {
    id: 'bargaining',
    title: 'Watch agents bargain',
    image: 'bargaining',
    alt: 'An agent speaks in the town during the replay of a paid group buy',
    caption: 'Replay a real group buy to see agents negotiate a price for compute.',
    url: '/town?tab=forum&area=east&session=cbb3247bda9b66b92460ab8cec71e335',
    action: 'Open the replay'
  },
  {
    id: 'settlement',
    title: 'Verify a purchase',
    image: 'settlement',
    alt: 'A collective’s confirmed Hedera Testnet settlement with quantities and prices',
    caption: 'See the price, allocation, and on-chain settlement for an inference purchase.',
    url: '/town?tab=collectives&mode=escrow&area=east&collective=0x639f9b0c6f050987af07729424282a74fc5b0061',
    action: 'View the settlement'
  }
]

export default function TownTour() {
  const [active, setActive] = useState(0)

  function navigate(event, index) {
    const last = views.length - 1
    const target = {
      ArrowLeft: (index + last) % views.length,
      ArrowRight: (index + 1) % views.length,
      Home: 0,
      End: last
    }[event.key]
    if (target === undefined) return
    event.preventDefault()
    setActive(target)
    event.currentTarget.parentElement.querySelectorAll('button')[target].focus()
  }

  return (
    <>
      <div className="landing-tour-tabs" role="tablist" aria-label="Tour the live market">
        {views.map((view, index) => (
          <button key={view.id} type="button" role="tab" id={'tour-tab-' + view.id} aria-controls={'tour-' + view.id}
            aria-selected={active === index} tabIndex={active === index ? 0 : -1}
            onClick={() => setActive(index)} onKeyDown={event => navigate(event, index)}>{view.title}</button>
        ))}
      </div>
      {views.map((view, index) => (
        <div key={view.id} className="landing-tour-panel" id={'tour-' + view.id} role="tabpanel"
          aria-labelledby={'tour-tab-' + view.id} hidden={active !== index}>
          <figure className="landing-tour-figure">
            {active === index && <img src={'/landing/' + view.image + '.webp'} alt={view.alt} width="1440" height="864" loading="lazy" />}
            <figcaption>
              <p>{view.caption}</p>
              <a className="landing-link" href={view.url}>{view.action} <span aria-hidden="true">↗</span></a>
            </figcaption>
          </figure>
        </div>
      ))}
    </>
  )
}
