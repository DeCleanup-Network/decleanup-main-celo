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

export async function listCleanupVoids(chainId: number): Promise<CleanupVoidRow[]> {
  const rows: CleanupVoidRow[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await getSupabase()
      .from('cleanup_voids')
      .select('*')
      .eq('chain_id', chainId)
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
