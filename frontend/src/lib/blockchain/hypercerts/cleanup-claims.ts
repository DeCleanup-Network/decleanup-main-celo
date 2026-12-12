import 'server-only'
import type { Address } from 'viem'
import { getSubmissionAddress } from '@/lib/blockchain/active-contracts'
import { REQUIRED_CHAIN_ID } from '@/lib/blockchain/chain-constants'
import { getCleanupDetailsFresh } from '@/lib/blockchain/contracts'
import { voidWindowEndsAt } from '@/lib/impact/void-mark'
import { findVoidedSubmissionIds } from '@/lib/supabase/cleanup-voids'
import { claimImpactUses, type CleanupSource } from '@/lib/supabase/impact-uses'
import { readOnchainWallet } from '@/lib/wallet/onchain-wallet'
import { cleanupIdsFromMetadata } from './cleanup-selection'
import type { HypercertRequest } from './types'

const READ_BATCH = 10

export function currentCleanupSource(): CleanupSource {
  const contract = getSubmissionAddress()
  if (!contract) throw new Error('Submission contract address is not configured')
  return { chainId: REQUIRED_CHAIN_ID, contract }
}

function listIds(ids: string[]): string {
  const shown = ids.slice(0, 10).map((id) => `#${id}`).join(', ')
  return ids.length > 10 ? `${shown} and ${ids.length - 10} more` : shown
}

export type CleanupRefusalReason = 'not_approved' | 'not_owner' | 'voided' | 'void_window_open'

export type CleanupRefusal = {
  submissionId: string
  reason: CleanupRefusalReason
  /** For `void_window_open`: when the cleanup can be listed, if the approval time is known. */
  listableFrom?: string
}

/** True when `submitter` is `owner`, or a Safe that `owner` signs for. Cached per submitter. */
function ownerMatcher(owner: Address): (submitter: string) => Promise<boolean> {
  const me = owner.toLowerCase()
  const cache = new Map<string, Promise<boolean>>()
  return (submitter) => {
    const key = submitter.toLowerCase()
    if (key === me) return Promise.resolve(true)
    let owned = cache.get(key)
    if (!owned) {
      owned = readOnchainWallet(submitter as Address).then(
        (w) => w.kind === 'safe' && w.owners.some((o) => o.toLowerCase() === me)
      )
      cache.set(key, owned)
    }
    return owned
  }
}

/**
 * Cleanups of the current Submission contract that `owner` may not use, with the reason.
 * Read from the chain and the void register; throws when either cannot be read, so callers refuse.
 *
 * - `settled`: also refuse cleanups still inside the void window (approved less than 7 days ago,
 *   or approval time unknown). Used for sales, which may only happen once a void is no longer possible.
 */
export async function checkCleanups(params: {
  ids: string[]
  owner: Address
  settled?: boolean
  now?: number
}): Promise<CleanupRefusal[]> {
  const { ids, owner, settled = false, now = Date.now() } = params
  const owns = ownerMatcher(owner)
  const refusals = new Map<string, CleanupRefusal>()

  for (let i = 0; i < ids.length; i += READ_BATCH) {
    const batch = ids.slice(i, i + READ_BATCH)
    const results = await Promise.all(
      batch.map(async (id): Promise<CleanupRefusal | null> => {
        const details = await getCleanupDetailsFresh(BigInt(id))
        if (!details.verified || details.rejected) return { submissionId: id, reason: 'not_approved' }
        if (!(await owns(details.user))) return { submissionId: id, reason: 'not_owner' }
        if (settled) {
          const windowEnd = voidWindowEndsAt(details.processedTimestamp)
          if (windowEnd == null) return { submissionId: id, reason: 'void_window_open' }
          if (now <= windowEnd) {
            return {
              submissionId: id,
              reason: 'void_window_open',
              listableFrom: new Date(windowEnd).toISOString(),
            }
          }
        }
        return null
      })
    )
    for (const refusal of results) if (refusal) refusals.set(refusal.submissionId, refusal)
  }

  const source = currentCleanupSource()
  const voided = await findVoidedSubmissionIds({
    chainId: source.chainId,
    contract: source.contract,
    submissionIds: ids.filter((id) => !refusals.has(id)),
  })
  for (const id of voided) refusals.set(id, { submissionId: id, reason: 'voided' })

  return ids.filter((id) => refusals.has(id)).map((id) => refusals.get(id)!)
}

/**
 * Ids that are not approved, non-voided cleanups of this person. Read from the chain: a request
 * now holds its cleanups, so nobody may name someone else's. Throws when the chain cannot be read.
 */
export async function findForeignCleanups(requester: Address, ids: string[]): Promise<string[]> {
  return (await checkCleanups({ ids, owner: requester })).map((r) => r.submissionId)
}

export function foreignCleanupsMessage(ids: string[]): string {
  return `These cleanups are not your approved cleanups on this network, or were voided: ${listIds(ids)}.`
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
  const source = currentCleanupSource()
  // A cleanup voided after the request was made must not be published.
  const voided = await findVoidedSubmissionIds({ ...source, submissionIds: ids })
  if (voided.size > 0) {
    return `Voided by a verifier: ${listIds(ids.filter((id) => voided.has(id)))}. Withdraw this request and submit one without them.`
  }
  const result = await claimImpactUses({
    source,
    submissionIds: ids,
    use: 'hypercert',
    ref: request.id,
  })
  if (result.ok) return null
  const used = [...new Set(result.conflicts.map((row) => row.submission_id))]
  return `Already used in another Hypercert or sold: ${listIds(used)}. Refresh the page and submit a request without them.`
}
