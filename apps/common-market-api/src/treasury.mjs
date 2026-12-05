import official from '@bloxchain/contracts/official-deployed-addresses.json' with { type: 'json' }
import {
  EngineBlox, GUARD_CONTROLLER_FUNCTION_SELECTORS as GUARD, GUARD_CONTROLLER_OPERATION_TYPES as GUARD_OPS, GuardConfigActionType, GuardController,
  MetaTransactionSigner, RUNTIME_RBAC_FUNCTION_SELECTORS as RBAC, RUNTIME_RBAC_OPERATION_TYPES as RBAC_OPS, RoleConfigActionType, RuntimeRBAC, TxAction,
  encodeAddFunctionToRole, encodeAddTargetToWhitelist, encodeAddWallet, encodeCreateRole, flowReadiness, formatFlowReadiness, getOfficialAddress,
  guardConfigBatchExecutionParams, readInnerOutcomes, resolveOfficialNetwork, roleConfigBatchExecutionParams
} from '@bloxchain/sdk'
import { createPublicClient, createWalletClient, encodeAbiParameters, http, keccak256, toBytes } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { baseSepolia, sepolia } from 'viem/chains'

// The bargaining agent's treasury is a Bloxchain governed account (BasicAccount). Authority is split:
//   owner (the market's human operator)  sets the rules: which tokens, which roles. Never needed for routine payments.
//   BARGAINER role (the bargaining agent) may sign one thing: a transfer of the allowed stablecoin.
//   broadcaster (the market relayer)     submits signed requests and pays gas. It cannot sign anything itself.
// Everything else (another token, another signer, a rule change without the owner) is refused on-chain.
export const BARGAINER_ROLE = keccak256(toBytes('BARGAINER'))
export const ERC20_TRANSFER = EngineBlox.ERC20_TRANSFER_SELECTOR
const TRANSFER_OPERATION = keccak256(toBytes('ERC20_TRANSFER'))
const testNetworks = { [baseSepolia.id]: baseSepolia, [sepolia.id]: sepolia }

export function bloxNetwork(chainId) {
  return testNetworks[Number(chainId || sepolia.id)]
}

export function bloxClients(env) {
  const chain = bloxNetwork(env.BLOX_CHAIN_ID)
  if (!chain) throw new Error('Use Base Sepolia or Sepolia for the governed treasury.')
  const rpc = env.BLOX_RPC_URL || (chain.id === sepolia.id ? env.SEPOLIA_RPC_URL || 'https://ethereum-sepolia-rpc.publicnode.com' : undefined)
  const transport = http(rpc, { timeout: 12000, retryCount: 0 })
  const client = createPublicClient({ chain, transport })
  const wallet = key => createWalletClient({ account: privateKeyToAccount(key), chain, transport })
  return { client, wallet, chain, network: resolveOfficialNetwork(official, chain.id) }
}

/** Runs a guard or role configuration batch: the owner signs it, the relayer submits it, and the inner record must complete. */
export async function configBatch({ client, wallet, chain, network }, { account, ownerKey, relayerKey }, kind, actions, sendOptions = {}) {
  const guard = kind === 'guard'
  const Wrapper = guard ? GuardController : RuntimeRBAC
  const owner = privateKeyToAccount(ownerKey).address
  const relayer = privateKeyToAccount(relayerKey).address
  const definitions = getOfficialAddress(network, guard ? 'GuardControllerDefinitions' : 'RuntimeRBACDefinitions')
  const params = (guard ? guardConfigBatchExecutionParams : roleConfigBatchExecutionParams)(client, definitions, actions)
  const asOwner = new Wrapper(client, wallet(ownerKey), account, chain)
  const metaParams = await asOwner.createMetaTxParams(account, guard ? GUARD.GUARD_CONFIG_BATCH_META_SELECTOR : RBAC.ROLE_CONFIG_BATCH_META_SELECTOR,
    TxAction.SIGN_META_REQUEST_AND_APPROVE, 3600n, 0n, owner)
  const unsigned = await asOwner.generateUnsignedMetaTransactionForNew(owner, account, 0n, 0n, guard ? GUARD_OPS.CONTROLLER_CONFIG_BATCH : RBAC_OPS.ROLE_CONFIG_BATCH,
    guard ? GUARD.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR : RBAC.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR, params, metaParams)
  const signed = await new MetaTransactionSigner(client, wallet(ownerKey), account, chain).signMetaTransactionWithWallet(unsigned)
  const asRelayer = new Wrapper(client, wallet(relayerKey), account, chain)
  const result = await asRelayer[guard ? 'guardConfigBatchRequestAndApprove' : 'roleConfigBatchRequestAndApprove'](signed, { from: relayer, ...sendOptions })
  return confirmInner(client, result.hash)
}

/** A mined receipt is not a result: the inner Bloxchain record must say COMPLETED. */
export async function confirmInner(client, hash) {
  const receipt = await client.waitForTransactionReceipt({ hash, timeout: 180000, pollingInterval: 2000 })
  const outcomes = receipt.status === 'success' ? readInnerOutcomes(receipt) : []
  const completed = outcomes.some(outcome => outcome.statusName === 'COMPLETED' || outcome.status === 5)
  return { hash, status: receipt.status, completed, outcomes }
}

/**
 * The rules the account should hold: the stablecoin on the transfer whitelist, the agent's signing grant, the relayer's execute grant.
 * The grants leave handlerForSelectors to the SDK: the deployed transfer schema lists only itself as handler.
 */
export function rules({ client, network }, { token, bargainer }) {
  const rbac = getOfficialAddress(network, 'RuntimeRBACDefinitions')
  const guardDefs = getOfficialAddress(network, 'GuardControllerDefinitions')
  return {
    guard: [{ actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST, data: encodeAddTargetToWhitelist(client, guardDefs, ERC20_TRANSFER, token) }],
    roles: [
      { actionType: RoleConfigActionType.CREATE_ROLE, data: encodeCreateRole(client, rbac, 'BARGAINER', 1n) },
      { actionType: RoleConfigActionType.ADD_WALLET, data: encodeAddWallet(client, rbac, BARGAINER_ROLE, bargainer) },
      { actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE, data: encodeAddFunctionToRole(client, rbac, BARGAINER_ROLE, {
        functionSelector: ERC20_TRANSFER, grantedActionsBitmap: 1 << TxAction.SIGN_META_REQUEST_AND_APPROVE }) },
      // The engine checks the signer on both the transfer and the handler it arrives through (requestAndApproveExecution).
      handlerGrant({ client, network }),
      { actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE, data: encodeAddFunctionToRole(client, rbac, EngineBlox.BROADCASTER_ROLE, {
        functionSelector: ERC20_TRANSFER, grantedActionsBitmap: 1 << TxAction.EXECUTE_META_REQUEST_AND_APPROVE }) }
    ]
  }
}

export function handlerGrant({ client, network }) {
  return { actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE, data: encodeAddFunctionToRole(client, getOfficialAddress(network, 'RuntimeRBACDefinitions'),
    BARGAINER_ROLE, { functionSelector: GUARD.REQUEST_AND_APPROVE_EXECUTION_SELECTOR, grantedActionsBitmap: 1 << TxAction.SIGN_META_REQUEST_AND_APPROVE }) }
}

/** Whether the agent's role can sign through the requestAndApproveExecution handler. */
export async function agentCanSign({ client, wallet, chain }, { account, readerKey }) {
  const permissions = await new RuntimeRBAC(client, wallet(readerKey), account, chain).getActiveRolePermissions(BARGAINER_ROLE).catch(() => [])
  return permissions.some(permission => permission.functionSelector === GUARD.REQUEST_AND_APPROVE_EXECUTION_SELECTOR)
}

export async function readiness({ client, wallet, chain }, { account, readerKey, token }) {
  const reader = new GuardController(client, wallet(readerKey), account, chain)
  const result = await flowReadiness(reader, { selector: ERC20_TRANSFER, targets: [token], accountAddress: account,
    roles: [{ role: BARGAINER_ROLE, actions: [TxAction.SIGN_META_REQUEST_AND_APPROVE] },
      { role: EngineBlox.BROADCASTER_ROLE, actions: [TxAction.EXECUTE_META_REQUEST_AND_APPROVE] }] })
  return { open: result.open, report: formatFlowReadiness(result) }
}

/**
 * A governed stablecoin transfer out of the account. signerKey signs the request, the relayer submits it.
 * expectRefusal sends it without the pre-flight check, so a refused request is mined and visible on the explorer.
 */
export async function governedTransfer({ client, wallet, chain }, { account, signerKey, relayerKey, token, to, amount, expectRefusal = false }) {
  const signer = privateKeyToAccount(signerKey).address
  const relayer = privateKeyToAccount(relayerKey).address
  // The relayer builds the request (the account's views are role-gated), the signer signs it, the relayer submits it.
  const asRelayer = new GuardController(client, wallet(relayerKey), account, chain)
  const metaParams = await asRelayer.createMetaTxParams(account, GUARD.REQUEST_AND_APPROVE_EXECUTION_SELECTOR, TxAction.SIGN_META_REQUEST_AND_APPROVE, 3600n, 0n, signer)
  const params = encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [to, amount])
  const unsigned = await asRelayer.generateUnsignedMetaTransactionForNew(signer, token, 0n, 300000n, TRANSFER_OPERATION, ERC20_TRANSFER, params, metaParams)
  const signed = await new MetaTransactionSigner(client, wallet(signerKey), account, chain).signMetaTransactionWithWallet(unsigned)
  return asRelayer.requestAndApproveExecution(signed, { from: relayer, ...(expectRefusal ? { simulationMode: 'skip', gas: 1500000n } : {}) })
}
