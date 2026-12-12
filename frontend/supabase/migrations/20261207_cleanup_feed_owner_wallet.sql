-- Who stands behind a cleanup, read from the chain by the feed sync.
-- Run BEFORE deploying the code that writes these columns, then POST /api/impact/sync.
-- `submitter` already holds the onchain submitter (an ordinary wallet or a Safe).
-- RLS is unchanged: cleanup_feed is public read, writes go through the service role.

alter table public.cleanup_feed
  add column if not exists submitter_kind text
    check (submitter_kind in ('eoa', 'safe')),
  add column if not exists owner_wallet text,
  add column if not exists approval_tx_hash text;

comment on column public.cleanup_feed.submitter_kind is
  'What the onchain submitter is: eoa or safe. Null when unknown.';
comment on column public.cleanup_feed.owner_wallet is
  'Ordinary wallet behind the submitter, read onchain. Null when unknown or shared.';
comment on column public.cleanup_feed.approval_tx_hash is
  'Transaction that emitted SubmissionApproved for this cleanup. Null when unknown.';

-- Rollback:
-- alter table public.cleanup_feed
--   drop column if exists submitter_kind,
--   drop column if exists owner_wallet,
--   drop column if exists approval_tx_hash;
