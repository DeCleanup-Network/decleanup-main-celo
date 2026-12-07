import 'server-only'
import { getSubmissionAddress } from '@/lib/blockchain/active-contracts'
import { isLegacyFeedSubmissionId, legacyFeedOnChainSubmissionId } from '@/lib/impact/indexer'
import { type CleanupVoidRow, listCleanupVoids } from '@/lib/supabase/cleanup-voids'

const keyOf = (contract: string, submissionId: string) =>
  `${contract.toLowerCase()}:${submissionId}`

/**
 * Void marks by feed id. The feed names cleanups of the previous contract `legacy-<id>`;
 * voids are stored under the contract itself, so the mark follows the cleanup.
 */
export async function loadFeedVoids(
  chainId: number
): Promise<(feedSubmissionId: string) => CleanupVoidRow | null> {
  const rows = await listCleanupVoids(chainId)
  const byKey = new Map(rows.map((row) => [keyOf(row.contract, row.submission_id), row]))

  return (feedSubmissionId) => {
    const legacy = isLegacyFeedSubmissionId(feedSubmissionId)
    const contract = legacy
      ? process.env.IMPACT_FEED_LEGACY_SUBMISSION_CONTRACT?.trim()
      : getSubmissionAddress()
    const id = legacy ? legacyFeedOnChainSubmissionId(feedSubmissionId)?.toString() : feedSubmissionId
    if (!contract || id == null) return null
    return byKey.get(keyOf(contract, id)) ?? null
  }
}
