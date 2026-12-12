/**
 * @jest-environment ./tests/lib/node-window-environment.js
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { createFakeSupabase } from '../helpers/fake-supabase'
import { buildReinstateCleanupMessage, buildVoidCleanupMessage } from '@/lib/impact/void-mark'

jest.mock('server-only', () => ({}), { virtual: true })

const mockDb = createFakeSupabase({
  cleanup_feed: ['chain_id', 'submission_id'],
  cleanup_voids: ['chain_id', 'contract', 'submission_id'],
})
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb }))

const CHAIN_ID = 42220
const CONTRACT = '0x2f3654f0ad8117c41185c589dcd0ea22522fe5af'
const LEGACY_CONTRACT = `0x${'ab'.repeat(20)}`
jest.mock('@/lib/blockchain/chain-constants', () => ({
  ...jest.requireActual('@/lib/blockchain/chain-constants'),
  REQUIRED_CHAIN_ID: 42220,
}))
jest.mock('@/lib/blockchain/active-contracts', () => ({
  getSubmissionAddress: () => '0x2f3654f0ad8117c41185c589dcd0ea22522fe5af',
  getActiveAppChainId: () => 42220,
}))
// Approval times in seconds: 6 and 7 a day ago (inside the 7-day void window), 8 ten days ago.
const nowSeconds = () => BigInt(Math.floor(Date.now() / 1000))
const mockApprovedAt = (id: bigint) => nowSeconds() - (id === 8n ? 10n : 1n) * 86_400n
jest.mock('@/lib/blockchain/contracts', () => ({
  getCleanupCounter: async () => 8n,
  getCleanupDetails: async (id: bigint) => mockDetails(id),
  getCleanupDetailsFresh: async (id: bigint) => mockDetails(id),
}))
const SUBMITTER = `0x${'11'.repeat(20)}`
function mockDetails(id: bigint) {
  return {
    id,
    user: SUBMITTER,
    verified: id === 6n || id === 7n || id === 8n,
    rejected: false,
    latitude: 0n,
    longitude: 0n,
    timestamp: mockApprovedAt(id),
    processedTimestamp: mockApprovedAt(id),
  }
}
// The feed sync looks these up on the chain; this test is about voids, so it stays offline.
jest.mock('@/lib/impact/approval-tx', () => ({ findApprovalTxHash: async () => null }))
jest.mock('@/lib/impact/submitter-wallet', () => ({
  readSubmitterWallet: async () => ({ submitterKind: 'eoa', ownerWallet: null }),
}))
jest.mock('@/lib/wallet/resolve-identity', () => ({ resolveWalletIdentity: async () => null }))
jest.mock('@/lib/utils/ipfs-gateway-proxy', () => ({ fetchIpfsByCid: jest.fn() }))
jest.mock('@/lib/server/rate-limit', () => ({
  enforceApiRateLimit: async () => ({ ok: true }),
}))

const verifier = privateKeyToAccount(generatePrivateKey())
const stranger = privateKeyToAccount(generatePrivateKey())
jest.mock('@/lib/verifier/hypercert-review-auth', () => ({
  canReviewHypercertOnChain: async (address: string) => address === verifier.address,
}))

const REASON = 'Photos belong to cleanup #3: "same beach"'

async function voidCleanup(
  over: Record<string, unknown> = {},
  signer = verifier,
  signedOver: Record<string, unknown> = {}
) {
  const { POST } = await import('@/app/api/verifier/void/route')
  const body = {
    chainId: CHAIN_ID,
    contract: CONTRACT,
    submissionId: '7',
    reason: REASON,
    verifier: signer.address as string,
    timestamp: Date.now(),
    ...over,
  }
  const signature = await signer.signMessage({
    message: buildVoidCleanupMessage({ ...body, ...signedOver }),
  })
  return POST(
    new Request('http://localhost/api/verifier/void', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, signature }),
    }) as never
  )
}

async function reinstate(over: Record<string, unknown> = {}, signer = verifier) {
  const { POST } = await import('@/app/api/verifier/void/reinstate/route')
  const body = {
    chainId: CHAIN_ID,
    contract: CONTRACT,
    submissionId: '7',
    reason: 'Appeal: the photos are from this cleanup',
    verifier: signer.address as string,
    timestamp: Date.now(),
    ...over,
  }
  const signature = await signer.signMessage({ message: buildReinstateCleanupMessage(body) })
  return POST(
    new Request('http://localhost/api/verifier/void/reinstate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...body, signature }),
    }) as never
  )
}

async function getById(id: string) {
  const { GET } = await import('@/app/api/impact/cleanups/[id]/route')
  return GET(new Request('http://localhost') as never, { params: Promise.resolve({ id }) })
}
async function getGlobal() {
  const { GET } = await import('@/app/api/impact/global/route')
  return (await GET()).json()
}
async function getFeed() {
  const { GET } = await import('@/app/api/impact/cleanups/route')
  const { NextRequest } = await import('next/server')
  return (await GET(new NextRequest('http://localhost/api/impact/cleanups'))).json()
}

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
    area_sqm: 100,
    weight_kg: 10,
    bags: 2,
    duration_minutes: 60,
    waste_types: ['Plastic'],
    has_recyclables: true,
    recyclables_amount_kg: 3,
    synced_at: new Date().toISOString(),
    ...over,
  }
}

beforeEach(() => {
  mockDb.reset()
  jest.spyOn(console, 'log').mockImplementation(() => undefined)
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test'
  delete process.env.IMPACT_FEED_LEGACY_SUBMISSION_CONTRACT
  mockDb.rows('cleanup_feed').push(feedRow('6'), feedRow('7', { weight_kg: 200 }))
})

describe('POST /api/verifier/void', () => {
  it('records who voided which cleanup and why', async () => {
    const res = await voidCleanup()
    expect(res.status).toBe(200)
    expect(mockDb.rows('cleanup_voids')).toEqual([
      expect.objectContaining({
        chain_id: CHAIN_ID,
        contract: CONTRACT,
        submission_id: '7',
        void_reason: REASON,
        voided_by: verifier.address.toLowerCase(),
      }),
    ])
  })

  it('refuses a person who is not a verifier', async () => {
    expect((await voidCleanup({}, stranger)).status).toBe(403)
    // Claiming a verifier's address does not help without that verifier's signature.
    expect((await voidCleanup({ verifier: verifier.address }, stranger)).status).toBe(403)
    expect(mockDb.rows('cleanup_voids')).toHaveLength(0)
  })

  it('refuses a signature made for another cleanup or reason, or an old one', async () => {
    expect((await voidCleanup({}, verifier, { submissionId: '6' })).status).toBe(403)
    expect((await voidCleanup({}, verifier, { reason: 'Another reason' })).status).toBe(403)
    expect((await voidCleanup({ timestamp: Date.now() - 16 * 60_000 })).status).toBe(400)
    expect(mockDb.rows('cleanup_voids')).toHaveLength(0)
  })

  it('refuses another contract, an unapproved cleanup and an empty reason', async () => {
    expect((await voidCleanup({ contract: LEGACY_CONTRACT })).status).toBe(400)
    expect((await voidCleanup({ submissionId: '5' })).status).toBe(409)
    expect((await voidCleanup({ reason: '      ' })).status).toBe(400)
    expect(mockDb.rows('cleanup_voids')).toHaveLength(0)
  })

  it('keeps the first reason', async () => {
    await voidCleanup()
    expect((await voidCleanup({ reason: 'A later reason' })).status).toBe(409)
    expect(mockDb.rows('cleanup_voids')[0].void_reason).toBe(REASON)
  })
})

describe('void window', () => {
  it('refuses a void more than 7 days after approval, and says when it ended', async () => {
    const res = await voidCleanup({ submissionId: '8' })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/within 7 days of its approval/)
    expect(mockDb.rows('cleanup_voids')).toHaveLength(0)
  })

  it('refuses a reinstatement signature used to void', async () => {
    const { POST } = await import('@/app/api/verifier/void/route')
    const body = {
      chainId: CHAIN_ID,
      contract: CONTRACT,
      submissionId: '7',
      reason: REASON,
      verifier: verifier.address,
      timestamp: Date.now(),
    }
    const signature = await verifier.signMessage({ message: buildReinstateCleanupMessage(body) })
    const res = await POST(
      new Request('http://localhost/api/verifier/void', {
        method: 'POST',
        body: JSON.stringify({ ...body, signature }),
      }) as never
    )
    expect(res.status).toBe(403)
  })
})

describe('POST /api/verifier/void/reinstate', () => {
  it('lifts a void on appeal, keeps both reasons, and the cleanup counts again', async () => {
    await voidCleanup()
    expect((await getGlobal()).metrics.total_cleanups_verified).toBe(1)

    const res = await reinstate()
    expect(res.status).toBe(200)
    expect(mockDb.rows('cleanup_voids')).toEqual([
      expect.objectContaining({
        submission_id: '7',
        void_reason: REASON,
        reinstate_reason: 'Appeal: the photos are from this cleanup',
        reinstated_by: verifier.address.toLowerCase(),
        reinstated_at: expect.any(String),
      }),
    ])
    expect((await getGlobal()).metrics.total_cleanups_verified).toBe(2)
    expect((await (await getById('7')).json()).voidedAt).toBeNull()
  })

  it('happens once, and a reinstated cleanup cannot be voided again', async () => {
    await voidCleanup()
    expect((await reinstate()).status).toBe(200)
    expect((await reinstate()).status).toBe(409)
    const again = await voidCleanup({ reason: 'Another try' })
    expect(again.status).toBe(409)
    expect((await again.json()).error).toMatch(/reinstated on appeal/)
  })

  it('refuses a cleanup that is not void, a stranger, and a reinstatement after the window', async () => {
    expect((await reinstate()).status).toBe(409)
    await voidCleanup()
    expect((await reinstate({}, stranger)).status).toBe(403)
    mockDb.rows('cleanup_voids').push({
      chain_id: CHAIN_ID,
      contract: CONTRACT,
      submission_id: '8',
      voided_at: '2026-01-01T00:00:00Z',
      void_reason: REASON,
      voided_by: verifier.address.toLowerCase(),
      reinstated_at: null,
      reinstate_reason: null,
      reinstated_by: null,
    })
    expect((await reinstate({ submissionId: '8' })).status).toBe(409)
    expect(mockDb.rows('cleanup_voids').every((row) => row.reinstated_at == null)).toBe(true)
  })
})

describe('public impact API with a void cleanup', () => {
  it('keeps the totals as they were when nothing is void', async () => {
    expect((await getGlobal()).metrics).toEqual({
      total_cleanups_verified: 2,
      total_weight_kg: 210,
      total_area_sqm: 200,
      total_bags: 4,
      total_volunteer_time: '2 hours',
      total_duration_minutes: 120,
      cleanups_with_recyclables: 2,
      total_recyclables_kg: 6,
      waste_type_breakdown: [{ type: 'Plastic', count: 2, percentage: 100 }],
      top_locations: [{ location: 'Beach', cleanups: 2, percentage: 100 }],
    })
  })

  it('leaves the cleanup out of the totals and shows it by id with its reason', async () => {
    await voidCleanup()
    expect((await getGlobal()).metrics).toMatchObject({
      total_cleanups_verified: 1,
      total_weight_kg: 10,
      total_bags: 2,
      total_recyclables_kg: 3,
    })
    const res = await getById('7')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      submissionId: '7',
      voidedAt: expect.any(String),
      voidReason: REASON,
      impact: { weightKg: 200 },
    })
    const feed = await getFeed()
    expect(feed.total).toBe(2)
    expect(
      feed.items.map((i: { submissionId: string; voidReason: string | null }) => [
        i.submissionId,
        i.voidReason,
      ])
    ).toEqual([
      ['6', null],
      ['7', REASON],
    ])
  })

  it('may be cached by id for less than 5 minutes', async () => {
    const header = (await getById('7')).headers.get('cache-control') ?? ''
    const seconds = [...header.matchAll(/=(\d+)/g)].reduce((sum, m) => sum + Number(m[1]), 0)
    expect(seconds).toBeGreaterThan(0)
    expect(seconds).toBeLessThan(300)
  })

  it('keeps the mark after a feed sync', async () => {
    await voidCleanup()
    const before = mockDb.rows('cleanup_voids').map((row) => ({ ...row }))
    const { syncCleanupFeedFromChain } = await import('@/lib/impact/cleanup-feed-sync')
    expect((await syncCleanupFeedFromChain()).synced).toBe(2)
    expect(mockDb.rows('cleanup_voids')).toEqual(before)
    expect((await (await getById('7')).json()).voidReason).toBe(REASON)
    expect((await getGlobal()).metrics.total_cleanups_verified).toBe(1)
  })

  it('tells the same id on two contracts apart', async () => {
    process.env.IMPACT_FEED_LEGACY_SUBMISSION_CONTRACT = LEGACY_CONTRACT
    mockDb.rows('cleanup_feed').push(feedRow('legacy-7'))
    await voidCleanup()
    expect((await (await getById('legacy-7')).json()).voidedAt).toBeNull()
    mockDb.rows('cleanup_voids')[0].contract = LEGACY_CONTRACT
    expect((await (await getById('legacy-7')).json()).voidReason).toBe(REASON)
    expect((await (await getById('7')).json()).voidedAt).toBeNull()
  })

  it('answers unknown, hidden and malformed ids, and never guesses on an error', async () => {
    mockDb.rows('cleanup_feed').push(feedRow('1'), feedRow('14', { verified_at: null }))
    expect((await getById('14')).status).toBe(404)
    expect((await getById('999')).status).toBe(404)
    expect((await getById('1')).status).toBe(404)
    expect((await getById('07')).status).toBe(400)
    mockDb.fail('cleanup_voids:select')
    const res = await getById('7')
    expect(res.status).toBe(500)
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
})
