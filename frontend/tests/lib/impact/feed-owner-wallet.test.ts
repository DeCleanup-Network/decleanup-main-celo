/**
 * @jest-environment ./tests/lib/node-window-environment.js
 */
import type { CleanupFeedRow } from '@/lib/supabase/cleanup-feed'

jest.mock('server-only', () => ({}), { virtual: true })

// Celo cleanup #10, as it is onchain.
const SAFE = '0xF6ea014f47cF04FF218139C316a40Fe2854b3690'
const OWNER = '0xb11ab239fFCe16716442aD2bB4AD24a76bC2a6BC'.toLowerCase()
const APPROVED_AT = 1783371463n
const TX = '0xef6686b1e6e099e74726a1fb8424c6bd59c57d614ddc23306778d51091b334d6'
const CONTRACT = '0x2f3654f0ad8117c41185c589dcd0ea22522fe5af'

const mockReadWallet = jest.fn()
jest.mock('@/lib/wallet/onchain-wallet', () => ({
  readOnchainWallet: (...a: unknown[]) => mockReadWallet(...a),
}))

const mockFindApproval = jest.fn()
jest.mock('@/lib/impact/approval-tx', () => ({
  findApprovalTxHash: (...a: unknown[]) => mockFindApproval(...a),
}))

jest.mock('@/lib/blockchain/active-contracts', () => ({
  getSubmissionAddress: () => CONTRACT,
}))
jest.mock('@/lib/blockchain/contracts', () => ({
  getCleanupDetailsFresh: jest.fn(async () => ({
    latitude: 0n,
    longitude: 0n,
    timestamp: 1783364030n,
    processedTimestamp: APPROVED_AT,
  })),
  getCleanupDetailsAt: jest.fn(),
}))
jest.mock('@/lib/impact/indexer', () => ({
  getImpactIndex: jest.fn(async () => [
    {
      submissionId: '10',
      submitter: SAFE,
      timestamp: 1783364030,
      locationType: '',
      areaSqm: 0,
      weightKg: 33.73,
      bags: 14,
      totalMinutes: 60,
      wasteTypes: ['Plastic'],
      contributors: [],
      ipfsHash: '',
    },
  ]),
  buildImpactIndexAt: jest.fn(),
  isLegacyFeedSubmissionId: () => false,
  legacyFeedOnChainSubmissionId: () => null,
  legacyFeedSubmissionId: (id: string) => `legacy-${id}`,
}))
// A database mapping exists for the Safe. It must not decide the new fields.
jest.mock('@/lib/wallet/resolve-identity', () => ({
  resolveWalletIdentity: jest.fn(async () => ({
    eoaAddress: OWNER,
    publicAddress: OWNER,
    smartAccountAddress: SAFE,
  })),
}))
jest.mock('@/lib/utils/ipfs-gateway-proxy', () => ({ fetchIpfsByCid: jest.fn() }))

const mockExisting = jest.fn()
const mockUpsert = jest.fn()
jest.mock('@/lib/supabase/cleanup-feed', () => ({
  getCleanupFeedRow: (...a: unknown[]) => mockExisting(...a),
  upsertCleanupFeedRows: (...a: unknown[]) => mockUpsert(...a),
  deleteCleanupFeedRows: jest.fn(),
}))

async function syncOne(): Promise<CleanupFeedRow> {
  const { syncCleanupFeedFromChain } = await import('@/lib/impact/cleanup-feed-sync')
  await syncCleanupFeedFromChain()
  return mockUpsert.mock.calls[0][0][0] as CleanupFeedRow
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  mockExisting.mockResolvedValue(null)
  mockUpsert.mockResolvedValue(1)
  mockFindApproval.mockResolvedValue(TX)
  mockReadWallet.mockImplementation(async (address: string) =>
    address.toLowerCase() === SAFE.toLowerCase()
      ? { kind: 'safe', owners: [OWNER] }
      : { kind: 'eoa' }
  )
})

describe('feed sync: owner wallet', () => {
  it('tells the Safe from the person behind it', async () => {
    const { rowToPublicFeedItem } = await import('@/lib/impact/cleanup-feed-format')
    const item = rowToPublicFeedItem(await syncOne())
    expect(item).toMatchObject({
      submissionId: '10',
      submitter: OWNER,
      onchainSubmitter: SAFE.toLowerCase(),
      submitterKind: 'safe',
      ownerWallet: OWNER,
      approvalTxHash: TX,
    })
    expect(mockFindApproval).toHaveBeenCalledWith({
      contract: CONTRACT,
      submissionId: 10n,
      processedTimestamp: APPROVED_AT,
    })
  })

  it('names the submitter itself when it is an ordinary wallet, whatever the database says', async () => {
    mockReadWallet.mockResolvedValue({ kind: 'eoa' })
    const row = await syncOne()
    expect(row.submitter_kind).toBe('eoa')
    expect(row.owner_wallet).toBe(SAFE.toLowerCase())
  })

  it.each([
    ['several owners', { kind: 'safe', owners: [OWNER, CONTRACT] }, 'safe'],
    ['an unknown contract', { kind: 'other' }, null],
  ])('does not guess an owner for %s', async (_label, wallet, kind) => {
    mockReadWallet.mockResolvedValue(wallet)
    const row = await syncOne()
    expect(row.submitter_kind).toBe(kind)
    expect(row.owner_wallet).toBeNull()
  })

  it('does not name a contract that owns the Safe', async () => {
    mockReadWallet.mockImplementation(async (address: string) =>
      address.toLowerCase() === SAFE.toLowerCase()
        ? { kind: 'safe', owners: [CONTRACT] }
        : { kind: 'other' }
    )
    expect((await syncOne()).owner_wallet).toBeNull()
  })

  it('leaves unknown values null when the chain cannot be read', async () => {
    mockReadWallet.mockRejectedValue(new Error('rpc down'))
    mockFindApproval.mockRejectedValue(new Error('rpc down'))
    const row = await syncOne()
    expect(row.submitter_kind).toBeNull()
    expect(row.owner_wallet).toBeNull()
    expect(row.approval_tx_hash).toBeNull()
  })

  it('keeps what an earlier sync proved when the chain cannot be read', async () => {
    mockExisting.mockResolvedValue({
      submitter: SAFE.toLowerCase(),
      submitter_kind: 'safe',
      owner_wallet: OWNER,
      approval_tx_hash: TX,
      verified_at: new Date(Number(APPROVED_AT) * 1000).toISOString(),
    })
    mockReadWallet.mockRejectedValue(new Error('rpc down'))
    const row = await syncOne()
    expect(row).toMatchObject({
      submitter_kind: 'safe',
      owner_wallet: OWNER,
      approval_tx_hash: TX,
    })
    expect(mockFindApproval).not.toHaveBeenCalled()
  })

  it('does not reuse values stored for another submission with the same id', async () => {
    mockExisting.mockResolvedValue({
      submitter: CONTRACT,
      submitter_kind: 'eoa',
      owner_wallet: CONTRACT,
      approval_tx_hash: `0x${'22'.repeat(32)}`,
      verified_at: new Date(Number(APPROVED_AT) * 1000).toISOString(),
    })
    mockReadWallet.mockRejectedValue(new Error('rpc down'))
    const row = await syncOne()
    expect(row.submitter_kind).toBeNull()
    expect(row.owner_wallet).toBeNull()
    expect(row.approval_tx_hash).toBe(TX)
  })
})

describe('public feed item', () => {
  it('keeps every earlier field with its meaning', async () => {
    const { rowToPublicFeedItem } = await import('@/lib/impact/cleanup-feed-format')
    const row = await syncOne()
    const item = rowToPublicFeedItem(row)
    expect(Object.keys(item)).toEqual(
      expect.arrayContaining([
        'submissionId',
        'chainId',
        'submitter',
        'submittedAt',
        'verifiedAt',
        'location',
        'impact',
        'recyclables',
        'media',
        'summary',
        'syncedAt',
      ])
    )
    expect(Object.keys(item.location)).toEqual([
      'label',
      'placeName',
      'coordinates',
      'latitude',
      'longitude',
    ])
    expect(Object.keys(item.impact)).toEqual([
      'weightKg',
      'areaSqm',
      'bags',
      'durationMinutes',
      'wasteTypes',
      'contributorsCount',
      'hasImpactReport',
      'co2eEstimateKg',
    ])
    expect(item.impact).toMatchObject({ weightKg: 33.73, bags: 14, durationMinutes: 60 })
    expect(rowToPublicFeedItem({ ...row, eoa_address: null }).submitter).toBe(SAFE.toLowerCase())
  })
})
