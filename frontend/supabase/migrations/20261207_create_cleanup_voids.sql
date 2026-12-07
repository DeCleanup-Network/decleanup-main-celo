-- Void mark: an approved cleanup that should not have been approved.
-- The Submission contract cannot reverse an approval, so this is a record in the app.
-- Run BEFORE deploying the code: the public impact API reads this table.
--
-- A separate table, not columns on cleanup_feed: the feed sync rewrites and deletes feed rows.
-- The key includes the contract, so cleanups of a later Submission contract fit without a rebuild.

create table if not exists public.cleanup_voids (
  chain_id integer not null check (chain_id > 0),
  contract text not null check (contract ~ '^0x[0-9a-f]{40}$'),
  submission_id text not null check (submission_id ~ '^(0|[1-9][0-9]*)$'),
  voided_at timestamptz not null default now(),
  void_reason text not null check (void_reason <> ''),
  voided_by text not null,
  primary key (chain_id, contract, submission_id)
);

comment on column public.cleanup_voids.void_reason is 'Shown publicly by the impact API.';
comment on column public.cleanup_voids.voided_by is 'Wallet of the verifier or admin who signed the void.';

-- All access via Next.js API using the service role.
alter table public.cleanup_voids enable row level security;
revoke all on table public.cleanup_voids from anon, authenticated;
drop policy if exists api_access_denied on public.cleanup_voids;
create policy api_access_denied on public.cleanup_voids
  for all to anon, authenticated using (false) with check (false);

-- Rollback: drop table if exists public.cleanup_voids;
