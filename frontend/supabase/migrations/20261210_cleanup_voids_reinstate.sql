-- Reinstating a voided cleanup on appeal. Agreed rule: a cleanup can be voided only within
-- 7 days of its approval, and the appeal is decided inside the same 7 days.
-- The void row is kept, so the record shows both decisions and their reasons.
-- A cleanup is void while reinstated_at is null. One that was reinstated cannot be voided again.
-- Run BEFORE deploying the code, after 20261207_create_cleanup_voids.sql. Safe to run more than once.

alter table public.cleanup_voids
  add column if not exists reinstated_at timestamptz,
  add column if not exists reinstate_reason text,
  add column if not exists reinstated_by text;

alter table public.cleanup_voids drop constraint if exists cleanup_voids_reinstated_together;
alter table public.cleanup_voids add constraint cleanup_voids_reinstated_together check (
  (reinstated_at is null and reinstate_reason is null and reinstated_by is null)
  or (reinstated_at is not null and reinstate_reason <> '' and reinstated_by is not null)
);

comment on column public.cleanup_voids.reinstate_reason is 'Why the void was lifted on appeal.';
comment on column public.cleanup_voids.reinstated_by is 'Wallet of the verifier or admin who signed the reinstatement.';

-- Rollback:
-- alter table public.cleanup_voids drop constraint if exists cleanup_voids_reinstated_together;
-- alter table public.cleanup_voids drop column if exists reinstated_at,
--   drop column if exists reinstate_reason, drop column if exists reinstated_by;
