'use client'

import { useId, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { type CleanupVoid, VOID_REASON_MAX, VOID_REASON_MIN } from '@/lib/impact/void-mark'

/** Void mark on an approved cleanup: shows it when set, otherwise lets a verifier set it. */
export function VoidCleanupControl({
  current,
  onVoid,
}: {
  current: CleanupVoid | undefined
  onVoid: (reason: string) => Promise<void>
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (current) {
    return (
      <div className="mt-3 border-t border-border pt-3 text-sm text-foreground">
        <p>Void since {current.voidedAt.slice(0, 10)}. Still approved onchain.</p>
        <p className="mt-1 break-words">Reason: {current.voidReason}</p>
      </div>
    )
  }

  if (!open) {
    return (
      <Button
        variant="outline"
        size="sm"
        className="mt-3 w-full text-sm"
        onClick={() => setOpen(true)}
      >
        Mark as void
      </Button>
    )
  }

  const submit = async () => {
    setPending(true)
    setError(null)
    try {
      await onVoid(reason.trim())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to void the cleanup')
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
        The contract cannot reverse an approval. This is a record in the app: the cleanup leaves the
        public totals and is shown as void. Rewards do not change. It cannot be undone here.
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
          className="flex-1 bg-red-600 text-sm text-white hover:bg-red-700"
          disabled={pending || reason.trim().length < VOID_REASON_MIN}
        >
          {pending ? <Loader2 className="animate-spin" aria-label="Saving" /> : 'Void cleanup'}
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
          Keep
        </Button>
      </div>
    </form>
  )
}
