import 'server-only'
import { type Address, createPublicClient, http, parseAbiItem } from 'viem'
import { REQUIRED_RPC_URL } from '@/lib/blockchain/chain-constants'

const SUBMISSION_APPROVED = parseAbiItem(
  'event SubmissionApproved(uint256 indexed submissionId, address indexed approver, uint256 timestamp)'
)
const MAX_BLOCK_LOOKUPS = 12

/**
 * Transaction that approved a submission, or null when it cannot be found.
 *
 * The contract stores the approval block's timestamp, so the block is located by time
 * (Celo makes one block per second, which usually takes one step) and only that block's
 * logs are read. This avoids a log scan over the whole chain.
 */
export async function findApprovalTxHash(params: {
  contract: Address
  submissionId: bigint
  processedTimestamp: bigint
}): Promise<string | null> {
  const { contract, submissionId, processedTimestamp } = params
  if (processedTimestamp <= 0n) return null

  const client = createPublicClient({
    transport: http(REQUIRED_RPC_URL, { timeout: 8_000, retryCount: 1 }),
  })

  let block = await client.getBlock()
  for (let i = 0; i < MAX_BLOCK_LOOKUPS && block.timestamp !== processedTimestamp; i += 1) {
    const next = block.number + (processedTimestamp - block.timestamp)
    if (next < 0n) return null
    block = await client.getBlock({ blockNumber: next })
  }
  if (block.timestamp !== processedTimestamp) return null

  const logs = await client.getLogs({
    address: contract,
    event: SUBMISSION_APPROVED,
    args: { submissionId },
    fromBlock: block.number,
    toBlock: block.number,
  })
  return logs[0]?.transactionHash ?? null
}
