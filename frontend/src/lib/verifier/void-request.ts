import 'server-only'
import { NextResponse } from 'next/server'
import { type Hex, isAddress, verifyMessage } from 'viem'
import { z } from 'zod'
import { getSubmissionAddress } from '@/lib/blockchain/active-contracts'
import { REQUIRED_CHAIN_ID } from '@/lib/blockchain/chain-constants'
import { type CleanupDetails, getCleanupDetailsFresh } from '@/lib/blockchain/contracts'
import { VOID_REASON_MAX, VOID_REASON_MIN, VOID_WINDOW_DAYS, voidWindowEndsAt } from '@/lib/impact/void-mark'
import { canReviewHypercertOnChain } from '@/lib/verifier/hypercert-review-auth'

const MAX_SIGNATURE_AGE_MS = 15 * 60 * 1000

const address = z.string().refine((v) => isAddress(v, { strict: false }), 'Invalid address')

/** Body of a void or a reinstatement: the verifier signs every field but the signature. */
export const voidDecisionBodySchema = z.strictObject({
  chainId: z.number().int(),
  contract: address,
  submissionId: z.string().regex(/^(0|[1-9]\d{0,77})$/),
  reason: z.string().trim().min(VOID_REASON_MIN).max(VOID_REASON_MAX),
  verifier: address,
  timestamp: z.number().int(),
  signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
})

export type VoidDecisionBody = z.infer<typeof voidDecisionBodySchema>

type Checked = { ok: true; details: CleanupDetails } | { ok: false; response: NextResponse }

const refuse = (status: number, error: string): Checked => ({
  ok: false,
  response: NextResponse.json({ error }, { status }),
})

/**
 * Checks shared by void and reinstatement: a fresh signature of this exact decision, by a
 * verifier or admin of the Submission contract, on an approved cleanup of this contract,
 * inside the void window that follows the approval.
 */
export async function checkVoidDecision(
  body: VoidDecisionBody,
  buildMessage: (signed: Omit<VoidDecisionBody, 'signature'>) => string,
  action: 'voided' | 'reinstated'
): Promise<Checked> {
  const { signature, ...signed } = body
  if (Math.abs(Date.now() - signed.timestamp) > MAX_SIGNATURE_AGE_MS) {
    return refuse(400, 'Signature expired. Sign again.')
  }
  if (
    signed.chainId !== REQUIRED_CHAIN_ID ||
    signed.contract.toLowerCase() !== getSubmissionAddress()?.toLowerCase()
  ) {
    return refuse(400, `Cleanups on this network cannot be ${action} here.`)
  }

  const valid = await verifyMessage({
    address: signed.verifier as Hex,
    message: buildMessage(signed),
    signature: signature as Hex,
  }).catch(() => false)
  if (!valid) return refuse(403, 'Signature verification failed')
  if (!(await canReviewHypercertOnChain(signed.verifier))) {
    return refuse(403, 'Only verifiers or admins of the Submission contract can do this')
  }

  const details = await getCleanupDetailsFresh(BigInt(signed.submissionId))
  if (!details.verified || details.rejected) {
    return refuse(409, `Only an approved cleanup can be ${action}`)
  }
  const windowEnd = voidWindowEndsAt(details.processedTimestamp)
  if (windowEnd == null) {
    return refuse(409, 'The approval time of this cleanup is unknown, so it cannot be changed here.')
  }
  if (Date.now() > windowEnd) {
    return refuse(
      409,
      `A cleanup can only be ${action} within ${VOID_WINDOW_DAYS} days of its approval. ` +
        `That ended on ${new Date(windowEnd).toISOString().slice(0, 10)}.`
    )
  }
  return { ok: true, details }
}
