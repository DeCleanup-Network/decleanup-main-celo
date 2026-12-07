/** Register of used cleanups: shapes and rules shared by the server and the browser. */

export type ImpactUseKind = 'hypercert' | 'marketplace'

export type PublicImpactUse = {
  chainId: number
  contract: string
  submissionId: string
  use: ImpactUseKind
  /** at:// link of the Hypercert, or the marketplace's reference. Null while pending. */
  ref: string | null
  /** True for a Hypercert request that is not published yet. */
  pending: boolean
  createdAt: string
}

/** Most cleanups one claim may hold. Two uses each stay under PostgREST's 1000-row page. */
export const MAX_CLEANUPS_PER_CLAIM = 400
export const MAX_USES_QUERY_IDS = 100
export const MAX_USES_PAGE = 200

const SUBMISSION_ID = /^(0|[1-9]\d{0,77})$/

/** Canonical decimal id ("7", never "07"), so one cleanup has exactly one key. */
export function isSubmissionId(value: unknown): value is string {
  return typeof value === 'string' && SUBMISSION_ID.test(value)
}

/** Browser read of the register for one person's cleanups. */
export async function fetchImpactUses(params: {
  chainId: number
  contract: string
  submissionIds: string[]
}): Promise<PublicImpactUse[]> {
  const out: PublicImpactUse[] = []
  for (let i = 0; i < params.submissionIds.length; i += MAX_USES_QUERY_IDS) {
    const qs = new URLSearchParams({
      chainId: String(params.chainId),
      contract: params.contract,
      submissionId: params.submissionIds.slice(i, i + MAX_USES_QUERY_IDS).join(','),
      limit: String(MAX_USES_PAGE),
    })
    const res = await fetch(`/api/impact/uses?${qs.toString()}`, { cache: 'no-store' })
    if (!res.ok) throw new Error(`Failed to read used cleanups (${res.status})`)
    const data = (await res.json()) as { items?: PublicImpactUse[] }
    out.push(...(data.items ?? []))
  }
  return out
}
