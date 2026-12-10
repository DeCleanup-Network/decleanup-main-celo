import 'server-only'
import type { Address } from 'viem'
import { readOnchainWallet } from '@/lib/wallet/onchain-wallet'

export type SubmitterKind = 'eoa' | 'safe'

export type SubmitterWallet = {
  submitterKind: SubmitterKind | null
  ownerWallet: string | null
}

/**
 * Owner behind the onchain submitter. A Safe with several owners, or one owned by another
 * contract, has no single person's wallet to name, so `ownerWallet` stays null.
 * Throws when the chain cannot be read.
 */
export async function readSubmitterWallet(submitter: Address): Promise<SubmitterWallet> {
  const wallet = await readOnchainWallet(submitter)
  if (wallet.kind === 'eoa') {
    return { submitterKind: 'eoa', ownerWallet: submitter.toLowerCase() }
  }
  if (wallet.kind === 'other') return { submitterKind: null, ownerWallet: null }

  if (wallet.owners.length !== 1) return { submitterKind: 'safe', ownerWallet: null }
  const owner = await readOnchainWallet(wallet.owners[0])
  return {
    submitterKind: 'safe',
    ownerWallet: owner.kind === 'eoa' ? wallet.owners[0].toLowerCase() : null,
  }
}
