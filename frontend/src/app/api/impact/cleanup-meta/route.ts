/**
 * POST /api/impact/cleanup-meta
 *
 * Store recyclables amount for a submission (not on-chain today). Server verifies
 * the submission has recyclables attached on chain before persisting.
 *
 * Body: { submissionId: string, amount: number, unit: "kg"|"g"|"lb"|"bag" }
 */
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getCleanupDetailsFresh } from '@/lib/blockchain/contracts'
import { REQUIRED_CHAIN_ID } from '@/lib/blockchain/chain-constants'
import {
  formatRecyclablesDisplay,
  recyclablesUnitToKg,
} from '@/lib/impact/location-label'
import { buildCleanupSummary } from '@/lib/impact/cleanup-feed-format'
import {
  getCleanupFeedRow,
  isCleanupFeedConfigured,
  NEVER_CHAIN_SYNCED_AT,
  patchCleanupFeedColumns,
  patchOrInsertCleanupFeedRow,
} from '@/lib/supabase/cleanup-feed'
import { parseJsonBody } from '@/lib/server/api-request-guards'
import { checkInMemoryRateLimit } from '@/lib/server/rate-limit'
import { buildCleanupMetaSignMessage } from '@/lib/impact/cleanup-meta-sign'
import { verifyCleanupOwnerSignature } from '@/lib/impact/cleanup-owner-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const BodySchema = z.object({
  submissionId: z.string().regex(/^\d+$/),
  amount: z.number().positive(),
  unit: z.enum(['kg', 'g', 'lb', 'bag']),
  address: z.string(),
  timestamp: z.number().int(),
  signature: z.string(),
})

export async function POST(request: NextRequest) {
  if (!isCleanupFeedConfigured()) {
    return NextResponse.json({ error: 'Cleanup feed not configured' }, { status: 503 })
  }

  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'

  const rateLimit = checkInMemoryRateLimit({
    key: `cleanup-meta:${ip}`,
    maxRequests: 30,
    windowMs: 60_000,
  })
  if (!rateLimit.ok) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 })
  }

  const parsed = await parseJsonBody(request, BodySchema)
  if (!parsed.ok) return parsed.response

  const { submissionId, amount, unit, address, timestamp, signature } = parsed.data

  try {
    const details = await getCleanupDetailsFresh(BigInt(submissionId))
    if (details.user === '0x0000000000000000000000000000000000000000') {
      return NextResponse.json({ error: 'Submission not found' }, { status: 404 })
    }
    if (!details.hasRecyclables) {
      return NextResponse.json(
        { error: 'Submission has no recyclables on chain' },
        { status: 400 }
      )
    }

    const auth = await verifyCleanupOwnerSignature({
      address,
      signature,
      timestamp,
      message: buildCleanupMetaSignMessage({ submissionId, amount, unit, timestamp }),
      ownerAddress: details.user,
      ownerErrorMessage: 'Only the submission owner can update cleanup meta',
    })
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status })

    const amountKg = recyclablesUnitToKg(amount, unit)
    const amountDisplay = formatRecyclablesDisplay(amount, unit)
    const fallback = {
      submission_id: submissionId,
      chain_id: REQUIRED_CHAIN_ID,
      submitter: details.user.toLowerCase(),
      eoa_address: null,
      submitter_kind: null,
      owner_wallet: null,
      approval_tx_hash: null,
      submitted_at: null,
      verified_at: null,
      latitude: null,
      longitude: null,
      location_type: '',
      location_place_name: null,
      location_label: '',
      area_sqm: 0,
      weight_kg: 0,
      bags: 0,
      duration_minutes: 0,
      waste_types: [],
      contributors_count: 0,
      has_impact_report: Boolean(details.hasImpactForm),
      has_recyclables: true,
      recyclables_amount_kg: amountKg,
      recyclables_amount_display: amountDisplay,
      recyclables_photo_cid: (details.recyclablesPhotoHash || '').replace(/^ipfs:\/\//, ''),
      recyclables_receipt_cid: (details.recyclablesReceiptHash || '').replace(/^ipfs:\/\//, ''),
      before_photo_cid: (details.beforePhotoHash || '').replace(/^ipfs:\/\//, ''),
      after_photo_cid: (details.afterPhotoHash || '').replace(/^ipfs:\/\//, ''),
      impact_ipfs_cid: (details.impactFormDataHash || '').replace(/^ipfs:\/\//, ''),
      optional_video_cid: '',
      summary: '',
      synced_at: NEVER_CHAIN_SYNCED_AT,
    }

    // Only the recyclables columns are written; a chain sync that landed meanwhile keeps its values.
    await patchOrInsertCleanupFeedRow(
      REQUIRED_CHAIN_ID,
      submissionId,
      {
        has_recyclables: true,
        recyclables_amount_kg: amountKg,
        recyclables_amount_display: amountDisplay,
      },
      { ...fallback, summary: buildCleanupSummary(fallback) }
    )

    // The summary mentions recyclables, so rebuild it from the row as it is now.
    const current = await getCleanupFeedRow(REQUIRED_CHAIN_ID, submissionId)
    if (current) {
      await patchCleanupFeedColumns(REQUIRED_CHAIN_ID, submissionId, {
        summary: buildCleanupSummary(current),
      })
    }

    return NextResponse.json({ ok: true, submissionId, amountKg, amountDisplay })
  } catch (e) {
    console.error('[POST /api/impact/cleanup-meta]', e)
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to save cleanup meta' },
      { status: 500 }
    )
  }
}
