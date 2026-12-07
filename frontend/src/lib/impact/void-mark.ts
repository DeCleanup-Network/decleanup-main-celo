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
