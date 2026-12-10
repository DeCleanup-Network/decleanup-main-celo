/**
 * @jest-environment ./tests/lib/node-window-environment.js
 */
jest.mock('server-only', () => ({}), { virtual: true })

const getBlock = jest.fn()
const getLogs = jest.fn()
const getCode = jest.fn()
const readContract = jest.fn()
jest.mock('viem', () => ({
  ...jest.requireActual('viem'),
  createPublicClient: () => ({
    getBlock: (...a: unknown[]) => getBlock(...a),
    getLogs: (...a: unknown[]) => getLogs(...a),
    getCode: (...a: unknown[]) => getCode(...a),
    readContract: (...a: unknown[]) => readContract(...a),
  }),
}))

import { ContractFunctionZeroDataError } from 'viem'
import { findApprovalTxHash } from '@/lib/impact/approval-tx'
import { readOnchainWallet } from '@/lib/wallet/onchain-wallet'

const CONTRACT = '0x2f3654f0ad8117c41185c589dcd0ea22522fe5af'
const OWNER = '0xb11ab239ffce16716442ad2bb4ad24a76bc2a6bc'
const TX = `0x${'ab'.repeat(32)}`

beforeEach(() => jest.resetAllMocks())

describe('findApprovalTxHash', () => {
  const find = (processedTimestamp: bigint) =>
    findApprovalTxHash({ contract: CONTRACT, submissionId: 10n, processedTimestamp })

  it('reads only the logs of the approval block', async () => {
    // One block was skipped, so the first guess is one block off.
    getBlock.mockImplementation(async (p?: { blockNumber: bigint }) => {
      const number = p?.blockNumber ?? 1000n
      return { number, timestamp: number >= 600n ? number + 5001n : number + 5000n }
    })
    getLogs.mockResolvedValue([{ transactionHash: TX }])
    expect(await find(5500n)).toBe(TX)
    expect(getLogs.mock.calls[0][0]).toMatchObject({
      address: CONTRACT,
      args: { submissionId: 10n },
      fromBlock: 500n,
      toBlock: 500n,
    })
  })

  it('returns null when no block has that time, or no event is there', async () => {
    getBlock.mockResolvedValue({ number: 1000n, timestamp: 6000n })
    expect(await find(5500n)).toBeNull()
    expect(getLogs).not.toHaveBeenCalled()
    getLogs.mockResolvedValue([])
    expect(await find(6000n)).toBeNull()
    expect(await find(0n)).toBeNull()
  })
})

describe('readOnchainWallet', () => {
  it('treats no code and EIP-7702 delegation as an ordinary wallet', async () => {
    getCode.mockResolvedValueOnce(undefined)
    expect(await readOnchainWallet(OWNER)).toEqual({ kind: 'eoa' })
    getCode.mockResolvedValueOnce(`0xef0100${'11'.repeat(20)}`)
    expect(await readOnchainWallet(OWNER)).toEqual({ kind: 'eoa' })
  })

  it('tells a Safe from another contract, and an RPC failure from both', async () => {
    getCode.mockResolvedValue('0x6080')
    readContract.mockImplementation(async (p: { functionName: string }) =>
      p.functionName === 'getOwners' ? [OWNER] : 1n
    )
    const wallet = await readOnchainWallet(CONTRACT)
    expect(wallet.kind).toBe('safe')

    readContract.mockRejectedValue(new ContractFunctionZeroDataError({ functionName: 'getOwners' }))
    expect(await readOnchainWallet(CONTRACT)).toEqual({ kind: 'other' })

    readContract.mockRejectedValue(new Error('timeout'))
    await expect(readOnchainWallet(CONTRACT)).rejects.toThrow('timeout')
  })
})
