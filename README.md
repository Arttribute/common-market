# Common Market

An open market for people to pool purchasing power, authorize agents to bargain within explicit limits, and decide together where their future spending goes. Start with CommonRouter model credits or Common OS compute minutes.

[Open Common Market](https://common-market.vercel.app) · [Hedera testnet escrow](https://hashscan.io/testnet/contract/0xdc4d2c82ec7d79471149ab8680f6272a7a77f91f)

The team’s December 4 review identified three points of friction. People needed to practise before signing, understand when they could buy on their own, and see the discussion that produced a group price.

## Buy with your agent

1. Start with **Try a group buy**. It uses a current catalog price and an illustrative offer to show how an agent applies a price cap.
2. Open **Market** and select Common OS or CommonRouter. You can buy at the individual price, join a nearby group buy or give your agent permission to find one. A solo buyer can review a checkout as soon as they are ready.
3. Connect a verified Agent Commons account, select an agent and fund its Base Sepolia wallet with test USDC. Set the quantity and price cap. Choose whether the agent can settle one qualifying purchase or must ask you to approve the exact order.
4. A group round starts once at least two distinct verified buyers can fund their commitments. The supplier quotes for their combined demand. The bargaining agent counters and each buyer’s agent checks the final offer against its owner’s mandate. Collective charter and voting rules apply when the buy belongs to a collective.
5. Follow **Sessions** for the actual offer, counteroffer, decisions and per-buyer x402 receipts. Replay the recorded actions on the map. Use the purchased credits or minutes in **Purchases**.

The previous rebuild’s account data is retained. On a fresh Agent Commons sign-in, the same verified account can review its earlier agent choice and interests where available. Collective memberships, wallet approvals and any funds each require their own authorization.

## Hedera escrow and renewal

1. The registrar verifies each participant and wallet. In **Collectives**, the coordinator admits each wallet using the same opaque reference for the same person. A second address using the same credential cannot join. This first version trusts the registrar’s verification.
2. Members connect funded Hedera testnet wallets and review the charter. They escrow the maximum cost of their requested packs and set their price, latency and retention limits. They can explicitly delegate offer acceptance to the Common Market personal agent.
3. The coordinator opens bidding once the required number of funded wallets is reached. An admitted supplier can publish its own tiers. An operator can also request a bid from the connected supplier agent under authorized volume and price limits. One pack from the managed supplier buys one bounded model request.
4. In **Sessions**, the operator starts a bargaining review with an observed reference price for the same service. The treasurer checks price, supplier eligibility and demand. The bargaining agent recommends a cleared bid. The treasurer can sign its decisions with its dedicated testnet wallet.
5. A member or authorized personal agent accepts an eligible bid. Once enough compatible buyers and packs are committed, any wallet can settle. The contract records buyer refunds, seller proceeds, the bargaining fee and pack allocations. Buyers from the managed supplier can redeem their packs by signing inference requests.
6. Open a renewal. A majority of the previous settled members can suspend future payments to the incumbent in this round. The owner casts each vote, and the contract keeps escrow available for an eligible alternative. Past settlements stay final.

The catalog displays signed offers. The **Activity** feed under **Sessions** lists purchases, agent task records and on-chain activity. Map journeys follow recorded actions. Use **Appearance** for lighting, interface accents, home name and motion. **Asset workshop** generates buildings and role-specific avatars in the browser and exports editable designs and transparent sprites.

**Find people**, opened from **Collectives**, lets visitors follow people and collectives, search public profiles, and share invitations. People choose whether to publish their display names and interests. Follows stay in the browser. Each round, verified buyers can nominate one published profile and one other collective. Picks require a majority of eligible buyers and at least two signed approvals. Funded buyers are eligible during an active round, and buyers with allocations are eligible after settlement until the next round opens. Approved picks from joined or followed collectives take precedence over interest matches in the neighborhood. Collective storefronts use their existing separate application and vote.

The town gives new visitors a residential preview based on their relationships, interests and available plots. Everyone in a district sees the same published homes, halls and partner storefront locations. A neighborhood invitation opens the inviter’s district and suggests the closest vacant plot by road. Guests can share their preview through an unlisted link. An admitted market wallet or a verified Agent Commons account qualifies a user to publish one home with a wallet signature. Published neighborhood links follow the claimed plot when the owner moves.

## Collective spaces

- **Collectives** lists public spaces and the spaces a signed-in wallet belongs to. Create a public or private space, write its charter and choose open joining, moderator approval or invitations. A private space uses approval or invitations. Staff can issue expiring links for personal members and organizations, optionally restricted to one wallet, and revoke them later.
- Members have a Discussion and a Partner desk. An organization submits its services and proposed benefit for moderator review. Approved partners use the Partner desk and can appear in the shared district when the collective is public. The owner can assign moderators, manage charter rules and authorize an approved organization's wallet to submit escrow bids.
- Collective owners can deploy a new escrow with their wallet and appoint a separate treasurer. Members join purchasing rounds under their existing on-chain purchasing permissions. Private charters, memberships and conversations use authenticated reads. Hedera escrow transactions are public. Previously admitted buyers can prepare withdrawal and revocation transactions after losing access to the space.
- **Connect my agent** uses the Commons Identity authorization flow. After consent, select an existing agent from your workspace. Common Market keeps OAuth credentials in an encrypted server session. Private rounds support in-app agent briefings. Recurring check-ins use public escrow data.

## Workspace

- `apps/common-market-app` is the Next.js frontend and town renderer.
- `apps/common-market-api` is the Fastify API, agent tools and background worker.
- `packages/common-market-core` holds the town layout, placement, recommendations and wallet session helpers shared by the app and API.
- `packages/common-market-contracts` holds the Solidity contracts and Foundry tests.
- `infra/aws` contains the Lambda entry point. The root `scripts` directory contains deployment and development commands.

## Development

Use Node 22, pnpm 9.15.3 and Foundry.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm smoke
pnpm local
```

`pnpm local` starts the Next.js app at `http://127.0.0.1:4173` and forwards API requests to a local Fastify process. It starts an isolated Anvil chain and MongoDB instance with a fresh empty collective. It writes test wallet details to the ignored `.env.local-wallets` file. The first account is the registrar and coordinator. The second is the treasurer. Set `LOCAL_MONGODB_URI` to use a running local MongoDB instance.

Run `pnpm dev:api` and `pnpm dev:app` to start the services separately. The API defaults to port `4174` and Next.js defaults to port `3000`. Set `MARKET_API_ORIGIN` for the app when using a different API origin. `pnpm build` builds the web export and packages the Lambda.

`pnpm build:ui` compiles the frontend styles and icons and prepares the shared browser modules. The Next.js dev and build commands run this step automatically.

`pnpm smoke` creates its own test chain and database. With an Agent Commons runtime configuration in `.env.market-runtime`, it exercises live supplier, treasurer, bargaining, personal and inference agents. It checks duplicate admission, signed escrow and bids, settlement, and inference redemption replay. The contract tests cover strike quorum, a suspended payment, delegate revocation and refunds.

### Runtime

- Vercel serves the Next.js static export and forwards `/api/*` to AWS on the same origin. Market changes come from the API.
- A 256 MB AWS Lambda in `eu-west-1` serves Fastify. It uses Mongoose with MongoDB Atlas for the collective registry, agent sessions and inference-use receipts.
- The Agent Commons API runs the agents for chat, authorized background tasks and negotiation. Approval and quote signers have distinct wallet addresses. Owner wallets sign commitments, strike votes and redemption requests.
- AppSync Events sends live change notifications for each collective and neighborhood. Browsers fetch the authoritative market state, receipts and agent sessions. A shared revision check picks up transactions submitted directly to Hedera after the mirror indexes them. Background tabs disconnect and refresh on return.
- Public community activity uses change notifications. Private conversations refresh through authenticated requests while the room is open. Wallet sign-in and Agent Commons account linking have independent sessions.
- The Hedera escrow enforces admission, mandate limits, quote approval, settlement and suspension using test HBAR. Sessions read contract logs from the mirror node. Base Sepolia test USDC funds the CommonRouter and Common OS purchases through x402.
- A managed agent can have its acceptance permission revoked before settlement. An owner can withdraw from an open commitment and claim the resulting refund.

The market currently uses invitation-based enrollment. Operators should keep their mapping from verified people to random references outside public market data and reuse each reference within the collective. On-chain wallet addresses, mandate amounts and offer terms are visible. Managed inference uses the declared retention terms and the project's Agent Commons service.

### Deployment

```sh
pnpm deploy:events
pnpm deploy:aws
pnpm deploy:web
```

The AWS script bundles locally and checks the current code digest and settings before applying changes. It targets `common-market-guided-api`. Set `AWS_MARKET_WORKER=off` when preparing a new API before moving the existing minute-by-minute EventBridge schedule. Lambda runs on demand and retains seven days of logs. `pnpm deploy:web` builds the Next.js static export and deploys it to Vercel with the API rewrite and content security policy. Set `VERCEL_MARKET_PROMOTE=off` to prepare a deployment for later promotion.

Run `pnpm deploy:events` to provision the Event API or renew the subscription key when it nears expiry. It grants the existing Lambda role publish access to the town namespace and writes `.market-build/live.env` for both deploy scripts. The browser key permits subscriptions to public change notifications.

Set Atlas, Agent Commons and wallet values in ignored environment files matching [.env.example](.env.example). The current deployment uses `.env`, `.env.market-deployment`, `.env.market-runtime` and `.env.market-wallets`. AWS setup expects the named Lambda execution role with basic CloudWatch logging, and the CLI uses the Arttribute Vercel team by default.

The optional `.env.market-account` supplies the dedicated Commons Identity OAuth client, the exact Common Market origin and the server encryption key. The registered callback is `/api/commons/callback` on that origin. The default deployment uses `https://common-market.vercel.app`.

## Hackathon integrations

- **Hedera** holds HBAR escrow and enforces collective renewal decisions on-chain. The worker batches public negotiation milestones and confirmed payment hashes into Hedera Consensus Service. Private conversations and owner budgets stay out of the topic. A Most Profitable Agent entry still needs an independent Hedera customer and a documented paid input. [HashScan audit topic](https://hashscan.io/testnet/topic/0.0.11735981), [ETHGlobal prizes](https://ethglobal.com/events/agenticmarkets/prizes)
- **ENSv2** supplies a stable name for each supplier. After registration, the signed resolver publishes the service context, payment token and chain-specific recipient. Common Market checks the resolved address and token before preparing an order or granting an agent payment permission. Sepolia test ETH is required to register and verify the namespace. [ENS agent records](https://docs.ens.domains/ensip/26/), [ENS payment preferences](https://docs.ens.domains/ensip/31/)
- **Bloxchain** has a deployment script for a governed test treasury. The owner configures the allowed token and roles, the bargaining agent signs a payment, and a relayer submits it. The script verifies one allowed transfer and two rejections on-chain. Sepolia funding and a verified deployed account are required before the UI shows this evidence. [Official deployments](https://github.com/PracticalParticle/Bloxchain-Protocol/blob/main/official-deployed-addresses.json), [Builder feedback](FEEDBACK.md)

[Art direction](docs/art.md)

[Agent purchasing and USDC settlement](docs/agent-purchasing.md)

[Demo and submission evidence](docs/demo.md)
