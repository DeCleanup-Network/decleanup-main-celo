import 'server-only'
import { createClient } from '@supabase/supabase-js'
import type { Database } from './database.types'

export type CleanupVoidRow = Database['public']['Tables']['cleanup_voids']['Row']

const PAGE = 1000

let client: ReturnType<typeof createClient<Database>> | null = null

function getSupabase() {
  if (client) return client
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
  if (!url || !key) throw new Error('Missing Supabase server credentials for cleanup voids.')
  client = createClient<Database>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return client
}

/** Voids in force: ones reinstated on appeal are left out. */
export async function listCleanupVoids(chainId: number): Promise<CleanupVoidRow[]> {
  const rows: CleanupVoidRow[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await getSupabase()
      .from('cleanup_voids')
      .select('*')
      .eq('chain_id', chainId)
      .is('reinstated_at', null)
      .order('contract')
      .order('submission_id')
      .range(offset, offset + PAGE - 1)
    if (error) throw new Error(`Failed to read cleanup voids: ${error.message}`)
    rows.push(...((data ?? []) as CleanupVoidRow[]))
    if ((data ?? []).length < PAGE) return rows
  }
}

/** Returns null when the cleanup is already void: the first record and its reason stay. */
export async function insertCleanupVoid(params: {
  chainId: number
  contract: string
  submissionId: string
  reason: string
  voidedBy: string
}): Promise<CleanupVoidRow | null> {
  const { data, error } = await getSupabase()
    .from('cleanup_voids')
    .insert([
      {
        chain_id: params.chainId,
        contract: params.contract.toLowerCase(),
        submission_id: params.submissionId,
        voided_at: new Date().toISOString(),
        void_reason: params.reason,
        voided_by: params.voidedBy.toLowerCase(),
      },
    ])
    .select()
    .single()
  if (error?.code === '23505') return null
  if (error) throw new Error(`Failed to record cleanup void: ${error.message}`)
  return data as CleanupVoidRow
}

/** Every void record of these cleanups, in force or reinstated. */
export async function getCleanupVoids(params: {
  chainId: number
  contract: string
  submissionIds: string[]
}): Promise<CleanupVoidRow[]> {
  if (params.submissionIds.length === 0) return []
  const { data, error } = await getSupabase()
    .from('cleanup_voids')
    .select('*')
    .eq('chain_id', params.chainId)
    .eq('contract', params.contract.toLowerCase())
    .in('submission_id', params.submissionIds)
  if (error) throw new Error(`Failed to read cleanup voids: ${error.message}`)
  return (data ?? []) as CleanupVoidRow[]
}

/** Ids among these that are void now. Throws when the table cannot be read, so callers refuse. */
export async function findVoidedSubmissionIds(params: {
  chainId: number
  contract: string
  submissionIds: string[]
}): Promise<Set<string>> {
  const rows = await getCleanupVoids(params)
  return new Set(rows.filter((row) => !row.reinstated_at).map((row) => row.submission_id))
}

/**
 * Lift a void on appeal. Returns null when the cleanup is not void at that moment
 * (never voided, or already reinstated): only one reinstatement is recorded.
 */
export async function reinstateCleanupVoid(params: {
  chainId: number
  contract: string
  submissionId: string
  reason: string
  reinstatedBy: string
}): Promise<CleanupVoidRow | null> {
  const { data, error } = await getSupabase()
    .from('cleanup_voids')
    .update({
      reinstated_at: new Date().toISOString(),
      reinstate_reason: params.reason,
      reinstated_by: params.reinstatedBy.toLowerCase(),
    })
    .eq('chain_id', params.chainId)
    .eq('contract', params.contract.toLowerCase())
    .eq('submission_id', params.submissionId)
    .is('reinstated_at', null)
    .select()
  if (error) throw new Error(`Failed to reinstate cleanup: ${error.message}`)
  return ((data ?? []) as CleanupVoidRow[])[0] ?? null
}
