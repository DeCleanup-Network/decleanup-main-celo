'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { PageBackButton } from '@/components/layout/PageBackButton'
import { WalletConnect } from '@/features/wallet/components/WalletConnect'
import { DeCleanupPageHero } from '@/components/layout/DeCleanupPageHero'
import { useAppWalletAddress } from '@/hooks/useAppWalletAddress'
import { useHypercertWallet } from '@/hooks/useHypercertWallet'
import { useExperienceChain } from '@/hooks/useExperienceChain'
import { getUserSubmissions, getCleanupDetails } from '@/lib/blockchain/contracts'
import { checkHypercertEligibility } from '@/lib/blockchain/hypercerts/eligibility'
import { getSubmissionAddress } from '@/lib/blockchain/active-contracts'
import {
  selectCleanupsForHypercert,
  type VerifiedCleanup,
} from '@/lib/blockchain/hypercerts/cleanup-selection'
import { fetchImpactUses, type PublicImpactUse } from '@/lib/impact/uses'
import { aggregateUserCleanups } from '@/lib/blockchain/hypercerts/aggregation'
import { buildHypercertMetadata } from '@/lib/blockchain/hypercerts/metadata'
import { uploadToIPFS } from '@/lib/blockchain/ipfs'
import { compressImageIfLarge } from '@/lib/utils/compress-image-for-upload'
import {
  submitHypercertRequest,
  fetchHypercertRequestsByUser,
  hasOpenHypercertWorkflow,
  countPublishedHypercerts,
  isHypercertPublished,
  isAwaitingHypercertPublish,
  cancelHypercertRequest,
} from '@/lib/blockchain/hypercerts/requests'
import { evaluateBrandingReadiness, isBrandingTextComplete } from '@/lib/blockchain/hypercerts/branding-readiness'
import { HypercertStatusPills } from '@/components/hypercerts/HypercertStatusPills'
import { HypercertProgressTracker } from '@/components/hypercerts/HypercertProgressTracker'
import { HypercertWhyCollapsible, HypercertPoweredBy } from '@/components/hypercerts/HypercertWhyCollapsible'
import { HypercertImpactStep } from '@/components/hypercerts/HypercertImpactStep'
import { HypercertBrandingPanel } from '@/components/hypercerts/HypercertBrandingPanel'
import { HypercertRequestStep } from '@/components/hypercerts/HypercertRequestStep'
import { HypercertPublishStep } from '@/components/hypercerts/HypercertPublishStep'
import { HypercertCertificateCard } from '@/components/hypercerts/HypercertCertificateCard'
import { AlertModal, type AlertModalVariant } from '@/components/ui/alert-modal'
import type { HypercertMetadata } from '@/lib/blockchain/hypercerts/types'

export default function HypercertsCertificationPage() {
  const { showMainApp } = useAppWalletAddress()
  const { eoaAddress, eligibilityAddress, canSignMessages, needsUnlock, signMessageAsync } =
    useHypercertWallet()
  const { chainId, isRobinhood } = useExperienceChain()
  const router = useRouter()

  useEffect(() => {
    if (isRobinhood) router.replace('/')
  }, [isRobinhood, router])

  const [loading, setLoading] = useState(false)
  const [eligibility, setEligibility] = useState<ReturnType<typeof checkHypercertEligibility> | null>(null)
  const [aggregatedData, setAggregatedData] = useState<{
    timeframeStart: number
    timeframeEnd: number
    totalReports: number
  } | null>(null)
  const [metadata, setMetadata] = useState<ReturnType<typeof buildHypercertMetadata> | null>(null)
  const [submitResult, setSubmitResult] = useState('')
  const [coverFile, setCoverFile] = useState<File | null>(null)
  const [coverUploading, setCoverUploading] = useState(false)
  const [coverUploadError, setCoverUploadError] = useState<string | null>(null)
  const [brandingTitle, setBrandingTitle] = useState('')
  const [brandingDescription, setBrandingDescription] = useState('')
  const [brandingCids, setBrandingCids] = useState<{ logoImageCid?: string; bannerImageCid?: string } | null>(
    null
  )
  const [userRequests, setUserRequests] = useState<Awaited<ReturnType<typeof fetchHypercertRequestsByUser>>>([])
  const [cancelPending, setCancelPending] = useState(false)
  const [requestsRefreshKey, setRequestsRefreshKey] = useState(0)
  const [actionModal, setActionModal] = useState<{
    title: string
    message: string
    variant: AlertModalVariant
  } | null>(null)

  const loadUserRequests = useCallback(async () => {
    if (!eoaAddress) return
    const requests = await fetchHypercertRequestsByUser(
      eoaAddress,
      eligibilityAddress && eligibilityAddress.toLowerCase() !== eoaAddress.toLowerCase()
        ? eligibilityAddress
        : undefined
    )
    setUserRequests(requests)
  }, [eoaAddress, eligibilityAddress])

  useEffect(() => {
    if (!showMainApp || isRobinhood) return

    async function loadData() {
      setLoading(true)
      try {
        const owner = eligibilityAddress
        if (!owner) {
          setEligibility(null)
          setAggregatedData(null)
          return
        }
        const submissions = await getUserSubmissions(owner)
        const verifiedCleanups: VerifiedCleanup[] = []

        for (const id of submissions) {
          try {
            const details = await getCleanupDetails(id)
            if (details.verified) {
              verifiedCleanups.push({
                cleanupId: id.toString(),
                verifiedAt: Number(details.timestamp),
                hasReport: Boolean(details.hasImpactForm),
              })
            }
          } catch (error) {
            console.warn('Error fetching cleanup details:', error)
          }
        }

        const validChainId = chainId

        let requests = userRequests
        if (eoaAddress) {
          requests = await fetchHypercertRequestsByUser(
            eoaAddress,
            eligibilityAddress && eligibilityAddress.toLowerCase() !== eoaAddress.toLowerCase()
              ? eligibilityAddress
              : undefined
          )
          setUserRequests(requests)
        }

        const publishedCount = countPublishedHypercerts(requests)

        // The server refuses used cleanups in any case; this keeps them out of the request.
        const contract = getSubmissionAddress()
        let uses: PublicImpactUse[] = []
        if (contract && verifiedCleanups.length > 0) {
          try {
            uses = await fetchImpactUses({
              chainId: validChainId,
              contract,
              submissionIds: verifiedCleanups.map((c) => c.cleanupId),
            })
          } catch (error) {
            console.warn('Error reading used cleanups:', error)
          }
        }
        const { available, milestoneCount } = selectCleanupsForHypercert(verifiedCleanups, uses)
        const shownCleanups = available.length > 0 ? available : verifiedCleanups
        const impactReportsCount = shownCleanups.filter((c) => c.hasReport).length

        const eligibilityResult = checkHypercertEligibility({
          cleanupsCount: milestoneCount,
          reportsCount: impactReportsCount,
          publishedCount,
          chainId: validChainId,
        })
        setEligibility(
          eligibilityResult.eligible && available.length === 0
            ? {
                ...eligibilityResult,
                eligible: false,
                reason: 'All your verified cleanups are already in a certificate or sold.',
              }
            : eligibilityResult
        )

        if (available.length === 0) setMetadata(null)
        if (verifiedCleanups.length > 0) {
          const aggregated = aggregateUserCleanups(shownCleanups)
          setAggregatedData({
            timeframeStart: aggregated.timeframeStart,
            timeframeEnd: aggregated.timeframeEnd,
            totalReports: impactReportsCount,
          })

          const metadataInput = {
            userAddress: (eoaAddress ?? owner) as string,
            cleanups: available,
            summary: {
              totalCleanups: aggregated.totalCleanups,
              totalReports: impactReportsCount,
              timeframeStart: aggregated.timeframeStart,
              timeframeEnd: aggregated.timeframeEnd,
            },
            issuer: eoaAddress ?? 'DeCleanup Network',
            version: 'v1',
            impactData: eoaAddress ? { contributors: [eoaAddress] } : undefined,
            branding: {
              logoImageCid: brandingCids?.logoImageCid,
              bannerImageCid: brandingCids?.bannerImageCid,
              title: brandingTitle,
              description: brandingDescription,
            },
            narrative: {
              description: 'Environmental cleanup impact certificate from DeCleanup Network.',
              locations: [],
              wasteTypes: [],
              challenges: 'Continued environmental education and cleanup initiatives',
              preventionIdeas: 'Continued environmental education and cleanup initiatives',
            },
          }
          if (available.length > 0) setMetadata(buildHypercertMetadata(metadataInput))
        }
      } catch (error) {
        console.error('Error loading Hypercerts data:', error)
      } finally {
        setLoading(false)
      }
    }

    void loadData()
  }, [
    showMainApp,
    brandingCids,
    brandingTitle,
    brandingDescription,
    eligibilityAddress,
    eoaAddress,
    chainId,
    requestsRefreshKey,
  ])

  useEffect(() => {
    void loadUserRequests()
  }, [loadUserRequests, submitResult, requestsRefreshKey])

  const awaitingPublishCount = userRequests.filter(isAwaitingHypercertPublish).length
  const pendingReviewCount = userRequests.filter((r) => r.status === 'PENDING').length
  useEffect(() => {
    if (!eoaAddress || (awaitingPublishCount === 0 && pendingReviewCount === 0)) return
    const interval = setInterval(() => {
      setRequestsRefreshKey((k) => k + 1)
    }, 10_000)
    return () => clearInterval(interval)
  }, [eoaAddress, awaitingPublishCount, pendingReviewCount])

  const handleCoverFileSelect = useCallback(async (file: File | null) => {
    setCoverFile(file)
    setCoverUploadError(null)
    if (!file) return
    setCoverUploading(true)
    try {
      const ready = await compressImageIfLarge(file)
      const result = await uploadToIPFS(ready, {
        pinataKeyvalueType: 'hypercert-cover',
        walletAddress: eoaAddress ?? eligibilityAddress ?? undefined,
      })
      setBrandingCids((prev) => ({ ...prev, bannerImageCid: result.hash }))
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Cover upload failed.'
      setCoverUploadError(message)
      console.error('Cover upload failed:', error)
    } finally {
      setCoverUploading(false)
    }
  }, [eoaAddress, eligibilityAddress])

  const handleSubmitRequest = async () => {
    if (!metadata || !eoaAddress || !canSignMessages) return

    setSubmitResult('')
    setSubmitResult('Submitting request...')
    try {
      const request = await submitHypercertRequest({
        requester: eoaAddress,
        metadata,
        chainId,
        signMessageAsync: async ({ message }) => signMessageAsync(message),
      })
      setSubmitResult('')
      setActionModal({
        title: 'Hypercert submitted',
        message:
          `Your certificate request was submitted.\n\nRequest ID: ${request.id}\n\nA verifier will review it. After approval, it publishes to Hyperscan automatically.`,
        variant: 'success',
      })
      setRequestsRefreshKey((k) => k + 1)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setSubmitResult('')
      setActionModal({
        title: 'Submit failed',
        message,
        variant: 'error',
      })
    }
  }

  const handleCancel = async (requestId: string) => {
    if (!eoaAddress || !canSignMessages || cancelPending) return

    setCancelPending(true)
    try {
      await cancelHypercertRequest({
        requestId,
        requester: eoaAddress,
        signMessageAsync: async ({ message }) => signMessageAsync(message),
      })
      setActionModal({
        title: 'Request withdrawn',
        message: 'The stuck request is gone. You can configure a new certificate and submit again.',
        variant: 'info',
      })
      setRequestsRefreshKey((k) => k + 1)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setActionModal({
        title: 'Withdraw failed',
        message,
        variant: 'error',
      })
    } finally {
      setCancelPending(false)
    }
  }

  const backButton = <PageBackButton />

  if (!showMainApp) {
    if (isRobinhood) {
      return <div className="flex min-h-screen bg-background" />
    }
    return (
      <div className="flex min-h-screen w-full flex-col bg-background">
        <div className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-8 px-4 py-6 sm:px-6 sm:py-8">
          <DeCleanupPageHero
            programWord="HYPERCERTS"
            description="Connect your wallet to request a milestone impact certificate."
            align="center"
            trailing={backButton}
          />
          <div className="mx-auto flex max-w-md flex-col items-center gap-6 rounded-2xl border border-border bg-card p-8 text-center">
            <WalletConnect />
          </div>
        </div>
      </div>
    )
  }

  const workflowBlocked = eoaAddress ? hasOpenHypercertWorkflow(userRequests) : false
  const pendingCount = userRequests.filter((r) => r.status === 'PENDING').length
  const publishingCount = userRequests.filter(isAwaitingHypercertPublish).length
  const publishedCount = countPublishedHypercerts(userRequests)
  const publishedRequests = userRequests.filter(isHypercertPublished)
  const activeRequests = userRequests.filter((r) => !isHypercertPublished(r))

  const brandingReadiness = useMemo(
    () =>
      evaluateBrandingReadiness({
        title: brandingTitle,
        description: brandingDescription,
        logoImageCid: brandingCids?.logoImageCid,
        bannerImageCid: brandingCids?.bannerImageCid,
      }),
    [brandingTitle, brandingDescription, brandingCids]
  )

  const brandingTextComplete = useMemo(
    () =>
      isBrandingTextComplete({
        title: brandingTitle,
        description: brandingDescription,
      }),
    [brandingTitle, brandingDescription]
  )

  const submittedBrandingReadiness = useMemo(() => {
    const open = userRequests.find((r) => !isHypercertPublished(r))
    if (!open?.metadata) return null
    const meta = open.metadata as HypercertMetadata
    return evaluateBrandingReadiness({
      title: meta.branding?.title ?? meta.name ?? '',
      description: meta.branding?.description ?? meta.description ?? '',
      logoImageCid: meta.branding?.logoImageCid,
      bannerImageCid: meta.branding?.bannerImageCid,
    })
  }, [userRequests])

  const publishedBrandingReadiness = useMemo(() => {
    const published = userRequests.find(isHypercertPublished)
    if (!published?.metadata) return null
    const meta = published.metadata as HypercertMetadata
    return evaluateBrandingReadiness({
      title: meta.branding?.title ?? meta.name ?? '',
      description: meta.branding?.description ?? meta.description ?? '',
      logoImageCid: meta.branding?.logoImageCid,
      bannerImageCid: meta.branding?.bannerImageCid,
    })
  }, [userRequests])

  const publishedCoverCid = useMemo(() => {
    const published = userRequests.find(isHypercertPublished)
    const branding = (published?.metadata as HypercertMetadata | undefined)?.branding
    return branding?.bannerImageCid ?? branding?.logoImageCid
  }, [userRequests])

  const hasCleanups = (eligibility?.cleanupsCount ?? 0) > 0
  const aggregateComplete = Boolean(eligibility?.eligible)
  const configureComplete =
    brandingReadiness.ready ||
    submittedBrandingReadiness?.ready === true ||
    publishedBrandingReadiness?.ready === true
  const requestComplete = pendingCount > 0 || publishingCount > 0 || publishedCount > 0
  const publishedComplete = publishedCount > 0

  const stepCompleted = [aggregateComplete, configureComplete, requestComplete, publishedComplete]
  const firstIncomplete = stepCompleted.findIndex((c) => !c)
  const activeStepIndex = firstIncomplete === -1 ? 3 : firstIncomplete

  const flowSteps = [
    { number: '01', title: 'Aggregate', description: 'Verified cleanups' },
    { number: '02', title: 'Configure', description: 'Certificate details' },
    { number: '03', title: 'Submit', description: 'Verifier review' },
    { number: '04', title: 'Published', description: 'Hyperscan live' },
  ].map((step, i) => ({
    ...step,
    completed: stepCompleted[i],
    active: i === activeStepIndex,
  }))

  const displayBrandingReadiness =
    brandingReadiness.ready
      ? brandingReadiness
      : submittedBrandingReadiness?.ready
        ? submittedBrandingReadiness
        : publishedBrandingReadiness ?? brandingReadiness

  const canRequestHypercert =
    Boolean(eligibility?.eligible) &&
    !workflowBlocked &&
    brandingReadiness.ready &&
    canSignMessages &&
    !needsUnlock

  const isTransactionPending = submitResult === 'Submitting request...'
  const showRequestStep = !workflowBlocked && Boolean(eligibility?.eligible)
  const showNextMilestoneHint =
    publishedComplete && !workflowBlocked && !eligibility?.eligible && Boolean(eligibility?.reason)

  if (isRobinhood) {
    return <div className="flex min-h-screen bg-background" />
  }

  return (
    <div className="flex min-h-screen w-full flex-col bg-background">
      <div className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col gap-8 px-4 py-6 sm:px-6 sm:py-8">
        <DeCleanupPageHero
          programWord="HYPERCERTS"
          description="Build and publish your impact certificate on Hyperscan."
          trailing={backButton}
        />

        <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
          <HypercertStatusPills
            pendingCount={pendingCount}
            publishingCount={publishingCount}
            publishedCount={publishedCount}
          />

          <HypercertProgressTracker steps={flowSteps} />

          <HypercertWhyCollapsible />

          <HypercertImpactStep
            loading={loading}
            cleanupsCount={eligibility?.cleanupsCount ?? 0}
            reportsCount={eligibility?.reportsCount ?? 0}
            nextMilestoneCleanups={eligibility?.nextMilestoneCleanups ?? 10}
            eligible={Boolean(eligibility?.eligible)}
            timeframeStart={aggregatedData?.timeframeStart}
            timeframeEnd={aggregatedData?.timeframeEnd}
            complete={aggregateComplete}
            minReports={isRobinhood ? 0 : 1}
          />

          <HypercertBrandingPanel
            title={brandingTitle}
            description={brandingDescription}
            coverImageCid={
              brandingCids?.bannerImageCid ??
              brandingCids?.logoImageCid ??
              publishedCoverCid
            }
            coverFile={coverFile}
            coverUploading={coverUploading}
            coverUploadError={coverUploadError}
            readiness={displayBrandingReadiness}
            complete={configureComplete}
            textComplete={
              brandingTextComplete ||
              submittedBrandingReadiness?.ready === true ||
              publishedBrandingReadiness?.ready === true
            }
            onTitleChange={setBrandingTitle}
            onDescriptionChange={setBrandingDescription}
            onCoverFileSelect={(file) => void handleCoverFileSelect(file)}
          />

          {showNextMilestoneHint ? (
            <section className="rounded-3xl border border-brand-green/30 bg-brand-green/5 p-6 sm:p-8">
              <h2 className="mb-2 font-heading text-lg uppercase tracking-wider text-foreground">
                Certificate published
              </h2>
              <p className="text-sm text-muted-foreground">
                Your Hypercert is live on Hyperscan. {eligibility?.reason}
              </p>
            </section>
          ) : null}

          {showRequestStep ? (
            <HypercertRequestStep
              canRequest={canRequestHypercert}
              pending={isTransactionPending}
              submitResult={submitResult}
              onRequest={() => void handleSubmitRequest()}
            />
          ) : null}

          <HypercertPublishStep
            requests={activeRequests}
            canSign={canSignMessages && !needsUnlock}
            onCancel={(requestId) => void handleCancel(requestId)}
            cancelPending={cancelPending}
          />

          {publishedRequests.length > 0 ? (
            <section className="space-y-4">
              <h2 className="font-heading text-xl uppercase tracking-wider text-foreground">
                Your certificates
              </h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {publishedRequests.map((request) => (
                  <HypercertCertificateCard key={request.id} request={request} />
                ))}
              </div>
            </section>
          ) : null}

          <HypercertPoweredBy />
        </div>
      </div>

      {actionModal ? (
        <AlertModal
          isOpen
          onClose={() => setActionModal(null)}
          title={actionModal.title}
          message={actionModal.message}
          variant={actionModal.variant}
          closeOnBackdropClick={false}
        />
      ) : null}
    </div>
  )
}
