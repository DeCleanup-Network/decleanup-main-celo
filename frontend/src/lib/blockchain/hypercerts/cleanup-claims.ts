import 'server-only'
import type { Address } from 'viem'
import { getSubmissionAddress } from '@/lib/blockchain/active-contracts'
import { REQUIRED_CHAIN_ID } from '@/lib/blockchain/chain-constants'
import { getCleanupDetailsFresh } from '@/lib/blockchain/contracts'
import { claimImpactUses, type CleanupSource } from '@/lib/supabase/impact-uses'
import { readOnchainWallet } from '@/lib/wallet/onchain-wallet'
import { cleanupIdsFromMetadata } from './cleanup-selection'
import type { HypercertRequest } from './types'

const READ_BATCH = 10

function hypercertSource(): CleanupSource {
  const contract = getSubmissionAddress()
  if (!contract) throw new Error('Submission contract address is not configured')
  return { chainId: REQUIRED_CHAIN_ID, contract }
}

function listIds(ids: string[]): string {
  const shown = ids.slice(0, 10).map((id) => `#${id}`).join(', ')
  return ids.length > 10 ? `${shown} and ${ids.length - 10} more` : shown
}

/**
 * Ids that are not approved cleanups of this person. Read from the chain: a request now holds
 * its cleanups, so nobody may name someone else's. Throws when the chain cannot be read.
 */
export async function findForeignCleanups(requester: Address, ids: string[]): Promise<string[]> {
  const ownership = new Map<string, Promise<boolean>>()
  const isRequesters = (submitter: string): Promise<boolean> => {
    const key = submitter.toLowerCase()
    const me = requester.toLowerCase()
    if (key === me) return Promise.resolve(true)
    let owned = ownership.get(key)
    if (!owned) {
      owned = readOnchainWallet(submitter as Address).then(
        (w) => w.kind === 'safe' && w.owners.some((owner) => owner.toLowerCase() === me)
      )
      ownership.set(key, owned)
    }
    return owned
  }

  const foreign: string[] = []
  for (let i = 0; i < ids.length; i += READ_BATCH) {
    const batch = ids.slice(i, i + READ_BATCH)
    const valid = await Promise.all(
      batch.map(async (id) => {
        const details = await getCleanupDetailsFresh(BigInt(id))
        return details.verified && !details.rejected && (await isRequesters(details.user))
      })
    )
    foreign.push(...batch.filter((_, index) => !valid[index]))
  }
  return foreign
}

export function foreignCleanupsMessage(ids: string[]): string {
  return `These cleanups are not your approved cleanups on this network: ${listIds(ids)}.`
}

/**
 * Hold a request's cleanups for it. Returns the reason when one of them is already used.
 * Called when the request is made and again right before it is published.
 */
export async function claimCleanupsForRequest(
  request: Pick<HypercertRequest, 'id' | 'metadata'>
): Promise<string | null> {
  const ids = cleanupIdsFromMetadata(request.metadata)
  if (!ids) {
    return 'This request does not list its cleanups. Withdraw it and submit a new one.'
  }
  const result = await claimImpactUses({
    source: hypercertSource(),
    submissionIds: ids,
    use: 'hypercert',
    ref: request.id,
  })
  if (result.ok) return null
  const used = [...new Set(result.conflicts.map((row) => row.submission_id))]
  return `Already used in another Hypercert or sold: ${listIds(used)}. Refresh the page and submit a request without them.`
}
