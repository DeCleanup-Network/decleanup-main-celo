/**
 * Reinstate a voided cleanup on appeal: the cleanup counts again in the public impact API.
 * Signed by a verifier or admin of the Submission contract, within 7 days of the approval.
 * The void record stays, with both reasons. Only one reinstatement per cleanup.
 */
import { NextRequest, NextResponse } from 'next/server'
import { buildReinstateCleanupMessage } from '@/lib/impact/void-mark'
import { apiJsonError, logApiError } from '@/lib/server/api-error'
import { parseJsonBody } from '@/lib/server/api-request-guards'
import { enforceApiRateLimit } from '@/lib/server/rate-limit'
import { reinstateCleanupVoid } from '@/lib/supabase/cleanup-voids'
import { checkVoidDecision, voidDecisionBodySchema } from '@/lib/verifier/void-request'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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
    const checked = await checkVoidDecision(parsed.data, buildReinstateCleanupMessage, 'reinstated')
    if (!checked.ok) return checked.response

    const row = await reinstateCleanupVoid({
      chainId,
      contract,
      submissionId,
      reason,
      reinstatedBy: verifier,
    })
    if (!row) {
      return NextResponse.json({ error: 'This cleanup is not void' }, { status: 409 })
    }
    return NextResponse.json({
      ok: true,
      submissionId,
      reinstatedAt: row.reinstated_at,
      reinstateReason: row.reinstate_reason,
    })
  } catch (e) {
    logApiError('POST /api/verifier/void/reinstate', e)
    return apiJsonError(500, e, 'Failed to reinstate the cleanup')
  }
}
