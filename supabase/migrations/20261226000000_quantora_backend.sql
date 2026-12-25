-- Lets strategies use the Momentum and Mean Reversion categories, and lets .docx and .txt files be stored next to PDFs.
-- Safe to run more than once. No existing rows are changed.
alter table public.strategies drop constraint if exists strategies_category_check;
alter table public.strategies add constraint strategies_category_check
  check (category in ('Value','Growth','Quality','Technical','Hybrid','Momentum','Mean Reversion'));

update storage.buckets
set allowed_mime_types = array['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain']
where id = 'strategy-pdfs';

-- Backtest status values are uppercase, as already used by the live project (0001_init.sql created them in lowercase).
alter table public.backtest_jobs drop constraint if exists backtest_jobs_status_check;
update public.backtest_jobs set status = upper(status) where status <> upper(status);
alter table public.backtest_jobs alter column status set default 'RUNNING';
alter table public.backtest_jobs add constraint backtest_jobs_status_check
  check (status in ('QUEUED','RUNNING','COMPLETED','FAILED','CANCELLED'));
