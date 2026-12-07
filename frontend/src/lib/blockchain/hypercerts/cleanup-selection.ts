import { isSubmissionId, MAX_CLEANUPS_PER_CLAIM, type PublicImpactUse } from '@/lib/impact/uses'
import { extractImpactSummaryFromMetadata } from './metadata'
import type { CleanupReference, HypercertMetadata, HypercertRequest } from './types'

/**
 * Cleanup ids a certificate covers, or null when the list is missing, malformed, repeated,
 * or does not match the number of cleanups the certificate states.
 */
export function cleanupIdsFromMetadata(metadata: HypercertMetadata): string[] | null {
  const cleanups: unknown = metadata.cleanups
  if (!Array.isArray(cleanups)) return null
  const ids = cleanups.map((c) => (c as { cleanupId?: unknown } | null)?.cleanupId)
  if (ids.length === 0 || ids.length > MAX_CLEANUPS_PER_CLAIM) return null
  if (!ids.every(isSubmissionId) || new Set(ids).size !== ids.length) return null
  const stated = Number(extractImpactSummaryFromMetadata(metadata).totalCleanups)
  return stated === ids.length ? ids : null
}

/** Cleanups already counted by the person's published certificates. */
export function countCleanupsInPublished(requests: HypercertRequest[]): number {
  return requests
    .filter((r) => r.atUri)
    .reduce(
      (sum, r) => sum + (Number(extractImpactSummaryFromMetadata(r.metadata).totalCleanups) || 0),
      0
    )
}

export type VerifiedCleanup = CleanupReference & { hasReport: boolean }

/**
 * Split a person's verified cleanups into those a new certificate may include and those
 * already used. A milestone counts both the new ones and the ones in earlier certificates;
 * a cleanup sold before it entered a certificate counts for neither. A pending request is
 * ignored: only the owner can hold a cleanup, and an open request already blocks a new one.
 */
export function selectCleanupsForHypercert(
  verified: VerifiedCleanup[],
  uses: Pick<PublicImpactUse, 'submissionId' | 'use' | 'pending'>[]
): { available: VerifiedCleanup[]; milestoneCount: number } {
  const inHypercert = new Set(
    uses.filter((u) => u.use === 'hypercert' && !u.pending).map((u) => u.submissionId)
  )
  const sold = new Set(uses.filter((u) => u.use === 'marketplace').map((u) => u.submissionId))
  const available = verified.filter((c) => !inHypercert.has(c.cleanupId) && !sold.has(c.cleanupId))
  const certified = verified.filter((c) => inHypercert.has(c.cleanupId))
  return { available, milestoneCount: available.length + certified.length }
}
