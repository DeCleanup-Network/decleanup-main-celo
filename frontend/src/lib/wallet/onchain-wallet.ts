import 'server-only'
import {
  type Address,
  AbiDecodingZeroDataError,
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  createPublicClient,
  getAddress,
  http,
} from 'viem'
import { REQUIRED_RPC_URL } from '@/lib/blockchain/chain-constants'

const SAFE_ABI = [
  {
    type: 'function',
    name: 'getOwners',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'address[]' }],
  },
  {
    type: 'function',
    name: 'getThreshold',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ type: 'uint256' }],
  },
] as const

/** EIP-7702: an ordinary wallet that delegates to contract code still has one private key. */
const DELEGATION_PREFIX = '0xef0100'

export type OnchainWallet =
  | { kind: 'eoa' }
  | { kind: 'safe'; owners: Address[] }
  | { kind: 'other' }

function client() {
  return createPublicClient({
    transport: http(REQUIRED_RPC_URL, { timeout: 8_000, retryCount: 1 }),
  })
}

function isNotASafeError(error: unknown): boolean {
  return (
    error instanceof BaseError &&
    error.walk(
      (e) =>
        e instanceof ContractFunctionRevertedError ||
        e instanceof ContractFunctionZeroDataError ||
        e instanceof AbiDecodingZeroDataError
    ) !== null
  )
}

/**
 * What an address is, read from the chain only (no database mapping, no predicted addresses).
 * Throws when the chain cannot be read, so a failed call is never mistaken for an answer.
 */
export async function readOnchainWallet(address: Address): Promise<OnchainWallet> {
  const rpc = client()
  const code = await rpc.getCode({ address })
  if (!code || code === '0x' || code.toLowerCase().startsWith(DELEGATION_PREFIX)) {
    return { kind: 'eoa' }
  }
  try {
    const [owners] = await Promise.all([
      rpc.readContract({ address, abi: SAFE_ABI, functionName: 'getOwners' }),
      rpc.readContract({ address, abi: SAFE_ABI, functionName: 'getThreshold' }),
    ])
    return { kind: 'safe', owners: owners.map((owner) => getAddress(owner)) }
  } catch (error) {
    if (isNotASafeError(error)) return { kind: 'other' }
    throw error
  }
}
