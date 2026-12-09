export function buildCleanupMediaSignMessage(params: {
  submissionId: string
  optionalVideoCid: string
  timestamp: number
}): string {
  return [
    'DeCleanup cleanup-media',
    `submissionId:${params.submissionId}`,
    `optionalVideoCid:${params.optionalVideoCid}`,
    `timestamp:${params.timestamp}`,
  ].join('\n')
}
