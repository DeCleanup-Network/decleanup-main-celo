import 'server-only'
import { isAddress, verifyMessage, type Hex } from 'viem'
import { resolveWalletIdentity } from '@/lib/wallet/resolve-identity'

export const OWNER_SIGNATURE_WINDOW_MS = 15 * 60 * 1000

export type OwnerAuthResult = { ok: true } | { ok: false; status: number; error: string }

const asSet = (...values: Array<string | null | undefined>) =>
  new Set(values.filter(Boolean).map((value) => String(value).toLowerCase()))

/**
 * Checks that `signature` over `message` was made by `address` within the time window,
 * and that `address` is the submission owner (EOA or smart account, either side).
 */
export async function verifyCleanupOwnerSignature(params: {
  address: string
  message: string
  signature: string
  timestamp: number
  ownerAddress: string
  ownerErrorMessage: string
}): Promise<OwnerAuthResult> {
  const { address, message, signature, timestamp, ownerAddress, ownerErrorMessage } = params

  if (!isAddress(address) || Math.abs(Date.now() - timestamp) > OWNER_SIGNATURE_WINDOW_MS) {
    return { ok: false, status: 400, error: 'Invalid or expired signature' }
  }

  let valid = false
  try {
    valid = await verifyMessage({ address, message, signature: signature as Hex })
  } catch {
    valid = false
  }
  if (!valid) return { ok: false, status: 403, error: 'Signature verification failed' }

  const signerIdentity = await resolveWalletIdentity(address)
  const ownerIdentity = await resolveWalletIdentity(ownerAddress)
  const signerSet = asSet(
    address,
    signerIdentity?.publicAddress,
    signerIdentity?.eoaAddress,
    signerIdentity?.smartAccountAddress
  )
  const ownerSet = asSet(
    ownerAddress,
    ownerIdentity?.publicAddress,
    ownerIdentity?.eoaAddress,
    ownerIdentity?.smartAccountAddress
  )
  if (![...signerSet].some((value) => ownerSet.has(value))) {
    return { ok: false, status: 403, error: ownerErrorMessage }
  }
  return { ok: true }
}
