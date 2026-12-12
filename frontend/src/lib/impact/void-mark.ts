/** Void mark: shapes and the signed message, shared by the server and the verifier screen. */

export const VOID_REASON_MIN = 5
export const VOID_REASON_MAX = 500

export type CleanupVoid = {
  submissionId: string
  voidedAt: string
  voidReason: string
}

export type CleanupVoidList = {
  chainId: number
  contract: string
  items: CleanupVoid[]
}

/** The verifier signs exactly what is recorded: which cleanup, on which contract, and why. */
export function buildVoidCleanupMessage(params: {
  chainId: number
  contract: string
  submissionId: string
  reason: string
  verifier: string
  timestamp: number
}): string {
  return [
    'DeCleanup Void Cleanup v1',
    `ChainId: ${params.chainId}`,
    `Contract: ${params.contract.toLowerCase()}`,
    `SubmissionId: ${params.submissionId}`,
    `Reason: ${JSON.stringify(params.reason)}`,
    `Verifier: ${params.verifier.toLowerCase()}`,
    `Timestamp: ${params.timestamp}`,
  ].join('\n')
}

/** A cleanup can be voided, or reinstated on appeal, only this long after its approval. */
export const VOID_WINDOW_DAYS = 7
export const VOID_WINDOW_MS = VOID_WINDOW_DAYS * 24 * 60 * 60 * 1000

/**
 * End of the void window in ms, or null when the approval time is unknown.
 * `processedTimestamp` is the approval time on the Submission contract, in seconds.
 */
export function voidWindowEndsAt(processedTimestamp: bigint | number | undefined | null): number | null {
  const seconds = Number(processedTimestamp ?? 0)
  if (!Number.isFinite(seconds) || seconds <= 0) return null
  return seconds * 1000 + VOID_WINDOW_MS
}

/** The verifier signs which voided cleanup is reinstated, on which contract, and why. */
export function buildReinstateCleanupMessage(params: {
  chainId: number
  contract: string
  submissionId: string
  reason: string
  verifier: string
  timestamp: number
}): string {
  return [
    'DeCleanup Reinstate Cleanup v1',
    `ChainId: ${params.chainId}`,
    `Contract: ${params.contract.toLowerCase()}`,
    `SubmissionId: ${params.submissionId}`,
    `Reason: ${JSON.stringify(params.reason)}`,
    `Verifier: ${params.verifier.toLowerCase()}`,
    `Timestamp: ${params.timestamp}`,
  ].join('\n')
}
