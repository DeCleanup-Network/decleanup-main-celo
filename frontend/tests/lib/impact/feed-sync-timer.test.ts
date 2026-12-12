/**
 * @jest-environment ./tests/lib/node-window-environment.js
 */
// Owner metadata saves must not count as a chain sync of the cleanup feed.

jest.mock('server-only', () => ({}), { virtual: true })

type Row = Record<string, unknown>
const mockTable: Row[] = []
const mockDb = {
  from() {
    const filters: Array<(r: Row) => boolean> = []
    let op: 'select' | 'upsert' | 'update' = 'select'
    let payload: Row[] = []
    let sort: { col: string; asc: boolean } | null = null
    let limit = Infinity
    let maybe = false
    const run = async () => {
      if (op === 'upsert') {
        for (const row of payload) {
          const hit = mockTable.find(
            (r) => r.chain_id === row.chain_id && r.submission_id === row.submission_id
          )
          if (hit) Object.assign(hit, row)
          else mockTable.push({ created_at: '2026-12-01T00:00:00Z', ...row })
        }
        return { data: null, error: null }
      }
      let out = mockTable.filter((r) => filters.every((f) => f(r)))
      if (op === 'update') {
        out.forEach((r) => Object.assign(r, payload[0]))
        return { data: null, error: null }
      }
      if (sort) {
        const { col, asc } = sort
        out = [...out].sort((a, b) => {
          const x = String(a[col] ?? '')
          const y = String(b[col] ?? '')
          return asc ? x.localeCompare(y) : y.localeCompare(x)
        })
      }
      const count = out.length
      out = out.slice(0, limit).map((r) => ({ ...r }))
      return maybe ? { data: out[0] ?? null, error: null } : { data: out, error: null, count }
    }
    const q = {
      select: () => q,
      upsert: (rows: Row[]) => ((op = 'upsert'), (payload = rows), q),
      update: (patch: Row) => ((op = 'update'), (payload = [patch]), q),
      eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), q),
      neq: (c: string, v: unknown) => (filters.push((r) => r[c] !== v), q),
      not: (c: string, _o: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), q),
      order: (col: string, o?: { ascending?: boolean }) => (
        sort ??= { col, asc: o?.ascending !== false }, q
      ),
      limit: (n: number) => ((limit = n), q),
      range: (a: number, b: number) => ((limit = b - a + 1), q),
      maybeSingle: () => ((maybe = true), q),
      then: (res: (r: unknown) => unknown, rej?: (e: unknown) => unknown) => run().then(res, rej),
    }
    return q
  },
}
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb }))

const CHAIN_ID = 42220
jest.mock('@/lib/blockchain/chain-constants', () => ({ REQUIRED_CHAIN_ID: 42220 }))

const OWNER = `0x${'11'.repeat(20)}`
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
  user: OWNER,
  latitude: 0n,
  longitude: 0n,
  timestamp: BigInt(APPROVED_AT - 3600),
  processedTimestamp: BigInt(APPROVED_AT),
  hasRecyclables: true,
  hasImpactForm: false,
}
jest.mock('@/lib/blockchain/contracts', () => ({
  getCleanupDetailsFresh: async () => mockDetails,
  getCleanupDetailsAt: async () => mockDetails,
}))
jest.mock('@/lib/wallet/resolve-identity', () => ({ resolveWalletIdentity: async () => null }))
jest.mock('@/lib/utils/ipfs-gateway-proxy', () => ({ fetchIpfsByCid: jest.fn() }))
jest.mock('@/lib/impact/reverse-geocode', () => ({
  reverseGeocodePlaceName: async () => null,
  usesLatinScript: () => true,
}))
jest.mock('viem', () => ({ ...jest.requireActual('viem'), verifyMessage: async () => true }))

const HOUR = 60 * 60 * 1000
const isoAgo = (ms: number) => new Date(Date.now() - ms).toISOString()

function syncedRow(submission_id: string, synced_at: string) {
  return {
    submission_id,
    chain_id: CHAIN_ID,
    submitter: OWNER,
    submitted_at: '2026-07-01T00:00:00Z',
    verified_at: '2026-07-02T00:00:00Z',
    location_type: 'Beach',
    location_label: '',
    waste_types: ['Plastic'],
    has_recyclables: true,
    recyclables_amount_kg: null,
    recyclables_amount_display: null,
    optional_video_cid: '',
    synced_at,
  }
}

function indexEntry(submissionId: string) {
  return {
    submissionId,
    submitter: OWNER,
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

async function post(path: string, body: Record<string, unknown>) {
  const { NextRequest } = await import('next/server')
  const route = await import(`@/app/api/impact/${path}/route`)
  const response = await route.POST(
    new NextRequest(`http://localhost/api/impact/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  )
  expect(response.status).toBe(200)
}

const saveRecyclables = (submissionId: string) =>
  post('cleanup-meta', {
    submissionId,
    amount: 3,
    unit: 'kg',
    address: OWNER,
    timestamp: Date.now(),
    signature: '0x00',
  })

const saveVideo = (submissionId: string) =>
  post('cleanup-media', { submissionId, optionalVideoCid: 'ipfs://video-cid' })

async function ensureSynced() {
  const { ensureCleanupFeedSynced } = await import('@/lib/impact/cleanup-feed-sync')
  return ensureCleanupFeedSynced({ maxAgeMinutes: 60 })
}

const row = (id: string) => mockTable.find((r) => r.submission_id === id)

describe('cleanup feed sync timer counts chain syncs only', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://supabase.test'
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test'
    delete process.env.IMPACT_EXCLUDED_SUBMISSION_IDS
    delete process.env.IMPACT_FEED_LEGACY_SUBMISSION_CONTRACT
    mockTable.length = 0
    mockGetImpactIndex.mockReset().mockResolvedValue([indexEntry('13')])
  })

  it('a recyclables save on an existing row keeps its synced_at, and the due sync runs', async () => {
    const lastSync = isoAgo(2 * HOUR)
    mockTable.push(syncedRow('13', lastSync))

    await saveRecyclables('13')

    expect(row('13')).toMatchObject({ synced_at: lastSync, recyclables_amount_display: '3 kg' })
    expect(await ensureSynced()).toMatchObject({ synced: true })
    expect(mockGetImpactIndex).toHaveBeenCalledTimes(1)
  })

  it('a video save on an existing row keeps its synced_at, and the due sync runs', async () => {
    const lastSync = isoAgo(2 * HOUR)
    mockTable.push(syncedRow('13', lastSync))

    await saveVideo('13')

    expect(row('13')).toMatchObject({ synced_at: lastSync, optional_video_cid: 'video-cid' })
    expect(await ensureSynced()).toMatchObject({ synced: true })
  })

  it('a save that creates a new row does not postpone the due sync', async () => {
    mockTable.push(syncedRow('13', isoAgo(2 * HOUR)))

    await saveRecyclables('20')
    await saveVideo('21')

    const { NEVER_CHAIN_SYNCED_AT, getLatestFeedSyncAt } = await import(
      '@/lib/supabase/cleanup-feed'
    )
    expect(row('20')).toMatchObject({ verified_at: null, synced_at: NEVER_CHAIN_SYNCED_AT })
    expect(row('21')).toMatchObject({ verified_at: null, synced_at: NEVER_CHAIN_SYNCED_AT })
    expect(await getLatestFeedSyncAt(CHAIN_ID)).toBe(row('13')?.synced_at)
    expect(await ensureSynced()).toMatchObject({ synced: true })
  })

  it('a feed holding only metadata rows is synced', async () => {
    await saveRecyclables('20')

    expect(await ensureSynced()).toMatchObject({ synced: true })
  })

  it('updateRecyclablesMeta leaves synced_at alone', async () => {
    const lastSync = isoAgo(2 * HOUR)
    mockTable.push(syncedRow('13', lastSync))
    const { updateRecyclablesMeta } = await import('@/lib/supabase/cleanup-feed')

    await updateRecyclablesMeta({
      chainId: CHAIN_ID,
      submissionId: '13',
      amountKg: 1,
      amountDisplay: '1 kg',
    })

    expect(row('13')).toMatchObject({ synced_at: lastSync, recyclables_amount_kg: 1 })
  })

  it('a real chain sync resets the timer and keeps owner metadata', async () => {
    mockTable.push(syncedRow('13', isoAgo(2 * HOUR)))
    await saveRecyclables('13')
    const before = Date.now()

    expect(await ensureSynced()).toMatchObject({ synced: true })
    expect(new Date(String(row('13')?.synced_at)).getTime()).toBeGreaterThanOrEqual(before)
    expect(row('13')).toMatchObject({ recyclables_amount_display: '3 kg' })

    expect(await ensureSynced()).toMatchObject({ synced: false })
    expect(mockGetImpactIndex).toHaveBeenCalledTimes(1)
  })

  it('a fresh feed is not synced again', async () => {
    mockTable.push(syncedRow('13', isoAgo(10 * 60 * 1000)))

    expect(await ensureSynced()).toMatchObject({ synced: false })
    expect(mockGetImpactIndex).not.toHaveBeenCalled()
  })
})
