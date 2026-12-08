/**
 * In-memory stand-in for the parts of supabase-js the server code uses: filters, primary keys,
 * upserts with and without `ignoreDuplicates`, and a pause before every statement so parallel requests interleave.
 */
type Row = Record<string, unknown>
type Result = { data: unknown; error: { message: string; code?: string } | null; count?: number }

export function createFakeSupabase(primaryKeys: Record<string, string[]>) {
  const tables: Record<string, Row[]> = {}
  const failing = new Set<string>()
  const table = (name: string) => (tables[name] ??= [])

  function from(name: string) {
    const keys = primaryKeys[name]
    const filters: Array<(row: Row) => boolean> = []
    let op: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select'
    let payload: Row[] = []
    let ignoreDuplicates = false
    let single: 'one' | 'maybe' | null = null
    let range: [number, number] | null = null

    const run = async (): Promise<Result> => {
      await new Promise((resolve) => setTimeout(resolve, 1))
      if (failing.has(`${name}:${op}`)) return { data: null, error: { message: 'database down' } }
      const matches = (row: Row) => filters.every((f) => f(row))
      let out: Row[] = []
      if (op === 'upsert' && !ignoreDuplicates) {
        out = payload.map((row) => {
          const existing = table(name).find((r) => keys.every((k) => r[k] === row[k]))
          if (existing) return Object.assign(existing, row)
          const added = { created_at: '2026-12-07T00:00:00Z', ...row }
          table(name).push(added)
          return added
        })
      } else if (op === 'insert' || op === 'upsert') {
        const clash = (row: Row) => table(name).some((r) => keys.every((k) => r[k] === row[k]))
        if (op === 'insert' && payload.some(clash)) {
          return { data: null, error: { message: 'duplicate key', code: '23505' } }
        }
        out = payload.filter((row) => !clash(row))
        out = out.map((row) => ({ created_at: '2026-12-07T00:00:00Z', ...row }))
        table(name).push(...out)
      } else if (op === 'update') {
        out = table(name).filter(matches)
        out.forEach((row) => Object.assign(row, payload[0]))
      } else if (op === 'delete') {
        out = table(name).filter(matches)
        tables[name] = table(name).filter((row) => !out.includes(row))
      } else {
        out = table(name).filter(matches)
      }
      const count = out.length
      if (range) out = out.slice(range[0], range[1] + 1)
      const data = out.map((row) => ({ ...row }))
      if (!single) return { data, error: null, count }
      if (data.length === 0 && single === 'one') {
        return { data: null, error: { message: 'no rows', code: 'PGRST116' } }
      }
      return { data: data[0] ?? null, error: null }
    }

    const query = {
      select: () => query,
      insert: (rows: Row | Row[]) => {
        op = 'insert'
        payload = Array.isArray(rows) ? rows : [rows]
        return query
      },
      upsert: (rows: Row[], options?: { ignoreDuplicates?: boolean }) => {
        op = 'upsert'
        payload = rows
        ignoreDuplicates = options?.ignoreDuplicates === true
        return query
      },
      update: (patch: Row) => {
        op = 'update'
        payload = [patch]
        return query
      },
      delete: () => {
        op = 'delete'
        return query
      },
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value)
        return query
      },
      neq: (column: string, value: unknown) => {
        filters.push((row) => row[column] !== value)
        return query
      },
      /** Only `.not(column, 'is', null)` is used. */
      not: (column: string, _operator: 'is', value: null) => {
        filters.push((row) => (row[column] ?? null) !== value)
        return query
      },
      is: (column: string, value: unknown) => {
        filters.push((row) => (row[column] ?? null) === value)
        return query
      },
      in: (column: string, values: unknown[]) => {
        filters.push((row) => values.includes(row[column]))
        return query
      },
      order: () => query,
      limit: (n: number) => {
        range = [0, n - 1]
        return query
      },
      range: (a: number, b: number) => {
        range = [a, b]
        return query
      },
      single: () => {
        single = 'one'
        return query
      },
      maybeSingle: () => {
        single = 'maybe'
        return query
      },
      then: (resolve: (r: Result) => unknown, reject?: (e: unknown) => unknown) =>
        run().then(resolve, reject),
    }
    return query
  }

  return {
    from,
    rows: table,
    /** Make one kind of statement fail, e.g. fail('impact_uses:delete'). */
    fail: (statement: string) => failing.add(statement),
    reset: () => {
      failing.clear()
      for (const name of Object.keys(tables)) delete tables[name]
    },
  }
}
