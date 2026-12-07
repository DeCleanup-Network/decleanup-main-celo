/**
 * @jest-environment ./tests/lib/node-window-environment.js
 */
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import { keccak256, stringToBytes, type Address } from 'viem'
import { createFakeSupabase } from '../helpers/fake-supabase'

jest.mock('server-only', () => ({}), { virtual: true })

const mockDb = createFakeSupabase({
  impact_uses: ['chain_id', 'contract', 'submission_id', 'use'],
  hypercert_requests: ['id'],
})
jest.mock('@supabase/supabase-js', () => ({ createClient: () => mockDb }))

const CHAIN_ID = 42220
const CONTRACT = '0x2f3654f0ad8117c41185c589dcd0ea22522fe5af'
jest.mock('@/lib/blockchain/chain-constants', () => ({
  ...jest.requireActual('@/lib/blockchain/chain-constants'),
  REQUIRED_CHAIN_ID: 42220,
}))
jest.mock('@/lib/blockchain/active-contracts', () => ({
  getSubmissionAddress: () => '0x2F3654f0ad8117c41185c589dcd0ea22522fe5af',
}))

// Chain: submission id -> submitter. Ids that are not here are not approved.
const mockSubmitters = new Map<string, string>()
jest.mock('@/lib/blockchain/contracts', () => ({
  getCleanupDetailsFresh: jest.fn(async (id: bigint) => ({
    user: mockSubmitters.get(id.toString()) ?? '0x0000000000000000000000000000000000000000',
    verified: mockSubmitters.has(id.toString()),
    rejected: false,
  })),
}))
const mockSafeOwners = new Map<string, string[]>()
jest.mock('@/lib/wallet/onchain-wallet', () => ({
  readOnchainWallet: jest.fn(async (address: string) =>
    mockSafeOwners.has(address)
      ? { kind: 'safe', owners: mockSafeOwners.get(address) }
      : { kind: 'eoa' }
  ),
}))

const mockPublishActivity = jest.fn()
jest.mock('@/lib/blockchain/hypercerts/atproto/client', () => ({
  publishActivity: (...a: unknown[]) => mockPublishActivity(...a),
  publishAttachment: jest.fn(),
  publishEvaluation: jest.fn(),
  publishMeasurement: jest.fn(),
  toStrongRef: jest.fn(),
}))
jest.mock('@/lib/blockchain/hypercerts/atproto/mapper', () => ({
  mapToAtProtoRecords: () => ({ activity: {}, attachments: [], measurements: [] }),
}))
jest.mock('@/lib/blockchain/hypercerts/config', () => ({
  ...jest.requireActual('@/lib/blockchain/hypercerts/config'),
  isAtProtoEnabled: () => true,
  getAtProtoConfigError: () => null,
  getAtProtoOrgDid: () => 'did:plc:test',
}))
jest.mock('@/lib/impact/queries', () => ({
  getImpactEntriesByRequestId: async () => [],
  getCleanupPhotosBySubmissionId: async () => [],
}))
const mockRateLimit = jest.fn()
jest.mock('@/lib/server/rate-limit', () => ({
  enforceApiRateLimit: (...a: unknown[]) => mockRateLimit(...a),
}))

const SECRET = 'test-only-'.repeat(5)
const alice = privateKeyToAccount(generatePrivateKey())
const aliceSafe = '0x00000000000000000000000000000000000a11ce'
const bob = privateKeyToAccount(generatePrivateKey())

const ids = (from: number, count = 10) => Array.from({ length: count }, (_, i) => String(from + i))
const uses = () => mockDb.rows('impact_uses')
const usesOf = (use: string) => uses().filter((r) => r.use === use)

function metadataFor(cleanupIds: string[], over: Record<string, unknown> = {}) {
  return {
    name: 'Beach season',
    description: 'A certificate for ten verified beach cleanups.',
    image: '',
    version: 'v1',
    generated_at: 0,
    properties: [
      { trait_type: 'Total Cleanups', value: cleanupIds.length },
      { trait_type: 'Impact Reports', value: 1 },
    ],
    hypercert: { work_timeframe: { value: [0, 1] } },
    cleanups: cleanupIds.map((cleanupId) => ({ cleanupId })),
    ...over,
  }
}

async function requestHypercert(
  account: typeof alice,
  metadata: unknown,
  chainId: number | undefined = CHAIN_ID
) {
  const { POST } = await import('@/app/api/hypercerts/requests/route')
  const { buildCreateRequestMessageCompact } = await import(
    '@/lib/blockchain/hypercerts/request-signing'
  )
  const metadataRaw = JSON.stringify(metadata)
  const metadataCommitment = keccak256(stringToBytes(metadataRaw))
  const timestamp = Date.now()
  const signature = await account.signMessage({
    message: buildCreateRequestMessageCompact({
      requester: account.address as Address,
      metadataCommitment,
      timestamp,
    }),
  })
  return POST(
    new Request('http://localhost/api/hypercerts/requests', {
      method: 'POST',
      body: JSON.stringify({
        requester: account.address,
        metadataRaw,
        metadataCommitment,
        timestamp,
        signature,
        chainId,
      }),
    }) as never
  )
}

async function postUses(body: unknown, authorization?: string) {
  const { POST } = await import('@/app/api/impact/uses/route')
  return POST(
    new Request('http://localhost/api/impact/uses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: JSON.stringify(body),
    }) as never
  )
}
const sale = (submissionIds: string[], ref: string) =>
  postUses({ chainId: CHAIN_ID, contract: CONTRACT, submissionIds, ref }, `Bearer ${SECRET}`)

async function getUses(query = '') {
  const { GET } = await import('@/app/api/impact/uses/route')
  return GET(new Request(`http://localhost/api/impact/uses${query}`) as never)
}

async function approveAndPublish(requestId: string) {
  mockDb.rows('hypercert_requests').find((r) => r.id === requestId)!.status = 'APPROVED'
  const { publishHypercertToAtProto } = await import(
    '@/lib/blockchain/hypercerts/atproto-publish'
  )
  return publishHypercertToAtProto(requestId)
}

beforeEach(() => {
  mockDb.reset()
  jest.spyOn(console, 'error').mockImplementation(() => undefined)
  mockRateLimit.mockResolvedValue({ ok: true })
  mockPublishActivity.mockReset().mockResolvedValue({ uri: 'at://did/activity/1', cid: 'cid' })
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test'
  process.env.REGEN_BAZAAR_USES_SECRET = SECRET
  mockSubmitters.clear()
  mockSafeOwners.clear()
  mockSafeOwners.set(aliceSafe, [alice.address])
  ids(0, 30).forEach((id) => mockSubmitters.set(id, aliceSafe))
  ids(100, 10).forEach((id) => mockSubmitters.set(id, bob.address))
})

describe('Hypercert request', () => {
  it('holds its cleanups and keeps the contract in the key', async () => {
    const res = await requestHypercert(alice, metadataFor(ids(0)))
    expect(res.status).toBe(200)
    const { request } = await res.json()
    expect(uses()).toHaveLength(10)
    expect(uses()[0]).toMatchObject({
      chain_id: CHAIN_ID,
      contract: CONTRACT,
      use: 'hypercert',
      ref: request.id,
    })
  })

  it('refuses a cleanup that was sold, and leaves nothing behind', async () => {
    expect((await sale(['3'], 'listing-1')).status).toBe(200)
    const res = await requestHypercert(alice, metadataFor(ids(0)))
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain('#3')
    expect(mockDb.rows('hypercert_requests')).toHaveLength(0)
    expect(usesOf('hypercert')).toHaveLength(0)
  })

  it('accepts only one of two requests for the same cleanup made at the same moment', async () => {
    // Both people own the Safe, so both may ask.
    mockSafeOwners.set(aliceSafe, [alice.address, bob.address])
    const [a, b] = await Promise.all([
      requestHypercert(alice, metadataFor(ids(0))),
      requestHypercert(bob, metadataFor(ids(5))),
    ])
    expect([a.status, b.status].sort()).toEqual([200, 409])
    expect(mockDb.rows('hypercert_requests')).toHaveLength(1)
    const winner = mockDb.rows('hypercert_requests')[0].id
    expect(uses()).toHaveLength(10)
    expect(uses().every((row) => row.ref === winner)).toBe(true)
  })

  it('does not let a second certificate count the cleanups of the first', async () => {
    const first = (await (await requestHypercert(alice, metadataFor(ids(0)))).json()).request
    expect((await approveAndPublish(first.id)).success).toBe(true)

    expect((await requestHypercert(alice, metadataFor(ids(0, 20)))).status).toBe(409)
    // The milestone still counts all 20 cleanups, the certificate only the new ones.
    expect((await requestHypercert(alice, metadataFor(ids(10, 9)))).status).toBe(409)
    expect((await requestHypercert(alice, metadataFor(ids(10)))).status).toBe(200)
  })

  it("refuses someone else's cleanups and unapproved ones", async () => {
    const foreign = await requestHypercert(bob, metadataFor([...ids(100, 9), '0']))
    expect(foreign.status).toBe(403)
    expect((await foreign.json()).error).toContain('#0')
    expect((await requestHypercert(bob, metadataFor([...ids(100, 9), '999']))).status).toBe(403)
    expect(uses()).toHaveLength(0)
  })

  it.each([
    ['no list', { cleanups: undefined }],
    ['a repeated id', { cleanups: Array(10).fill({ cleanupId: '1' }) }],
    ['a second spelling of an id', { cleanups: [...ids(0, 9), '07'].map((cleanupId) => ({ cleanupId })) }],
    ['fewer ids than stated', { cleanups: [{ cleanupId: '1' }] }],
  ])('refuses %s', async (_label, over) => {
    expect((await requestHypercert(alice, metadataFor(ids(0), over))).status).toBe(400)
    expect(uses()).toHaveLength(0)
  })

  it('refuses cleanups of another network', async () => {
    expect((await requestHypercert(alice, metadataFor(ids(0)), 46630)).status).toBe(400)
  })

  it('refuses when the register cannot be read', async () => {
    mockDb.fail('impact_uses:insert')
    expect((await requestHypercert(alice, metadataFor(ids(0)))).status).toBe(500)
    expect(mockDb.rows('hypercert_requests')).toHaveLength(0)
  })
})

describe('Hypercert withdrawal and rejection', () => {
  it('frees the cleanups of a withdrawn request, even when the release failed', async () => {
    const first = (await (await requestHypercert(alice, metadataFor(ids(0)))).json()).request
    const { POST } = await import('@/app/api/hypercerts/requests/cancel/route')
    const { buildCancelMessage } = await import('@/lib/blockchain/hypercerts/request-signing')
    const timestamp = Date.now()
    const signature = await alice.signMessage({
      message: buildCancelMessage({ requestId: first.id, requester: alice.address, timestamp }),
    })
    mockDb.fail('impact_uses:delete')
    const res = await POST(
      new Request('http://localhost', {
        method: 'POST',
        body: JSON.stringify({
          requestId: first.id,
          requester: alice.address,
          timestamp,
          signature,
        }),
      }) as never
    )
    expect(res.status).toBe(200)
    expect(uses()).toHaveLength(10)

    const left = uses().map((row) => ({ ...row }))
    mockDb.reset()
    mockDb.rows('impact_uses').push(...left)
    const second = await requestHypercert(alice, metadataFor(ids(0)))
    expect(second.status).toBe(200)
    const { request } = await second.json()
    expect(uses().every((row) => row.ref === request.id)).toBe(true)
  })

  it('does not withdraw a request that was published meanwhile', async () => {
    const first = (await (await requestHypercert(alice, metadataFor(ids(0)))).json()).request
    await approveAndPublish(first.id)
    const { deleteUnpublishedHypercertRequest } = await import(
      '@/lib/supabase/hypercert-requests-db'
    )
    await expect(
      deleteUnpublishedHypercertRequest({ id: first.id, requester: alice.address })
    ).rejects.toThrow('cannot be cancelled')
    expect(uses()).toHaveLength(10)
  })
})

describe('Hypercert publication', () => {
  it('checks again: a cleanup sold after the request is not published', async () => {
    const { request } = await (await requestHypercert(alice, metadataFor(ids(0)))).json()
    expect((await sale(['4'], 'listing-1')).status).toBe(200)
    const result = await approveAndPublish(request.id)
    expect(result).toMatchObject({ success: false, conflict: true })
    expect(result.error).toContain('#4')
    expect(mockPublishActivity).not.toHaveBeenCalled()
  })

  it('holds the cleanups of a request made before the register existed', async () => {
    const { request } = await (await requestHypercert(alice, metadataFor(ids(0)))).json()
    uses().splice(0)
    expect((await approveAndPublish(request.id)).success).toBe(true)
    expect(uses()).toHaveLength(10)
  })

  it('lets a published certificate be republished after a sale', async () => {
    const { request } = await (await requestHypercert(alice, metadataFor(ids(0)))).json()
    await approveAndPublish(request.id)
    expect((await sale(['4'], 'listing-1')).status).toBe(200)
    const { publishHypercertToAtProto } = await import(
      '@/lib/blockchain/hypercerts/atproto-publish'
    )
    expect((await publishHypercertToAtProto(request.id, undefined, { force: true })).success).toBe(true)
  })
})

describe('POST /api/impact/uses', () => {
  const body = { chainId: CHAIN_ID, contract: CONTRACT, submissionIds: ['1'], ref: 'listing-1' }

  it.each([
    ['no secret', undefined],
    ['a wrong secret', `Bearer ${'x'.repeat(SECRET.length)}`],
    ['a prefix of the secret', `Bearer ${SECRET.slice(0, -1)}`],
    ['another scheme', `Basic ${SECRET}`],
  ])('returns 401 and writes nothing with %s', async (_label, authorization) => {
    expect((await postUses(body, authorization)).status).toBe(401)
    expect(uses()).toHaveLength(0)
  })

  it.each([undefined, '', 'short'])('refuses every write when the secret is %p', async (secret) => {
    if (secret === undefined) delete process.env.REGEN_BAZAAR_USES_SECRET
    else process.env.REGEN_BAZAAR_USES_SECRET = secret
    expect((await postUses(body, `Bearer ${secret ?? 'undefined'}`)).status).toBe(401)
    expect((await postUses(body, 'Bearer ')).status).toBe(401)
    expect(uses()).toHaveLength(0)
  })

  it('is rate-limited before the secret is checked', async () => {
    mockRateLimit.mockResolvedValue({ ok: false, response: new Response(null, { status: 429 }) })
    expect((await postUses(body)).status).toBe(429)
  })

  it('can be repeated with the same ref, and refuses another ref', async () => {
    const first = await sale(['1', '2'], 'listing-1')
    expect(await first.json()).toMatchObject({ ok: true, created: 2 })
    const repeat = await sale(['1', '2'], 'listing-1')
    expect(repeat.status).toBe(200)
    expect(await repeat.json()).toMatchObject({ ok: true, created: 0 })

    const other = await sale(['2', '3'], 'listing-2')
    expect(other.status).toBe(409)
    expect((await other.json()).conflicts).toEqual([{ submissionId: '2', ref: 'listing-1' }])
    expect(uses().map((r) => r.submission_id).sort()).toEqual(['1', '2'])
  })

  it('records overlapping sales made at the same moment fully or not at all', async () => {
    const [a, b, retry] = await Promise.all([
      sale(['1', '3'], 'listing-1'),
      sale(['3', '4'], 'listing-2'),
      sale(['1', '3'], 'listing-1'),
    ])
    const winner = a.status === 200 ? 'listing-1' : 'listing-2'
    expect(retry.status).toBe(a.status)
    expect(b.status).toBe(winner === 'listing-1' ? 409 : 200)
    expect(uses()).toHaveLength(2)
    expect(uses().every((row) => row.ref === winner)).toBe(true)
  })

  it('treats the same id on another contract as another cleanup', async () => {
    await sale(['1'], 'listing-1')
    const res = await postUses(
      { ...body, contract: `0x${'AB'.repeat(20)}`, ref: 'listing-2' },
      `Bearer ${SECRET}`
    )
    expect(res.status).toBe(200)
    expect(uses()).toHaveLength(2)
  })

  it.each([
    { ...body, submissionIds: ['01'] },
    { ...body, submissionIds: [] },
    { ...body, contract: '0x1' },
    { ...body, ref: '' },
    { ...body, use: 'hypercert' },
  ])('refuses an invalid body %#', async (invalid) => {
    expect((await postUses(invalid, `Bearer ${SECRET}`)).status).toBe(400)
    expect(uses()).toHaveLength(0)
  })
})

describe('GET /api/impact/uses', () => {
  it('shows the at:// link once published, and never the internal request id', async () => {
    const { request } = await (await requestHypercert(alice, metadataFor(ids(0)))).json()
    const query = `?chainId=${CHAIN_ID}&contract=${CONTRACT}&submissionId=0`
    expect((await (await getUses(query)).json()).items).toEqual([
      expect.objectContaining({ submissionId: '0', use: 'hypercert', ref: null, pending: true }),
    ])
    await approveAndPublish(request.id)
    const res = await getUses(query)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect((await res.json()).items).toEqual([
      expect.objectContaining({ ref: 'at://did/activity/1', pending: false }),
    ])
  })

  it('refuses an invalid query', async () => {
    expect((await getUses('?submissionId=1,x')).status).toBe(400)
    expect((await getUses('?limit=9999')).status).toBe(400)
  })
})

describe('cleanups offered on the Hypercert page', () => {
  it('leaves out used ones and counts certified ones toward the milestone', async () => {
    const { selectCleanupsForHypercert } = await import(
      '@/lib/blockchain/hypercerts/cleanup-selection'
    )
    const verified = ids(0, 5).map((cleanupId) => ({ cleanupId, verifiedAt: 1, hasReport: false }))
    const { available, milestoneCount } = selectCleanupsForHypercert(verified, [
      { submissionId: '0', use: 'hypercert', pending: false },
      { submissionId: '0', use: 'marketplace', pending: false },
      { submissionId: '1', use: 'marketplace', pending: false },
      { submissionId: '2', use: 'hypercert', pending: true },
    ])
    expect(available.map((c) => c.cleanupId)).toEqual(['2', '3', '4'])
    expect(milestoneCount).toBe(4)
  })
})
