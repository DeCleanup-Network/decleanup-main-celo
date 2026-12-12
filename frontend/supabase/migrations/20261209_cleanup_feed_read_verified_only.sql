-- Public (anon/authenticated) reads of cleanup_feed only see approved rows.
-- Unapproved rows (verified_at is null) stay in the table: the sync keeps owner
-- metadata there until approval. Server code reads with the service role, which
-- bypasses RLS and still sees every row. Safe to run more than once.

alter table public.cleanup_feed enable row level security;

drop policy if exists "cleanup_feed_read_all" on public.cleanup_feed;
drop policy if exists "cleanup_feed_read_verified" on public.cleanup_feed;
create policy "cleanup_feed_read_verified"
on public.cleanup_feed
for select
to anon, authenticated
using (verified_at is not null);
