/**
 * Void mark on an approved cleanup. The contract cannot reverse an approval, so this is a
 * record in the app: it changes the public impact API, not the chain and not any reward.
 *
 * GET   current void marks, for the verifier screen
 * POST  set one; signed by a wallet that is a verifier or admin on the Submission contract
 */
import { NextRequest, NextResponse } from 'next/server'
import { type Hex, isAddress, verifyMessage } from 'viem'
import { z } from 'zod'
import { getSubmissionAddress } from '@/lib/blockchain/active-contracts'
import { REQUIRED_CHAIN_ID } from '@/lib/blockchain/chain-constants'
import { getCleanupDetailsFresh } from '@/lib/blockchain/contracts'
import {
  buildVoidCleanupMessage,
  type CleanupVoid,
  type CleanupVoidList,
  VOID_REASON_MAX,
  VOID_REASON_MIN,
} from '@/lib/impact/void-mark'
import { apiJsonError, logApiError } from '@/lib/server/api-error'
import { parseJsonBody } from '@/lib/server/api-request-guards'
import { enforceApiRateLimit } from '@/lib/server/rate-limit'
import {
  type CleanupVoidRow,
  insertCleanupVoid,
  listCleanupVoids,
} from '@/lib/supabase/cleanup-voids'
import { canReviewHypercertOnChain } from '@/lib/verifier/hypercert-review-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const MAX_SIGNATURE_AGE_MS = 15 * 60 * 1000

const address = z.string().refine((v) => isAddress(v, { strict: false }), 'Invalid address')
const bodySchema = z.strictObject({
  chainId: z.number().int(),
  contract: address,
  submissionId: z.string().regex(/^(0|[1-9]\d{0,77})$/),
  reason: z.string().trim().min(VOID_REASON_MIN).max(VOID_REASON_MAX),
  verifier: address,
  timestamp: z.number().int(),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
})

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

  const parsed = await parseJsonBody(request, bodySchema)
  if (!parsed.ok) return parsed.response
  const { chainId, contract, submissionId, reason, verifier, timestamp, signature } = parsed.data

  try {
    if (Math.abs(Date.now() - timestamp) > MAX_SIGNATURE_AGE_MS) {
      return NextResponse.json({ error: 'Signature expired. Sign again.' }, { status: 400 })
    }
    if (
      chainId !== REQUIRED_CHAIN_ID ||
      contract.toLowerCase() !== getSubmissionAddress()?.toLowerCase()
    ) {
      return NextResponse.json(
        { error: 'Cleanups on this network cannot be voided here.' },
        { status: 400 }
      )
    }

    const signed = await verifyMessage({
      address: verifier as Hex,
      message: buildVoidCleanupMessage({
        chainId,
        contract,
        submissionId,
        reason,
        verifier,
        timestamp,
      }),
      signature: signature as Hex,
    }).catch(() => false)
    if (!signed) {
      return NextResponse.json({ error: 'Signature verification failed' }, { status: 403 })
    }
    if (!(await canReviewHypercertOnChain(verifier))) {
      return NextResponse.json(
        { error: 'Only verifiers or admins of the Submission contract can void a cleanup' },
        { status: 403 }
      )
    }

    const details = await getCleanupDetailsFresh(BigInt(submissionId))
    if (!details.verified) {
      return NextResponse.json({ error: 'Only an approved cleanup can be voided' }, { status: 409 })
    }

    const row = await insertCleanupVoid({
      chainId,
      contract,
      submissionId,
      reason,
      voidedBy: verifier,
    })
    if (!row) {
      return NextResponse.json({ error: 'This cleanup is already void' }, { status: 409 })
    }
    return NextResponse.json({ ok: true, void: toVoid(row) })
  } catch (e) {
    logApiError('POST /api/verifier/void', e)
    return apiJsonError(500, e, 'Failed to void the cleanup')
  }
}
