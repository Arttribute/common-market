# Common Market

An open market for people to pool purchasing power, authorize agents to bargain within explicit limits, and decide together where their future spending goes. The first collective buys AI inference.

[Open Common Market](https://common-market.vercel.app) · [Hedera testnet escrow](https://hashscan.io/testnet/contract/0xdc4d2c82ec7d79471149ab8680f6272a7a77f91f)

The team’s meeting identified committed demand as the supplier incentive and the treasurer as a separate check on price and terms. The first version makes those ideas visible as funded escrow, competing signed bids, individual agent decisions and a renewal vote. The right to withdraw a mandate or vote on future spending stays with its owner.

## First purchasing cycle

1. The registrar verifies each participant and wallet. In **Collectives**, the coordinator admits each wallet using the same opaque reference for the same person. A second address using the same credential cannot join. This first version trusts the registrar’s verification.
2. Members connect funded Hedera testnet wallets and review the charter. They escrow the maximum cost of their requested packs and set their price, latency and retention limits. They can explicitly delegate offer acceptance to the Common Market personal agent.
3. The coordinator opens bidding once the required number of funded wallets is reached. An admitted supplier can publish its own tiers. An operator can also request a bid from the connected supplier agent under authorized volume and price limits. One pack from the managed supplier buys one bounded model request.
4. In **Forum**, the operator starts a bargaining review with an observed reference price for the same service. The treasurer checks price, supplier eligibility and demand. The bargaining agent recommends a cleared bid. The treasurer can sign its decisions with its dedicated testnet wallet.
5. A member or authorized personal agent accepts an eligible bid. Once enough compatible buyers and packs are committed, any wallet can settle. The contract records buyer refunds, seller proceeds, the bargaining fee and pack allocations. Buyers from the managed supplier can redeem their packs by signing inference requests.
6. Open a renewal. A majority of the previous settled members can suspend future payments to the incumbent in this round. The owner casts each vote, and the contract keeps escrow available for an eligible alternative. Past settlements stay final.

The catalog displays signed offers. Forum sessions include real Agent Commons task IDs and on-chain activity. Map journeys follow actions and recorded events. Use **Appearance** for lighting, interface accents, home name and motion. **Asset workshop** generates buildings and role-specific avatars in the browser and exports their editable designs and transparent sprites.

**Discover** lets visitors follow people and collectives, search public profiles, and share invitations. People choose whether to publish their display names and interests. Follows stay in the browser. Each round, verified buyers can nominate one published profile and one other collective. Picks require a majority of eligible buyers and at least two signed approvals. Funded buyers are eligible during an active round, and buyers with allocations are eligible after settlement until the next round opens. Approved picks from joined or followed collectives take precedence over interest matches in the neighborhood. Collective storefronts use their existing separate application and vote.

The town gives new visitors a residential preview based on their relationships, interests and available plots. Everyone in a district sees the same published homes, halls and partner storefront locations. A neighborhood invitation opens the inviter’s district and suggests the closest vacant plot by road. Guests can share their preview through an unlisted link. An admitted market wallet or a verified Agent Commons account qualifies a user to publish one home with a wallet signature. Published neighborhood links follow the claimed plot when the owner moves.

## Collective spaces

- **Collectives** lists public spaces and the spaces a signed-in wallet belongs to. Create a public or private space, write its charter and choose open joining, moderator approval or invitations. A private space uses approval or invitations. Staff can issue expiring links for personal members and organizations, optionally restricted to one wallet, and revoke them later.
- Members have a Discussion and a Partner desk. An organization submits its services and proposed benefit for moderator review. Approved partners use the Partner desk and can appear in the shared district when the collective is public. The owner can assign moderators, manage charter rules and authorize an approved organization's wallet to submit escrow bids.
- Collective owners can deploy a new escrow with their wallet and appoint a separate treasurer. Members join purchasing rounds under their existing on-chain purchasing permissions. Private charters, memberships and conversations use authenticated reads. Hedera escrow transactions are public. Previously admitted buyers can prepare withdrawal and revocation transactions after losing access to the space.
- **Connect Agent Commons** uses the Commons Identity authorization flow. After consent, select an existing agent from your workspace. Common Market keeps OAuth credentials in an encrypted server session. Private rounds support in-app agent briefings. Recurring check-ins use public escrow data.

## Development

Use Node 22, pnpm 9.15.3 and Foundry.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm smoke
pnpm local
```

`pnpm local` starts an isolated Anvil chain and MongoDB instance with a fresh empty collective. It writes test wallet details to the ignored `.env.local-wallets` file. The first account is the registrar and coordinator. The second is the treasurer. Set `LOCAL_MONGODB_URI` to use a running local MongoDB instead.

The page needs no bundler. `pnpm build:ui` compiles `styles/market.css` with Tailwind into `public/market.css` and writes the Lucide icons the page uses to `public/icons.js`. Run it after changing styles or icon names. `pnpm deploy:web` runs it first. Fonts are served from `public/fonts` because the content policy allows no outside sources.

`pnpm smoke` creates its own test chain and database. With an Agent Commons runtime configuration in `.env.market-runtime`, it exercises live supplier, treasurer, bargaining, personal and inference agents. It checks duplicate admission, signed escrow and bids, settlement, and inference redemption replay. The contract tests cover strike quorum, a suspended payment, delegate revocation and refunds.

### Runtime

- Vercel serves the static town and forwards `/api/*` to AWS. Market changes come from the API.
- A 256 MB AWS Lambda in `eu-west-1` serves Fastify. It uses Mongoose with MongoDB Atlas for the collective registry, agent sessions and inference-use receipts.
- The Agent Commons A2A API runs the agents on demand. Approval and quote signers have distinct wallet addresses. Owner wallets sign commitments, strike votes and redemption requests.
- AppSync Events sends live change notifications for each collective and neighborhood. Browsers fetch the authoritative market state, receipts and agent sessions. A shared revision check picks up transactions submitted directly to Hedera after the mirror indexes them. Background tabs disconnect and refresh on return.
- Public community activity uses change notifications. Private conversations refresh through authenticated requests while the room is open. Wallet sign-in and Agent Commons account linking have independent sessions.
- Hedera testnet holds funds and enforces admission, mandate limits, quote approval, settlement and suspension. Forum activity reads the latest contract logs from the mirror node. The deployment uses test HBAR.
- A managed agent can have its acceptance permission revoked before settlement. An owner can withdraw from an open commitment and claim the resulting refund.

The market currently uses invitation-based enrollment. Operators should keep their mapping from verified people to random references outside public market data and reuse each reference within the collective. On-chain wallet addresses, mandate amounts and offer terms are visible. Managed inference uses the declared retention terms and the project's Agent Commons service.

### Deployment

```sh
pnpm deploy:events
pnpm deploy:aws
pnpm deploy:web
```

The AWS script bundles locally and checks the current code digest and settings before applying changes. The Vercel script uploads just the static files and rewrite configuration. Frontend changes can ship independently. Runtime tasks run on request, Lambda has a short timeout, and its logs retain seven days. The API has neither a scheduled worker nor a dedicated build service.

Run `pnpm deploy:events` to provision the Event API or renew the subscription key when it nears expiry. It grants the existing Lambda role publish access to the town namespace and writes `.market-build/live.env` for both deploy scripts. The browser key permits subscriptions to public change notifications.

Set Atlas, Agent Commons and wallet values in ignored environment files matching [.env.example](.env.example). The current deployment uses `.env`, `.env.market-deployment`, `.env.market-runtime` and `.env.market-wallets`. AWS setup expects the named Lambda execution role with basic CloudWatch logging, and the CLI uses the Arttribute Vercel team by default.

The optional `.env.market-account` supplies the dedicated Commons Identity OAuth client, the exact Common Market origin and the server encryption key. The registered callback is `/api/commons/callback` on that origin. The default deployment uses `https://common-market.vercel.app`.

## Hackathon integrations

- **Hedera** runs the economic mechanism. The bargaining wallet earns the contract fee when a deal settles. A Most Profitable Agent submission still needs evidence of an independent customer payment and an input paid by the agent. [ETHGlobal prizes](https://ethglobal.com/events/agenticmarkets/prizes)
- **ENS** can resolve a supplier’s agent endpoint and verify it against its Hedera settlement wallet before review or dispatch. Set the supplier wallet-to-name mapping and an Ethereum or Sepolia RPC. Register the supplier’s name and publish the chain-address record and the A2A endpoint to activate it. [ENS agent records](https://docs.ens.domains/ensip/26/), [ENS chain addresses](https://docs.ens.domains/ensip/11/)
- **Bloxchain, Tachi and Uniswap** are future integration candidates for governed accounts, Bitcoin-specific procurement and treasury conversion respectively. The first purchase uses Hedera-native escrow and the market's own spending controls. [Bloxchain networks](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/official-deployed-addresses.json), [Tachi EVM](https://docs.tachibtc.com/evm/), [Uniswap supported chains](https://developers.uniswap.org/docs/trading/swapping-api/supported-chains)

[Art direction](docs/art.md)

[Agent purchasing and USDC settlement](docs/agent-purchasing.md)
