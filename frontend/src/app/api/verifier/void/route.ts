/**
 * Void mark on an approved cleanup. The contract cannot reverse an approval, so this is a
 * record in the app: it changes the public impact API, not the chain and not any reward.
 *
 * GET   current void marks, for the verifier screen
 * POST  set one; signed by a wallet that is a verifier or admin on the Submission contract,
 *       within 7 days of the approval. A cleanup reinstated on appeal cannot be voided again.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getSubmissionAddress } from '@/lib/blockchain/active-contracts'
import { REQUIRED_CHAIN_ID } from '@/lib/blockchain/chain-constants'
import {
  buildVoidCleanupMessage,
  type CleanupVoid,
  type CleanupVoidList,
} from '@/lib/impact/void-mark'
import { apiJsonError, logApiError } from '@/lib/server/api-error'
import { parseJsonBody } from '@/lib/server/api-request-guards'
import { enforceApiRateLimit } from '@/lib/server/rate-limit'
import {
  type CleanupVoidRow,
  getCleanupVoids,
  insertCleanupVoid,
  listCleanupVoids,
} from '@/lib/supabase/cleanup-voids'
import { checkVoidDecision, voidDecisionBodySchema } from '@/lib/verifier/void-request'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function toVoid(row: CleanupVoidRow): CleanupVoid {
  return {
    submissionId: row.submission_id,
    voidedAt: row.voided_at,
    voidReason: row.void_reason,
  }
}

export async function GET() {
  try {
    const contract = getSubmissionAddress()?.toLowerCase()
    if (!contract) throw new Error('Submission contract address is not configured')
    const rows = await listCleanupVoids(REQUIRED_CHAIN_ID)
    const body: CleanupVoidList = {
      chainId: REQUIRED_CHAIN_ID,
      contract,
      items: rows.filter((row) => row.contract === contract).map(toVoid),
    }
    return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    logApiError('GET /api/verifier/void', e)
    return apiJsonError(500, e, 'Failed to load void marks')
  }
}

export async function POST(request: NextRequest) {
  const limited = await enforceApiRateLimit({
    request,
    scope: 'cleanup-void',
    maxRequests: 20,
    windowMs: 60_000,
  })
  if (!limited.ok) return limited.response

  const parsed = await parseJsonBody(request, voidDecisionBodySchema)
  if (!parsed.ok) return parsed.response
  const { chainId, contract, submissionId, reason, verifier } = parsed.data

  try {
    const checked = await checkVoidDecision(parsed.data, buildVoidCleanupMessage, 'voided')
    if (!checked.ok) return checked.response

    const row = await insertCleanupVoid({
      chainId,
      contract,
      submissionId,
      reason,
      voidedBy: verifier,
    })
    if (!row) {
      const [existing] = await getCleanupVoids({ chainId, contract, submissionIds: [submissionId] })
      const error = existing?.reinstated_at
        ? 'This cleanup was reinstated on appeal and cannot be voided again'
        : 'This cleanup is already void'
      return NextResponse.json({ error }, { status: 409 })
    }
    return NextResponse.json({ ok: true, void: toVoid(row) })
  } catch (e) {
    logApiError('POST /api/verifier/void', e)
    return apiJsonError(500, e, 'Failed to void the cleanup')
  }
}
