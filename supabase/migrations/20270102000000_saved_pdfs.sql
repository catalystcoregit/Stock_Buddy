-- Saved PDFs: a document is stored on its own, without a strategy, and can be backtested directly.
-- Additive: no existing row or access rule is changed, and the previous version of the site keeps working with it. Run once.
create table if not exists public.saved_pdfs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  category text not null default 'Hybrid' check (category in ('Value','Growth','Quality','Technical','Hybrid','Momentum','Mean Reversion')),
  description text not null default '',
  filename text not null,
  storage_path text,                  -- storage object path: <user_id>/<saved_pdf_id>/<file>, in the strategy-pdfs bucket
  pdf_size_bytes integer check (pdf_size_bytes is null or pdf_size_bytes >= 0),
  page_count integer,
  compiled jsonb,                     -- the trading logic, read from the stored file on the first backtest and kept for the next ones
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists saved_pdfs_user_idx on public.saved_pdfs(user_id, created_at desc);
create or replace trigger saved_pdfs_updated before update on public.saved_pdfs for each row execute function public.set_updated_at();

alter table public.saved_pdfs enable row level security;
create policy "saved_pdfs_all_own" on public.saved_pdfs for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.saved_pdfs from anon, authenticated;
grant select, insert, update, delete on public.saved_pdfs to authenticated;
grant all on public.saved_pdfs to service_role;

-- A backtest belongs to a strategy or to a saved PDF, never to both or neither.
alter table public.backtest_jobs add column if not exists pdf_id uuid references public.saved_pdfs(id) on delete cascade;
alter table public.backtest_jobs alter column strategy_id drop not null;
alter table public.backtest_jobs add constraint backtest_jobs_one_source check (num_nonnulls(strategy_id, pdf_id) = 1);
create index if not exists backtest_jobs_pdf_idx on public.backtest_jobs(pdf_id);

-- Stands next to "jobs_all_own", which keeps covering backtests of strategies.
create policy "jobs_pdf_own" on public.backtest_jobs for all to authenticated
  using (user_id = (select auth.uid()) and pdf_id is not null)
  with check (user_id = (select auth.uid()) and exists (select 1 from public.saved_pdfs p where p.id = pdf_id and p.user_id = (select auth.uid())));
