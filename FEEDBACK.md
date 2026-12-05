# Builder feedback

Notes from building Common Market with Hedera, Uniswap, Bloxchain and ENS. Published proof links are tracked in [the demo notes](docs/demo.md).

## Hedera

**What worked well**

- One ECDSA key works for both the EVM side (contract calls through the JSON-RPC relay) and the native side (HCS through `@hiero-ledger/sdk`). We did not need two sets of credentials.
- HCS is a good fit for an agent decision log. Each message is cheap, ordered and timestamped, and HashScan shows it right away, so anyone can audit what each agent decided and why.
- The mirror node REST API made it easy to find the account ID behind an EVM address (`/api/v1/accounts/{evm address}`) and to read balances without the SDK.

**Where we lost time**

- An EVM address only becomes a Hedera account once it receives HBAR. Our scripts first had to check the mirror node and explain this to whoever runs them. A short note in the EVM quick-starts would help.
- Funding a new test account took longer than wiring the existing escrow. A worked example showing how much test HBAR a full deployment and its first few HCS writes usually need would make the faucet step easier to plan.
- The Solidity payable value is in tinybars while wallet RPCs use 18 decimals. An end-to-end payable contract example that asserts the amount received would make it easier to catch this before moving from a local EVM to Hedera.

## ENS

**What worked well**

- The deployments page lists ENSv2 on Sepolia clearly. It says the Sepolia Universal Resolver and apps use ENSv2 and that the v1 Sepolia contracts are no longer used. That note saved us from registering on the wrong system.
- CCIP-read (EIP-3668) with wildcard resolution (ENSIP-10) is a strong fit for agent fleets. One resolver answers every agent name from live data, so a new agent is resolvable the moment it exists, with no transaction per agent.
- ENSIP-26 (`agent-context`, `agent-endpoint[...]`) is simple to adopt and easy to read in any client.

**Where we lost time**

- The ENSv2 `ETHRegistrar` charges in an ERC-20. The docs give mainnet token addresses but do not say which tokens the Sepolia registrar accepts. We found by calling `getRegisterPrice` that the Sepolia `MockUSDC` works and that anyone can mint it. One sentence in the docs would save this step.
- ENSIP-31 stores `payment-preference` in the ENSIP-24 `data` record. The chain-specific `addr` record gives the recipient, and the payment preference supplies the token. An example with a different recipient and token address would make this clear when setting up an agent seller.
- The gateway URL for a GET request carries the whole call as hex. Our web framework (Fastify) limits route parameters to 100 characters by default, so the first lookups returned 404 until we raised the limit. A note in the CCIP-read gateway guide would help.
- ENSIP-25 asks for an ERC-7930 address of the agent registry. Working examples for chains other than Ethereum mainnet would make it easier to check the encoding.

## Uniswap

**What worked well**

- The Base deployment table lists the v3 QuoterV2, SwapRouter02 and WETH addresses for Base Sepolia. We used these to quote against the existing WETH and Circle USDC pools without an API key.
- Reading all four fee tiers at the same block made the quote comparison reproducible. The pool with the highest output can change with size and liquidity, so the UI shows the expected and minimum USDC for that particular quote.
- The router can send test USDC directly to the selected agent wallet. One wallet approval covers the funding swap, and the on-chain receipt supplies the exact balance update.

**Where we lost time**

- The v3 addresses and function references are clear. Getting from a QuoterV2 return value to a user-controlled native ETH funding transaction involved assembling the expiry wrapper, minimum output, recipient and ETH refund from several references. A Base Sepolia example that covers that entire path would save time.
- A funding example could show how to check the recipient’s ERC-20 receipt on Base Sepolia and handle an empty fee tier without hiding good quotes from other pools.

[Funding source](apps/common-market-api/src/uniswap-funding.mjs#L25-L63) · [Funding UI](apps/common-market-app/public/funding.js#L124) · [Confirmed testnet swap](https://sepolia.basescan.org/tx/0xe9db83e194b6ba04cc4b00e40360966082dd39146d5b8405317aa015f8ea651e)

## Bloxchain

We used `@bloxchain/sdk` 2.0.2 and `@bloxchain/contracts` 2.0.0 with the official testnet catalog. The bargaining agent's treasury is a `BasicAccount` in which the agent signs, a relayer submits and the owner sets the rules. Base Sepolia lets the treasury use the same test USDC as the market's x402 payments.

**What worked well**

- `getOfficialBasicMint`, `getOfficialAddress` and `basicFactorySendGasLimit` meant we hard-coded no protocol addresses and no mint gas.
- The batch encoders (`encodeAddTargetToWhitelist`, `encodeCreateRole`, `encodeAddWallet`, `encodeAddFunctionToRole`) removed all hand-built calldata.
- `flowReadiness` and `formatFlowReadiness` gave a one-line answer on whether a flow was open. `readInnerOutcomes` made it easy to require a `COMPLETED` inner record instead of trusting the outer receipt.
- `simulationMode: 'skip'` with an explicit gas limit let us mine refused requests on purpose, so the refusals are visible on the explorer.
- The docs on the three locks, and on whitelists not being spend limits, set the right expectations early.

**Where we lost time**

- A custom role that signs request-and-approve transfers also needs a grant on the handler selector (`requestAndApproveExecution`), not only on `transfer`. The engine checks both in `_verifyMetaTxCommon`. The getting-started section on the three locks covers only the owner and broadcaster pair, which already hold the handler grants by default. We found the missing grant by reading `EngineBlox.sol`.
- `flowReadiness` on the `transfer` selector reported the flow as OPEN while our custom signer still lacked the handler grant. The first payment then reverted with `SignerNotAuthorized`. A readiness check that also covers the handler would catch this.
- That revert first came back as an unknown selector (`0x3b94fe24`), because the ABI used to send the call does not include the shared errors. Decoding against `ALL_ERROR_ABI` named it. Attaching the shared errors to the wrapper ABIs would make reverts readable out of the box.
- The docs examples pass `handlerForSelectors: [REQUEST_AND_APPROVE_EXECUTION_SELECTOR]` for the built-in `transfer` schema. On the deployed Sepolia catalog, `getFunctionSchema` shows that schema listing only itself as handler. We left the value to the SDK default instead. A note on which value the deployed schema expects would remove the guesswork.
