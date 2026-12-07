/**
 * GET /api/impact/cleanups/{id}
 *
 * One cleanup from the public feed, void ones included. Meant for a check right before someone
 * relies on the cleanup, so the cache is short: a void shows here within 3 minutes.
 */
import { NextRequest, NextResponse } from 'next/server'
import { REQUIRED_CHAIN_ID } from '@/lib/blockchain/chain-constants'
import { rowToPublicFeedItem } from '@/lib/impact/cleanup-feed-format'
import { ensureCleanupFeedSynced } from '@/lib/impact/cleanup-feed-sync'
import { loadFeedVoids } from '@/lib/impact/feed-voids'
import { logApiError } from '@/lib/server/api-error'
import { isExcludedSubmissionId } from '@/lib/submission/excluded-ids'
import { getCleanupFeedRow, isCleanupFeedConfigured } from '@/lib/supabase/cleanup-feed'

export const runtime = 'nodejs'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
} as const
const ERROR_HEADERS = { ...CORS_HEADERS, 'Cache-Control': 'no-store' } as const

const CACHE_HEADER = 'public, s-maxage=60, stale-while-revalidate=120'

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS })
}

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  if (!/^(legacy-)?(0|[1-9]\d{0,77})$/.test(id)) {
    return NextResponse.json({ error: 'Invalid cleanup id' }, { status: 400, headers: ERROR_HEADERS })
  }
  if (!isCleanupFeedConfigured()) {
    return NextResponse.json(
      { error: 'Cleanup feed not configured' },
      { status: 503, headers: ERROR_HEADERS }
    )
  }

  try {
    let row = isExcludedSubmissionId(id) ? null : await getCleanupFeedRow(REQUIRED_CHAIN_ID, id)
    // A known cleanup is answered at once; only an unknown id may be one the feed has yet to index.
    if (!row?.verified_at && !isExcludedSubmissionId(id)) {
      const { synced } = await ensureCleanupFeedSynced({ maxAgeMinutes: 60 })
      if (synced) row = await getCleanupFeedRow(REQUIRED_CHAIN_ID, id)
    }
    // The feed table also holds rows of submissions that were not approved; they have no verified_at.
    if (!row?.verified_at) {
      return NextResponse.json({ error: 'Cleanup not found' }, { status: 404, headers: ERROR_HEADERS })
    }
    const voidOf = await loadFeedVoids(REQUIRED_CHAIN_ID)
    return NextResponse.json(rowToPublicFeedItem(row, voidOf(row.submission_id)), {
      headers: { ...CORS_HEADERS, 'Cache-Control': CACHE_HEADER },
    })
  } catch (e) {
    logApiError('GET /api/impact/cleanups/[id]', e)
    return NextResponse.json(
      { error: 'Failed to load cleanup' },
      { status: 500, headers: ERROR_HEADERS }
    )
  }
}
