/**
 * @jest-environment ./tests/lib/node-window-environment.js
 */
import { createFakeSupabase } from '../../helpers/fake-supabase'

jest.mock('server-only', () => ({}), { virtual: true })

const mockDb = createFakeSupabase({ cleanup_feed: ['chain_id', 'submission_id'] })
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb }))

const CHAIN_ID = 42220
jest.mock('@/lib/blockchain/chain-constants', () => ({
  ...jest.requireActual('@/lib/blockchain/chain-constants'),
  REQUIRED_CHAIN_ID: 42220,
}))

const SUBMITTER = `0x${'11'.repeat(20)}`
const APPROVED_AT = 1783371463
const mockGetImpactIndex = jest.fn()
jest.mock('@/lib/impact/indexer', () => ({
  getImpactIndex: () => mockGetImpactIndex(),
  buildImpactIndexAt: jest.fn(),
  isLegacyFeedSubmissionId: () => false,
  legacyFeedOnChainSubmissionId: () => null,
  legacyFeedSubmissionId: (id: string) => id,
}))
const mockDetails = {
  latitude: 0n,
  longitude: 0n,
  timestamp: BigInt(APPROVED_AT - 3600),
  processedTimestamp: BigInt(APPROVED_AT),
  hasRecyclables: true,
}
jest.mock('@/lib/blockchain/contracts', () => ({
  getCleanupDetailsFresh: async () => mockDetails,
  getCleanupDetailsAt: async () => mockDetails,
}))
jest.mock('@/lib/wallet/resolve-identity', () => ({ resolveWalletIdentity: async () => null }))
jest.mock('@/lib/utils/ipfs-gateway-proxy', () => ({ fetchIpfsByCid: jest.fn() }))

function feedRow(submission_id: string, over: Record<string, unknown> = {}) {
  return {
    submission_id,
    chain_id: CHAIN_ID,
    submitter: SUBMITTER,
    submitted_at: '2026-07-01T00:00:00Z',
    verified_at: '2026-07-02T00:00:00Z',
    latitude: null,
    longitude: null,
    location_type: 'Beach',
    location_label: '',
    weight_kg: 10,
    waste_types: ['Plastic'],
    has_recyclables: true,
    recyclables_amount_kg: 3,
    recyclables_amount_display: '3 kg',
    optional_video_cid: 'video-cid',
    synced_at: new Date().toISOString(),
    ...over,
  }
}

/** What cleanup-meta and cleanup-media store for a submission that is not approved. */
const ownerRow = (id: string) => feedRow(id, { submitted_at: null, verified_at: null })

function indexEntry(submissionId: string) {
  return {
    submissionId,
    submitter: SUBMITTER,
    timestamp: APPROVED_AT,
    latitude: 0,
    longitude: 0,
    locationType: 'Beach',
    areaSqm: 100,
    weightKg: 10,
    bags: 2,
    totalMinutes: 60,
    wasteTypes: ['Plastic'],
    contributors: [],
    ipfsHash: '',
    resolvedAt: APPROVED_AT,
  }
}

async function getFeed(query = '') {
  const { GET } = await import('@/app/api/impact/cleanups/route')
  const { NextRequest } = await import('next/server')
  const response = await GET(new NextRequest(`http://localhost/api/impact/cleanups${query}`))
  expect(response.status).toBe(200)
  return response.json()
}

const ids = (feed: { items: Array<{ submissionId: string }> }) =>
  feed.items.map((item) => item.submissionId)

describe('public cleanup feed lists approved cleanups only', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test'
    delete process.env.IMPACT_EXCLUDED_SUBMISSION_IDS
    delete process.env.IMPACT_FEED_LEGACY_SUBMISSION_CONTRACT
    mockDb.reset()
    mockGetImpactIndex.mockReset().mockResolvedValue([])
  })

  it('leaves a row without verified_at out of items and total', async () => {
    mockDb.rows('cleanup_feed').push(ownerRow('14'), feedRow('13'), feedRow('15'))

    const feed = await getFeed()

    expect(ids(feed)).toEqual(['13', '15'])
    expect(feed.total).toBe(2)
    expect(feed.items[0]).toMatchObject({ verifiedAt: '2026-07-02T00:00:00Z' })
    expect(mockGetImpactIndex).not.toHaveBeenCalled()
  })

  it('does not let such a row take a place on a page', async () => {
    mockDb.rows('cleanup_feed').push(ownerRow('14'), feedRow('13'), feedRow('15'))

    expect(ids(await getFeed('?limit=1&offset=0'))).toEqual(['13'])
    expect(ids(await getFeed('?limit=1&offset=1'))).toEqual(['15'])
    expect(ids(await getFeed('?limit=1&offset=2'))).toEqual([])
  })

  it('syncs when only unapproved rows exist, and keeps them', async () => {
    mockDb.rows('cleanup_feed').push(ownerRow('14'))

    const feed = await getFeed()

    expect(mockGetImpactIndex).toHaveBeenCalledTimes(1)
    expect(feed).toMatchObject({ total: 0, items: [] })
    expect(mockDb.rows('cleanup_feed')).toEqual([
      expect.objectContaining({ submission_id: '14', recyclables_amount_kg: 3 }),
    ])
  })

  it('lists the cleanup with the owner metadata once it is approved', async () => {
    mockDb.rows('cleanup_feed').push(ownerRow('14'))
    mockGetImpactIndex.mockResolvedValue([indexEntry('14')])

    const feed = await getFeed()

    expect(feed.total).toBe(1)
    expect(ids(feed)).toEqual(['14'])
    expect(feed.items[0].verifiedAt).toBe(new Date(APPROVED_AT * 1000).toISOString())
    expect(mockDb.rows('cleanup_feed')[0]).toMatchObject({
      recyclables_amount_kg: 3,
      recyclables_amount_display: '3 kg',
      optional_video_cid: 'video-cid',
    })
  })
})
