import {
  getHypercertRequestById,
  recordAtProtoError,
  recordAtProtoEvidence,
} from '@/lib/supabase/hypercert-requests-db'
import {
  getCleanupPhotosBySubmissionId,
  getImpactEntriesByRequestId,
} from '@/lib/impact/queries'
import { claimCleanupsForRequest } from './cleanup-claims'
import { mapToAtProtoRecords } from './atproto/mapper'
import {
  publishActivity,
  publishAttachment,
  publishEvaluation,
  publishMeasurement,
  toStrongRef,
  type StrongRef,
} from './atproto/client'
import { getAtProtoOrgDid, isAtProtoEnabled, getAtProtoConfigError } from './config'
import type { AtProtoPublishResult } from './atproto/types'
import type { CleanupPhoto } from './atproto/types'

export type PublishHypercertToAtProtoOptions = {
  /** Create a new activity record even when at_uri is already set (e.g. smallImage cover fix). */
  force?: boolean
}

export async function publishHypercertToAtProto(
  requestId: string,
  verifierDid?: string,
  options?: PublishHypercertToAtProtoOptions,
): Promise<AtProtoPublishResult> {
  if (!isAtProtoEnabled()) {
    return { success: false, error: 'ATProto publishing is disabled' }
  }

  const configError = getAtProtoConfigError()
  if (configError) {
    return { success: false, error: configError }
  }

  try {
    // 1. Fetch request
    const request = await getHypercertRequestById(requestId)
    if (!request) {
      return { success: false, error: `Request ${requestId} not found` }
    }

    if (request.status !== 'APPROVED' && request.status !== 'MINTED') {
      return {
        success: false,
        error: `Request ${requestId} is not approved (status: ${request.status})`,
      }
    }

    // Idempotency: if already published, return existing unless force republish
    if (request.atUri && !options?.force) {
      return { success: true, atUri: request.atUri, atCid: request.atCid }
    }

    // A new certificate may not count a cleanup that was used or sold since the request.
    // Republishing a live one adds no cleanups, so a later sale does not block it.
    if (!request.atUri) {
      const refusal = await claimCleanupsForRequest(request)
      if (refusal) {
        await recordAtProtoError(requestId, refusal)
        return { success: false, error: refusal, conflict: true }
      }
    }

    // 2. Fetch impact entries and photos (best-effort enrichment)
    let impactEntries: Awaited<ReturnType<typeof getImpactEntriesByRequestId>> = []
    const photos: CleanupPhoto[] = []
    try {
      impactEntries = await getImpactEntriesByRequestId(requestId)
      for (const entry of impactEntries) {
        const entryPhotos = await getCleanupPhotosBySubmissionId(entry.submissionId)
        photos.push(...entryPhotos)
      }
    } catch (err) {
      console.warn(`[ATProto] Impact enrichment skipped for ${requestId}:`, err)
    }

    // 3. Map to AT records - org DID must match AT login (validated in publishActivity)
    const orgDid = getAtProtoOrgDid().trim()
    const finalVerifierDid = verifierDid || orgDid

    const records = mapToAtProtoRecords({
      request,
      impactEntries,
      photos,
      orgDid,
      verifierDid: finalVerifierDid,
    })

    // 4. Publish activity first (required, gates the rest)
    const { uri: activityUri, cid: activityCid } = await publishActivity(records.activity)
    const activityRef: StrongRef = toStrongRef(activityUri, activityCid)

    // 5. Publish attachments (best-effort)
    for (const attachment of records.attachments) {
      try {
        await publishAttachment(attachment, activityRef)
      } catch (err) {
        console.error(`[ATProto] Attachment publish failed: ${err}`)
      }
    }

    // 6. Publish measurements (best-effort)
    for (const measurement of records.measurements) {
      try {
        await publishMeasurement(measurement, activityRef)
      } catch (err) {
        console.error(`[ATProto] Measurement publish failed: ${err}`)
      }
    }

    // 7. Publish evaluation (best-effort)
    if (records.evaluation) {
      try {
        await publishEvaluation(records.evaluation, activityRef)
      } catch (err) {
        console.error(`[ATProto] Evaluation publish failed: ${err}`)
      }
    }

    // 8. Save to Supabase
    await recordAtProtoEvidence(requestId, { atUri: activityUri, atCid: activityCid })

    return { success: true, atUri: activityUri, atCid: activityCid }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    await recordAtProtoError(requestId, errorMessage)
    return { success: false, error: errorMessage }
  }
}
