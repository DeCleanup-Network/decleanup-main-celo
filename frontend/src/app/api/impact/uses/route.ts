/**
 * Register of used cleanups.
 *
 * GET  /api/impact/uses?chainId=&contract=&submissionId=1,2&use=&limit=&offset=   public
 * POST /api/impact/uses   Regen Bazaar only: records that cleanups are listed for sale.
 *   Each cleanup must be an approved, non-voided cleanup of the current Submission contract,
 *   belong to the lister, and be past its 7-day void window. Otherwise nothing is written.
 */
import { NextRequest, NextResponse } from 'next/server'
import { type Address, isAddress } from 'viem'
import { z } from 'zod'
import { REQUIRED_CHAIN_ID } from '@/lib/blockchain/chain-constants'
import { checkCleanups, currentCleanupSource } from '@/lib/blockchain/hypercerts/cleanup-claims'
import {
  isSubmissionId,
  MAX_CLEANUPS_PER_CLAIM,
  MAX_USES_PAGE,
  MAX_USES_QUERY_IDS,
} from '@/lib/impact/uses'
import { apiJsonError, logApiError } from '@/lib/server/api-error'
import { parseJsonBody } from '@/lib/server/api-request-guards'
import { enforceApiRateLimit } from '@/lib/server/rate-limit'
import { isRegenBazaarRequest } from '@/lib/server/regen-bazaar-auth'
import { claimImpactUses, listImpactUses, toPublicImpactUse } from '@/lib/supabase/impact-uses'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Read right before a listing is made, so it is never cached.
const READ_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
} as const

const chainIdSchema = z.number().int().positive().max(2_147_483_647)
const contractSchema = z.string().refine((v) => isAddress(v, { strict: false }), 'Invalid address')
const submissionIdSchema = z.string().refine(isSubmissionId, 'Invalid submission id')

const querySchema = z.object({
  chainId: z.coerce.number().pipe(chainIdSchema).optional(),
  contract: contractSchema.optional(),
  submissionId: z
    .string()
    .transform((v) => v.split(',').map((id) => id.trim()))
    .pipe(z.array(submissionIdSchema).min(1).max(MAX_USES_QUERY_IDS))
    .optional(),
  use: z.enum(['hypercert', 'marketplace']).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_USES_PAGE).default(100),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
})

const bodySchema = z.strictObject({
  chainId: chainIdSchema,
  contract: contractSchema,
  submissionIds: z.array(submissionIdSchema).min(1).max(MAX_CLEANUPS_PER_CLAIM),
  ref: z.string().regex(/^[\x21-\x7e]{1,200}$/, 'ref must be 1 to 200 visible ASCII characters'),
  /** Wallet that signed the listing on Regen Bazaar: the cleaner, or an owner of their Safe. */
  lister: contractSchema,
})

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: READ_HEADERS })
}

export async function GET(request: NextRequest) {
  const parsed = querySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid query', issues: parsed.error.issues.map((i) => i.message) },
      { status: 400, headers: READ_HEADERS }
    )
  }
  const { submissionId, ...filter } = parsed.data
  try {
    const { items, total } = await listImpactUses({ ...filter, submissionIds: submissionId })
    return NextResponse.json(
      { total, limit: filter.limit, offset: filter.offset, items },
      { headers: READ_HEADERS }
    )
  } catch (e) {
    logApiError('GET /api/impact/uses', e)
    return NextResponse.json(
      { error: 'Failed to read used cleanups' },
      { status: 500, headers: READ_HEADERS }
    )
  }
}

export async function POST(request: NextRequest) {
  const limited = await enforceApiRateLimit({
    request,
    scope: 'impact-uses-write',
    maxRequests: 60,
    windowMs: 60_000,
  })
  if (!limited.ok) return limited.response

  if (!isRegenBazaarRequest(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const parsed = await parseJsonBody(request, bodySchema)
  if (!parsed.ok) return parsed.response
  const { chainId, contract, submissionIds, ref, lister } = parsed.data

  try {
    const current = currentCleanupSource()
    if (chainId !== REQUIRED_CHAIN_ID || contract.toLowerCase() !== current.contract.toLowerCase()) {
      return NextResponse.json(
        { error: 'Only cleanups of the current DeCleanup Submission contract can be recorded here.' },
        { status: 400 }
      )
    }
    const ids = [...new Set(submissionIds)]
    const refused = await checkCleanups({ ids, owner: lister as Address, settled: true })
    if (refused.length > 0) {
      return NextResponse.json(
        {
          error:
            'Some cleanups cannot be listed: not approved, not the lister\'s, voided, or still ' +
            'inside the 7-day void window. Nothing was written.',
          refused,
        },
        { status: 409 }
      )
    }

    const result = await claimImpactUses({
      source: { chainId, contract },
      submissionIds,
      use: 'marketplace',
      ref,
    })
    if (!result.ok) {
      return NextResponse.json(
        {
          error: 'Some cleanups are already recorded under another reference. Nothing was written.',
          conflicts: result.conflicts.map((row) => ({
            submissionId: row.submission_id,
            ref: row.ref,
          })),
        },
        { status: 409 }
      )
    }
    return NextResponse.json({
      ok: true,
      created: result.created,
      items: result.rows.map((row) => toPublicImpactUse(row, null)),
    })
  } catch (e) {
    logApiError('POST /api/impact/uses', e)
    return apiJsonError(500, e, 'Failed to record used cleanups')
  }
}
