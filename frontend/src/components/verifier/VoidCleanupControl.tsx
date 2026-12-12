'use client'

import { useId, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  type CleanupVoid,
  VOID_REASON_MAX,
  VOID_REASON_MIN,
  VOID_WINDOW_DAYS,
} from '@/lib/impact/void-mark'

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/**
 * Void mark on an approved cleanup. Within the void window a verifier can set it, or lift it
 * on appeal; after the window it is only shown. The server checks the window again.
 */
export function VoidCleanupControl({
  current,
  windowEndsAt,
  onVoid,
  onReinstate,
}: {
  current: CleanupVoid | undefined
  /** End of the void window in ms; null when the approval time is not known here. */
  windowEndsAt: number | null
  onVoid: (reason: string) => Promise<void>
  onReinstate: (reason: string) => Promise<void>
}) {
  const windowOpen = windowEndsAt == null || Date.now() <= windowEndsAt
  const until = windowEndsAt != null ? ` until ${day(windowEndsAt)}` : ''

  if (current) {
    return (
      <div className="mt-3 border-t border-border pt-3 text-sm text-foreground">
        <p>Void since {current.voidedAt.slice(0, 10)}. Still approved onchain.</p>
        <p className="mt-1 break-words">Reason: {current.voidReason}</p>
        {windowOpen ? (
          <ReasonForm
            openLabel="Reinstate on appeal"
            submitLabel="Reinstate cleanup"
            note={`The cleanup counts again in the public totals. The void stays in the record with both reasons. Possible once, and only${until}.`}
            onSubmit={onReinstate}
            danger={false}
          />
        ) : null}
      </div>
    )
  }

  if (!windowOpen) {
    return (
      <p className="mt-3 border-t border-border pt-3 text-sm text-muted-foreground">
        The {VOID_WINDOW_DAYS}-day void window ended on {day(windowEndsAt!)}.
      </p>
    )
  }

  return (
    <ReasonForm
      openLabel="Mark as void"
      submitLabel="Void cleanup"
      note={`The contract cannot reverse an approval. This is a record in the app: the cleanup leaves the public totals and is shown as void. Rewards do not change. Possible only within ${VOID_WINDOW_DAYS} days of approval${until}, and it can be lifted on appeal in that time.`}
      onSubmit={onVoid}
      danger
    />
  )
}

function ReasonForm({
  openLabel,
  submitLabel,
  note,
  onSubmit,
  danger,
}: {
  openLabel: string
  submitLabel: string
  note: string
  onSubmit: (reason: string) => Promise<void>
  danger: boolean
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!open) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="mt-3 w-full text-sm"
        onClick={() => setOpen(true)}
      >
        {openLabel}
      </Button>
    )
  }

  const submit = async () => {
    setPending(true)
    setError(null)
    try {
      await onSubmit(reason.trim())
      setOpen(false)
      setReason('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save')
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      className="mt-3 space-y-3 border-t border-border pt-3"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <p id={`${id}-note`} className="text-sm text-foreground">
        {note}
      </p>
      <div>
        <label htmlFor={`${id}-reason`} className="mb-1 block text-sm text-foreground">
          Reason (public, no personal data)
        </label>
        <textarea
          id={`${id}-reason`}
          aria-describedby={`${id}-note`}
          className="min-h-[88px] w-full rounded-md border border-gray-500 bg-background px-3 py-2 text-base text-foreground"
          value={reason}
          maxLength={VOID_REASON_MAX}
          disabled={pending}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      {error ? (
        <p role="alert" className="break-words text-sm text-red-400">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="sm"
          className={
            danger
              ? 'flex-1 bg-red-600 text-sm text-white hover:bg-red-700'
              : 'flex-1 text-sm'
          }
          disabled={pending || reason.trim().length < VOID_REASON_MIN}
        >
          {pending ? <Loader2 className="animate-spin" aria-label="Saving" /> : submitLabel}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="flex-1 text-sm"
          disabled={pending}
          onClick={() => {
            setOpen(false)
            setError(null)
          }}
        >
          Cancel
        </Button>
      </div>
    </form>
  )
}
