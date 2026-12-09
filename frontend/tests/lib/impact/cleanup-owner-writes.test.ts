/**
 * @jest-environment ./tests/lib/node-window-environment.js
 */
import { privateKeyToAccount } from 'viem/accounts'
import { createFakeSupabase } from '../../helpers/fake-supabase'
import { buildCleanupMediaSignMessage } from '@/lib/impact/cleanup-media-sign'
import { buildCleanupMetaSignMessage } from '@/lib/impact/cleanup-meta-sign'

jest.mock('server-only', () => ({}), { virtual: true })

const mockDb = createFakeSupabase({ cleanup_feed: ['chain_id', 'submission_id'] })
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb }))

jest.mock('@/lib/blockchain/chain-constants', () => ({
  ...jest.requireActual('@/lib/blockchain/chain-constants'),
  REQUIRED_CHAIN_ID: 42220,
}))

const owner = privateKeyToAccount(`0x${'01'.repeat(32)}`)
const other = privateKeyToAccount(`0x${'02'.repeat(32)}`)
const SAFE = `0x${'aa'.repeat(20)}`

// The submission's on-chain owner; tests switch it between the EOA and a smart account.
let mockOwner: string = owner.address
jest.mock('@/lib/blockchain/contracts', () => ({
  getCleanupDetailsFresh: async () => ({
    user: mockOwner,
    hasRecyclables: true,
    hasImpactForm: false,
  }),
}))

// owner EOA <-> SAFE are the same person; `other` is unknown.
jest.mock('@/lib/wallet/resolve-identity', () => ({
  resolveWalletIdentity: async (addr: string) => {
    const a = addr.toLowerCase()
    if (a === `0x${'aa'.repeat(20)}` || a === privateKeyToAccount(`0x${'01'.repeat(32)}`).address.toLowerCase()) {
      const eoa = privateKeyToAccount(`0x${'01'.repeat(32)}`).address
      return { eoaAddress: eoa, smartAccountAddress: `0x${'aa'.repeat(20)}`, publicAddress: eoa }
    }
    return null
  },
}))

const CHAIN_ID = 42220
const ID = '7'
const CID = 'bafyvideo'

function feedRow(over: Record<string, unknown> = {}) {
  return {
    submission_id: ID,
    chain_id: CHAIN_ID,
    submitter: owner.address.toLowerCase(),
    eoa_address: null,
    submitted_at: '2026-07-01T00:00:00Z',
    verified_at: '2026-07-02T00:00:00Z',
    latitude: null,
    longitude: null,
    location_type: 'Beach',
    location_place_name: null,
    location_label: 'Beach',
    area_sqm: 0,
    weight_kg: 5,
    bags: 0,
    duration_minutes: 0,
    waste_types: [],
    contributors_count: 0,
    has_impact_report: false,
    has_recyclables: true,
    recyclables_amount_kg: null,
    recyclables_amount_display: null,
    recyclables_photo_cid: '',
    recyclables_receipt_cid: '',
    before_photo_cid: '',
    after_photo_cid: '',
    impact_ipfs_cid: '',
    optional_video_cid: '',
    summary: 'old',
    synced_at: '2026-12-01T00:00:00Z',
    ...over,
  }
}

let ipCounter = 0
async function post(path: 'cleanup-media' | 'cleanup-meta', body: unknown) {
  const { NextRequest } = await import('next/server')
  const route = await import(`@/app/api/impact/${path}/route`)
  return route.POST(
    new NextRequest(`http://localhost/api/impact/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${++ipCounter}` },
      body: JSON.stringify(body),
    })
  )
}

async function mediaBody(signer = owner, over: { timestamp?: number; signedTimestamp?: number; cid?: string } = {}) {
  const timestamp = over.timestamp ?? Date.now()
  const signature = await signer.signMessage({
    message: buildCleanupMediaSignMessage({
      submissionId: ID,
      optionalVideoCid: CID,
      timestamp: over.signedTimestamp ?? timestamp,
    }),
  })
  return {
    submissionId: ID,
    optionalVideoCid: over.cid ?? CID,
    address: signer.address,
    timestamp,
    signature,
  }
}

async function metaBody(signer = owner, timestamp = Date.now()) {
  const signature = await signer.signMessage({
    message: buildCleanupMetaSignMessage({ submissionId: ID, amount: 2, unit: 'kg', timestamp }),
  })
  return { submissionId: ID, amount: 2, unit: 'kg', address: signer.address, timestamp, signature }
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'
  mockOwner = owner.address
  mockDb.reset()
  jest.restoreAllMocks()
})

describe('POST /api/impact/cleanup-media auth', () => {
  async function expectRejected(body: unknown, statuses: number[]) {
    mockDb.rows('cleanup_feed').push(feedRow())
    const before = JSON.stringify(mockDb.rows('cleanup_feed'))
    const res = await post('cleanup-media', body)
    expect(statuses).toContain(res.status)
    expect(JSON.stringify(mockDb.rows('cleanup_feed'))).toBe(before)
  }

  it('rejects an unsigned request and writes nothing', async () => {
    await expectRejected({ submissionId: ID, optionalVideoCid: CID }, [400])
  })

  it('rejects an expired signature', async () => {
    await expectRejected(await mediaBody(owner, { timestamp: Date.now() - 16 * 60 * 1000 }), [400])
  })

  it('rejects a signature made by someone else for the claimed address', async () => {
    const body = await mediaBody(other)
    await expectRejected({ ...body, address: owner.address }, [403])
  })

  it('rejects a signature over a different video CID', async () => {
    const body = await mediaBody(owner)
    await expectRejected({ ...body, optionalVideoCid: 'bafyother' }, [403])
  })

  it('rejects a validly signed request from a non-owner', async () => {
    await expectRejected(await mediaBody(other), [403])
  })

  it('does not create a row for a non-owner', async () => {
    const res = await post('cleanup-media', await mediaBody(other))
    expect(res.status).toBe(403)
    expect(mockDb.rows('cleanup_feed')).toHaveLength(0)
  })

  it('accepts the owner EOA', async () => {
    mockDb.rows('cleanup_feed').push(feedRow())
    const res = await post('cleanup-media', await mediaBody(owner))
    expect(res.status).toBe(200)
    expect(mockDb.rows('cleanup_feed')[0].optional_video_cid).toBe(CID)
  })

  it('accepts the EOA of a smart-account owner', async () => {
    mockOwner = SAFE
    mockDb.rows('cleanup_feed').push(feedRow({ submitter: SAFE }))
    const res = await post('cleanup-media', await mediaBody(owner))
    expect(res.status).toBe(200)
    expect(mockDb.rows('cleanup_feed')[0].optional_video_cid).toBe(CID)
  })

  it('creates a new row with verified_at null when none exists', async () => {
    const res = await post('cleanup-media', await mediaBody(owner))
    expect(res.status).toBe(200)
    const [row] = mockDb.rows('cleanup_feed')
    expect(row.optional_video_cid).toBe(CID)
    expect(row.verified_at).toBeNull()
  })
})

describe('POST /api/impact/cleanup-meta auth', () => {
  it('rejects unsigned, expired, wrong-signer and non-owner requests without writing', async () => {
    mockDb.rows('cleanup_feed').push(feedRow())
    const before = JSON.stringify(mockDb.rows('cleanup_feed'))
    const good = await metaBody(owner)
    const cases: Array<[unknown, number]> = [
      [{ submissionId: ID, amount: 2, unit: 'kg' }, 400],
      [await metaBody(owner, Date.now() - 16 * 60 * 1000), 400],
      [{ ...good, signature: (await metaBody(other)).signature }, 403],
      [await metaBody(other), 403],
    ]
    for (const [body, status] of cases) {
      expect((await post('cleanup-meta', body)).status).toBe(status)
    }
    expect(JSON.stringify(mockDb.rows('cleanup_feed'))).toBe(before)
  })

  it('accepts the owner EOA and a smart-account owner', async () => {
    mockDb.rows('cleanup_feed').push(feedRow())
    expect((await post('cleanup-meta', await metaBody(owner))).status).toBe(200)
    mockOwner = SAFE
    expect((await post('cleanup-meta', await metaBody(owner))).status).toBe(200)
    expect(mockDb.rows('cleanup_feed')[0].recyclables_amount_display).toBeTruthy()
  })
})

describe('lost updates', () => {
  const syncValues = { weight_kg: 99, summary: 'from sync', synced_at: '2026-12-09T10:00:00Z' }

  it('media: a chain sync between request start and write is not overwritten', async () => {
    mockDb.rows('cleanup_feed').push(feedRow())
    const body = await mediaBody(owner)
    const sync = (async () => {
      await mockDb
        .from('cleanup_feed')
        .update(syncValues)
        .eq('chain_id', CHAIN_ID)
        .eq('submission_id', ID)
    })()
    const [res] = await Promise.all([post('cleanup-media', body), sync])
    expect(res.status).toBe(200)
    const [row] = mockDb.rows('cleanup_feed')
    expect(row).toMatchObject({ ...syncValues, optional_video_cid: CID })
  })

  it('meta: a chain sync between request start and write is not overwritten', async () => {
    mockDb.rows('cleanup_feed').push(feedRow())
    const body = await metaBody(owner)
    const sync = (async () => {
      await mockDb
        .from('cleanup_feed')
        .update({ weight_kg: 99, synced_at: syncValues.synced_at })
        .eq('chain_id', CHAIN_ID)
        .eq('submission_id', ID)
    })()
    const [res] = await Promise.all([post('cleanup-meta', body), sync])
    expect(res.status).toBe(200)
    const [row] = mockDb.rows('cleanup_feed')
    expect(row.weight_kg).toBe(99)
    expect(row.synced_at).toBe(syncValues.synced_at)
    expect(row.recyclables_amount_kg).toBe(2)
  })

  it('media: a row created by a sync after the miss is not overwritten by the insert', async () => {
    const body = await mediaBody(owner)
    const realFrom = mockDb.from
    let calls = 0
    jest.spyOn(mockDb, 'from').mockImplementation((name: string) => {
      calls += 1
      // 1st statement = update (finds nothing); the sync lands before the 2nd (insert).
      if (calls === 2) mockDb.rows('cleanup_feed').push(feedRow(syncValues))
      return realFrom(name)
    })
    const res = await post('cleanup-media', body)
    expect(res.status).toBe(200)
    const rows = mockDb.rows('cleanup_feed')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ ...syncValues, optional_video_cid: CID })
    expect(rows[0].verified_at).toBe('2026-07-02T00:00:00Z')
  })
})
