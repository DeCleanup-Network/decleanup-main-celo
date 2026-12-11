/**
 * @jest-environment ./tests/lib/node-window-environment.js
 */
import type { Address } from 'viem'

const CHAIN_ID = 42220
const CONTRACT = '0x2f3654f0ad8117c41185c589dcd0ea22522fe5af'
const OWNER = `0x${'11'.repeat(20)}` as Address

jest.mock('@/lib/blockchain/active-contracts', () => ({
  getActiveAppChainId: () => 42220,
  getSubmissionAddress: () => '0x2F3654f0ad8117c41185c589dcd0ea22522fe5af',
}))
jest.mock('@/lib/blockchain/contracts', () => ({
  getUserSubmissions: async () => [1n, 2n, 3n],
  getCleanupDetails: async (id: bigint) => ({
    id,
    user: `0x${'11'.repeat(20)}`,
    verified: true,
    rejected: false,
    timestamp: 1_780_000_000n + id,
    hasImpactForm: true,
    impactFormDataHash: `cid-${id}`,
  }),
  getUserLevel: async () => 0,
  getUserTokenId: async () => null,
  getUserRewardStats: async () => ({
    claimRewardsAmount: 0n,
    referralRewardsAmount: 0n,
    streakRewardsAmount: 0n,
    impactReportRewardsAmount: 0n,
    recyclablesRewardsAmount: 0n,
    totalEarned: 0n,
    currentBalance: 0n,
  }),
  getVerifierRewardsCount: async () => 0,
  getTokenURI: async () => '',
  getTokenURIForLevel: async () => '',
}))
jest.mock('@/lib/impact/contributor-stats', () => ({
  getContributorMentionStats: async () => ({ contributorCleanupCount: 0, impactReportsAttributed: 0 }),
}))
jest.mock('@/lib/utils/ipfs-gateway-proxy', () => ({
  fetchIpfsByCid: async () =>
    new Response(JSON.stringify({ weight: '10', area: '100', bags: '2' }), { status: 200 }),
  fetchViaIpfsGatewayProxy: async () => new Response('', { status: 404 }),
  proxyIpfsHttpUrl: (url: string) => url,
}))

const VOID = { submissionId: '2', voidedAt: '2026-12-08T10:00:00Z', voidReason: 'Photos of cleanup #1' }
let voidResponse: () => Response

beforeEach(() => {
  // The page runs this in the browser and calls its own origin.
  Object.defineProperty(window, 'location', { value: { origin: 'http://localhost' }, configurable: true })
  voidResponse = () =>
    new Response(JSON.stringify({ chainId: CHAIN_ID, contract: CONTRACT, items: [VOID] }))
  global.fetch = jest.fn(async (url: RequestInfo | URL) =>
    String(url).includes('/api/verifier/void') ? voidResponse() : new Response('[]')
  ) as typeof fetch
})

async function load() {
  const { fetchPublicPortfolioData } = await import('@/lib/impact/public-portfolio-data')
  return fetchPublicPortfolioData(OWNER)
}

describe('personal impact page with a voided cleanup', () => {
  it('keeps it listed with its reason and leaves it out of every total and the export', async () => {
    const data = await load()
    expect(data.enriched.map((e) => [e.submissionId, e.voided?.voidReason ?? null])).toEqual([
      ['1', null],
      ['2', VOID.voidReason],
      ['3', null],
    ])
    expect(data.verifiedCleanups).toBe(2)
    expect(data.verifiedWithReport).toBe(2)
    expect(data.cumulative.weightKg).toBe(20)

    const { buildPortfolioDisclosureExport } = await import('@/lib/impact/portfolio-export')
    const exported = buildPortfolioDisclosureExport({
      data,
      profile: null,
      ensName: null,
      portfolioUrl: 'https://example.test',
    })
    expect(exported.metrics.verifiedCleanups).toBe(2)
    expect(exported.metrics.events.map((e) => e.submissionId)).toEqual(['1', '3'])
  })

  it('ignores marks of another contract, and loads without marks when they cannot be read', async () => {
    voidResponse = () =>
      new Response(JSON.stringify({ chainId: CHAIN_ID, contract: `0x${'ab'.repeat(20)}`, items: [VOID] }))
    expect((await load()).verifiedCleanups).toBe(3)
    voidResponse = () => new Response('down', { status: 500 })
    expect((await load()).verifiedCleanups).toBe(3)
  })
})
