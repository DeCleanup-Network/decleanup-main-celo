import 'server-only'
import { createClient } from '@supabase/supabase-js'
import type { ImpactUseKind, PublicImpactUse } from '@/lib/impact/uses'
import type { Database } from './database.types'

type Row = Database['public']['Tables']['impact_uses']['Row']

export type CleanupSource = { chainId: number; contract: string }

export type ClaimResult =
  | { ok: true; created: number; rows: Row[] }
  | { ok: false; conflicts: Row[] }

let client: ReturnType<typeof createClient<Database>> | null = null

function getSupabase() {
  if (client) return client
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
  if (!url || !key) throw new Error('Missing Supabase server credentials for impact uses.')
  client = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return client
}

async function readRows(source: CleanupSource, submissionIds: string[]): Promise<Row[]> {
  const { data, error } = await getSupabase()
    .from('impact_uses')
    .select('*')
    .eq('chain_id', source.chainId)
    .eq('contract', source.contract.toLowerCase())
    .in('submission_id', submissionIds)
  if (error) throw new Error(`Failed to read impact uses: ${error.message}`)
  return (data ?? []) as Row[]
}

const MAX_CLAIM_ATTEMPTS = 4

async function tryClaim(params: {
  source: CleanupSource
  submissionIds: string[]
  use: ImpactUseKind
  ref: string
}): Promise<ClaimResult> {
  const { source, use, ref } = params
  const contract = source.contract.toLowerCase()
  // Same insert order everywhere, so two overlapping claims wait for each other, not deadlock.
  const ids = [...new Set(params.submissionIds)].sort()
  const isConflict = (row: Row) =>
    row.use === use ? row.ref !== ref : use === 'hypercert' && row.use === 'marketplace'

  for (let attempt = 0; attempt < MAX_CLAIM_ATTEMPTS; attempt += 1) {
    const before = await readRows(source, ids)
    const conflicts = before.filter(isConflict)
    if (conflicts.length > 0) return { ok: false, conflicts }

    const held = before.filter((row) => row.use === use)
    const heldIds = new Set(held.map((row) => row.submission_id))
    const missing = ids.filter((id) => !heldIds.has(id))
    if (missing.length === 0) return { ok: true, created: 0, rows: held }

    // One statement: the primary key accepts every row or none.
    const { data, error } = await getSupabase()
      .from('impact_uses')
      .insert(
        missing.map((submission_id) => ({
          chain_id: source.chainId,
          contract,
          submission_id,
          use,
          ref,
        }))
      )
      .select('*')
    if (error?.code === '23505') continue // Someone was faster; read again who holds what.
    if (error) throw new Error(`Failed to record impact uses: ${error.message}`)

    if (use === 'hypercert') {
      // A sale has its own key, so one recorded since the first read is caught here.
      const sold = (await readRows(source, ids)).filter(isConflict)
      if (sold.length > 0) {
        const { error: undoError } = await getSupabase()
          .from('impact_uses')
          .delete()
          .eq('chain_id', source.chainId)
          .eq('contract', contract)
          .eq('use', use)
          .eq('ref', ref)
          .in('submission_id', missing)
        if (undoError) throw new Error(`Failed to undo impact uses: ${undoError.message}`)
        return { ok: false, conflicts: sold }
      }
    }
    return { ok: true, created: missing.length, rows: [...held, ...((data ?? []) as Row[])] }
  }
  throw new Error('Impact uses changed while they were being recorded. Try again.')
}

/** Drop claims of Hypercert requests that were withdrawn or rejected but not released. */
async function releaseAbandoned(conflicts: Row[]): Promise<boolean> {
  const refs = [...new Set(conflicts.filter((r) => r.use === 'hypercert').map((r) => r.ref))]
  if (refs.length === 0) return false
  const { data, error } = await getSupabase()
    .from('hypercert_requests')
    .select('id,status,at_uri')
    .in('id', refs)
  if (error) throw new Error(`Failed to check hypercert requests: ${error.message}`)
  const live = new Set(
    (data ?? []).filter((r) => r.at_uri || r.status !== 'REJECTED').map((r) => r.id)
  )
  const abandoned = refs.filter((ref) => !live.has(ref))
  for (const ref of abandoned) await releaseHypercertUses(ref)
  return abandoned.length > 0
}

/**
 * Record one use for a set of cleanups, all or nothing. Safe to repeat with the same `ref`.
 *
 * - No cleanup gets two rows of the same use.
 * - A cleanup that was sold cannot enter a Hypercert.
 * - A cleanup in a Hypercert can still be sold.
 */
export async function claimImpactUses(params: {
  source: CleanupSource
  submissionIds: string[]
  use: ImpactUseKind
  ref: string
}): Promise<ClaimResult> {
  const first = await tryClaim(params)
  if (first.ok || params.use !== 'hypercert') return first
  return (await releaseAbandoned(first.conflicts)) ? tryClaim(params) : first
}

/** Free the cleanups of a Hypercert request that will not be published. */
export async function releaseHypercertUses(requestId: string): Promise<void> {
  const { error } = await getSupabase()
    .from('impact_uses')
    .delete()
    .eq('use', 'hypercert')
    .eq('ref', requestId)
  if (error) throw new Error(`Failed to release impact uses: ${error.message}`)
}

export async function listImpactUses(filter: {
  chainId?: number
  contract?: string
  submissionIds?: string[]
  use?: ImpactUseKind
  limit: number
  offset: number
}): Promise<{ items: PublicImpactUse[]; total: number }> {
  let query = getSupabase().from('impact_uses').select('*', { count: 'exact' })
  if (filter.chainId != null) query = query.eq('chain_id', filter.chainId)
  if (filter.contract) query = query.eq('contract', filter.contract.toLowerCase())
  if (filter.submissionIds) query = query.in('submission_id', filter.submissionIds)
  if (filter.use) query = query.eq('use', filter.use)

  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .order('chain_id')
    .order('contract')
    .order('submission_id')
    .order('use')
    .range(filter.offset, filter.offset + filter.limit - 1)
  if (error) throw new Error(`Failed to list impact uses: ${error.message}`)

  const rows = (data ?? []) as Row[]
  const requestIds = [...new Set(rows.filter((r) => r.use === 'hypercert').map((r) => r.ref))]
  const uris = new Map<string, string>()
  if (requestIds.length > 0) {
    const { data: requests, error: requestsError } = await getSupabase()
      .from('hypercert_requests')
      .select('id,at_uri')
      .in('id', requestIds)
    if (requestsError) throw new Error(`Failed to read hypercert links: ${requestsError.message}`)
    for (const request of requests ?? []) {
      if (request.at_uri) uris.set(request.id, request.at_uri)
    }
  }
  return {
    items: rows.map((row) => toPublicImpactUse(row, uris.get(row.ref) ?? null)),
    total: count ?? 0,
  }
}

export function toPublicImpactUse(row: Row, hypercertUri: string | null): PublicImpactUse {
  const ref = row.use === 'hypercert' ? hypercertUri : row.ref
  return {
    chainId: row.chain_id,
    contract: row.contract,
    submissionId: row.submission_id,
    use: row.use,
    ref,
    pending: ref === null,
    createdAt: row.created_at,
  }
}
