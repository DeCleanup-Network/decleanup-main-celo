-- Register of used cleanups: a cleanup enters at most one Hypercert and is sold at most once.
-- Run BEFORE deploying the code: without this table, Hypercert requests are refused.
--
-- The key includes the contract, so cleanups of a later Submission contract fit without a rebuild.
--   use = 'hypercert'   -> ref is hypercert_requests.id (the API shows its at:// link)
--   use = 'marketplace' -> ref is the marketplace's own reference

create table if not exists public.impact_uses (
  chain_id integer not null check (chain_id > 0),
  contract text not null check (contract ~ '^0x[0-9a-f]{40}$'),
  submission_id text not null check (submission_id ~ '^(0|[1-9][0-9]*)$'),
  use text not null check (use in ('hypercert', 'marketplace')),
  ref text not null check (ref <> ''),
  created_at timestamptz not null default now(),
  primary key (chain_id, contract, submission_id, use)
);

create index if not exists impact_uses_use_ref_idx on public.impact_uses (use, ref);
create index if not exists impact_uses_created_at_idx on public.impact_uses (created_at desc);

-- All access via Next.js API using the service role. The public read is GET /api/impact/uses.
alter table public.impact_uses enable row level security;
revoke all on table public.impact_uses from anon, authenticated;
drop policy if exists api_access_denied on public.impact_uses;
create policy api_access_denied on public.impact_uses
  for all to anon, authenticated using (false) with check (false);

-- Backfill: cleanups of Hypercerts already published from the current Celo Submission contract.
-- When two of them list the same cleanup, the earlier publication keeps it.
insert into public.impact_uses (chain_id, contract, submission_id, use, ref, created_at)
select distinct on (c.cleanup_id)
  42220,
  '0x2f3654f0ad8117c41185c589dcd0ea22522fe5af',
  c.cleanup_id,
  'hypercert',
  r.id,
  coalesce(r.at_published_at, r.created_at)
from public.hypercert_requests r
cross join lateral (
  select item ->> 'cleanupId' as cleanup_id
  from jsonb_array_elements(
    case when jsonb_typeof(r.metadata -> 'cleanups') = 'array'
      then r.metadata -> 'cleanups' else '[]'::jsonb end
  ) as item
) c
where coalesce(r.at_uri, '') <> ''
  and c.cleanup_id ~ '^(0|[1-9][0-9]*)$'
order by c.cleanup_id, coalesce(r.at_published_at, r.created_at), r.id
on conflict do nothing;

-- Check after running: cleanups listed by more than one published Hypercert (expected: no rows).
-- select item ->> 'cleanupId' as cleanup_id, array_agg(r.id order by r.at_published_at) as requests
-- from public.hypercert_requests r, jsonb_array_elements(r.metadata -> 'cleanups') as item
-- where coalesce(r.at_uri, '') <> '' and jsonb_typeof(r.metadata -> 'cleanups') = 'array'
-- group by 1 having count(*) > 1;

-- Rollback: drop table if exists public.impact_uses;
