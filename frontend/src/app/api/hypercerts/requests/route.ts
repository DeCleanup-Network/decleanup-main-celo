import { NextRequest, NextResponse } from 'next/server'
import { isAddress, keccak256, stringToBytes, verifyMessage, type Address } from 'viem'
import type { HypercertMetadata } from '@/lib/blockchain/hypercerts/types'
import {
  assertFreshTimestamp,
  buildCreateRequestMessageCompact,
} from '@/lib/blockchain/hypercerts/request-signing'
import {
  deleteUnpublishedHypercertRequest,
  hasOpenHypercertWorkflowForUser,
  insertHypercertRequest,
  listHypercertRequests,
  listHypercertRequestsForPortfolio,
} from '@/lib/supabase/hypercert-requests-db'
import {
  claimCleanupsForRequest,
  findForeignCleanups,
  foreignCleanupsMessage,
} from '@/lib/blockchain/hypercerts/cleanup-claims'
import {
  cleanupIdsFromMetadata,
  countCleanupsInPublished,
} from '@/lib/blockchain/hypercerts/cleanup-selection'
import { checkHypercertEligibility } from '@/lib/blockchain/hypercerts/eligibility'
import { getBrandingLengthError } from '@/lib/blockchain/hypercerts/branding-readiness'
import { extractImpactSummaryFromMetadata } from '@/lib/blockchain/hypercerts/metadata'
import { REQUIRED_CHAIN_ID } from '@/lib/blockchain/chain-constants'
import { enforceApiRateLimit } from '@/lib/server/rate-limit'
import { apiErrorMessage, isProduction, logApiError } from '@/lib/server/api-error'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function isMissingTableError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.includes("Could not find the table") && msg.includes('hypercert_requests')
}

function isRlsError(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)
  return msg.toLowerCase().includes('row-level security')
}

function isMissingSupabaseServerCreds(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)
  return (
    msg.includes('Missing Supabase server credentials') ||
    msg.includes('SUPABASE_SERVICE_ROLE_KEY')
  )
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const requester = searchParams.get('requester')?.trim()
    const legacyRequester = searchParams.get('legacyRequester')?.trim()
    const status = searchParams.get('status')?.trim() as
      | 'PENDING'
      | 'APPROVED'
      | 'REJECTED'
      | 'MINTED'
      | undefined

    if (requester && !isAddress(requester)) {
      return NextResponse.json({ error: 'Invalid requester address' }, { status: 400 })
    }
    if (legacyRequester && !isAddress(legacyRequester)) {
      return NextResponse.json({ error: 'Invalid legacy requester address' }, { status: 400 })
    }

    const requests =
      requester && legacyRequester
        ? await listHypercertRequestsForPortfolio(requester, legacyRequester, {
            status: status || undefined,
          })
        : await listHypercertRequests({
            requester: requester || undefined,
            status: status || undefined,
          })

    return NextResponse.json({ success: true, requests })
  } catch (e) {
    if (isMissingTableError(e)) {
      return NextResponse.json({
        success: true,
        requests: [],
        ...(isProduction()
          ? {}
          : { warning: 'hypercert_requests table not migrated yet' }),
      })
    }
    if (isRlsError(e) || isMissingSupabaseServerCreds(e)) {
      return NextResponse.json({
        success: true,
        requests: [],
        ...(isProduction()
          ? {}
          : {
              warning:
                'Hypercert requests DB unavailable (missing server credentials or RLS).',
            }),
      })
    }
    logApiError('hypercerts/requests GET', e)
    return NextResponse.json(
      { error: apiErrorMessage(e, 'Failed to list requests') },
      { status: 500 }
    )
  }
}

type CreateBody = {
  metadataRaw: string
  metadataCommitment: `0x${string}`
  requester: string
  timestamp: number
  signature: `0x${string}`
  chainId?: number
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as CreateBody
    const requester = body.requester?.trim()

    const limited = await enforceApiRateLimit({
      request,
      scope: 'hypercert-create',
      maxRequests: 20,
      windowMs: 60_000,
      walletAddress: requester,
    })
    if (!limited.ok) return limited.response

    if (!requester || !isAddress(requester)) {
      return NextResponse.json({ error: 'Invalid requester' }, { status: 400 })
    }
    if (!body.metadataRaw || !body.metadataCommitment || !body.signature) {
      return NextResponse.json({ error: 'Missing metadata or signature' }, { status: 400 })
    }
    if (!body.timestamp) {
      return NextResponse.json({ error: 'Missing timestamp' }, { status: 400 })
    }

    assertFreshTimestamp(body.timestamp)

    const digest = keccak256(stringToBytes(body.metadataRaw))
    if (digest.toLowerCase() !== body.metadataCommitment.toLowerCase()) {
      return NextResponse.json({ error: 'Metadata commitment mismatch' }, { status: 400 })
    }

    let metadata: HypercertMetadata
    try {
      metadata = JSON.parse(body.metadataRaw) as HypercertMetadata
    } catch {
      return NextResponse.json({ error: 'Invalid metadata JSON' }, { status: 400 })
    }
    if (!metadata?.name || !metadata?.hypercert) {
      return NextResponse.json({ error: 'Invalid hypercert metadata shape' }, { status: 400 })
    }

    const brandingLengthError = getBrandingLengthError({
      title: metadata.branding?.title ?? metadata.name,
      description: metadata.branding?.description ?? metadata.description ?? '',
    })
    if (brandingLengthError) {
      return NextResponse.json({ error: brandingLengthError }, { status: 400 })
    }

    const message = buildCreateRequestMessageCompact({
      requester: requester as Address,
      metadataCommitment: body.metadataCommitment,
      timestamp: body.timestamp,
    })

    const valid = await verifyMessage({
      address: requester as Address,
      message,
      signature: body.signature,
    })
    if (!valid) {
      return NextResponse.json({ error: 'Signature verification failed' }, { status: 403 })
    }

    if (await hasOpenHypercertWorkflowForUser(requester)) {
      return NextResponse.json(
        {
          error:
            'You already have an open Hypercert (pending verifier review or publishing). Withdraw it first or wait until it is live on Hyperscan.',
        },
        { status: 409 }
      )
    }

    // Cleanups are keyed by chain and contract; this server issues certificates for one chain.
    if (body.chainId != null && Number(body.chainId) !== REQUIRED_CHAIN_ID) {
      return NextResponse.json(
        { error: 'Hypercerts are not available for cleanups on this network.' },
        { status: 400 }
      )
    }
    const cleanupIds = cleanupIdsFromMetadata(metadata)
    if (!cleanupIds) {
      return NextResponse.json(
        { error: 'The request must list each cleanup it covers once.' },
        { status: 400 }
      )
    }

    const published = (await listHypercertRequests({ requester })).filter((r) => r.atUri)
    const summary = extractImpactSummaryFromMetadata(metadata)
    const eligibility = checkHypercertEligibility({
      cleanupsCount: cleanupIds.length + countCleanupsInPublished(published),
      reportsCount: Number(summary.totalReports) || 0,
      publishedCount: published.length,
      chainId: REQUIRED_CHAIN_ID,
    })
    if (!eligibility.eligible) {
      return NextResponse.json(
        { error: eligibility.reason ?? 'Not eligible for another Hypercert yet.' },
        { status: 409 }
      )
    }

    const foreign = await findForeignCleanups(requester as Address, cleanupIds)
    if (foreign.length > 0) {
      return NextResponse.json({ error: foreignCleanupsMessage(foreign) }, { status: 403 })
    }

    const id = crypto.randomUUID()
    const submittedAt = Date.now()

    const created = await insertHypercertRequest({
      id,
      requester,
      metadata,
      submittedAt,
    })

    // The request exists before it holds cleanups, so a hold without a request is always stale.
    let refusal: string | null
    try {
      refusal = await claimCleanupsForRequest(created)
    } catch (e) {
      await deleteUnpublishedHypercertRequest({ id, requester })
      throw e
    }
    if (refusal) {
      await deleteUnpublishedHypercertRequest({ id, requester })
      return NextResponse.json({ error: refusal }, { status: 409 })
    }

    return NextResponse.json({ success: true, request: created })
  } catch (e) {
    if (isMissingTableError(e)) {
      return NextResponse.json(
        { error: 'Database not ready: run hypercert_requests migration in Supabase.' },
        { status: 503 }
      )
    }
    if (isRlsError(e)) {
      return NextResponse.json(
        { error: 'Hypercert requests service is temporarily unavailable' },
        { status: 503 }
      )
    }
    logApiError('hypercerts/requests POST', e)
    return NextResponse.json(
      { error: apiErrorMessage(e, 'Failed to create request') },
      { status: 500 }
    )
  }
}
