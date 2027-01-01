-- User isolation test. LOCAL, THROWAWAY DATABASES ONLY: see run_isolation.sh. Never run this on the live project.
\set ON_ERROR_STOP on
insert into auth.users(id, email) values ('00000000-0000-4000-8000-00000000000a', 'a@example.test'), ('00000000-0000-4000-8000-00000000000b', 'b@example.test');
insert into public.stocks(id, symbol, exchange) values ('00000000-0000-4000-8000-0000000000c1', 'TCS', 'NSE');
create table public.qa(name text, got text, want text);
grant insert, select on public.qa to authenticated, anon;
do $$ begin if (select count(*) from public.profiles) <> 2 then raise exception 'sign-up trigger did not create profiles'; end if; end $$;

-- User B owns one of everything.
set role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000000b', false);
insert into public.strategies(id, user_id, name) values ('00000000-0000-4000-8000-0000000000b1', auth.uid(), 'B strategy');
insert into public.extracted_rules(strategy_id, user_id, rule_type, metric, operator, original_text) values ('00000000-0000-4000-8000-0000000000b1', auth.uid(), 'entry', 'rsi', '<', 'x');
insert into public.backtest_jobs(id, user_id, strategy_id, stock_id, start_date, end_date, params)
  values ('00000000-0000-4000-8000-0000000000b3', auth.uid(), '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000c1', '2024-01-01', '2024-12-31', '{}');
insert into public.backtest_trades(job_id, user_id, trade_no, entry_date, exit_date, entry_price, exit_price, quantity, pnl, return_pct, outcome, hold_days)
  values ('00000000-0000-4000-8000-0000000000b3', auth.uid(), 1, '2024-01-02', '2024-01-03', 1, 2, 1, 1, 1, 'Target Hit', 1);
insert into public.backtest_results(job_id, user_id, total_trades, winning_trades, losing_trades, win_rate, loss_rate, target_hit_rate, stop_hit_rate, net_pnl, avg_profit, avg_loss, max_drawdown, max_drawdown_pct, risk_reward, metrics)
  values ('00000000-0000-4000-8000-0000000000b3', auth.uid(), 1, 1, 0, 100, 0, 100, 0, 1, 1, 0, 0, 0, 0, '{}');
insert into storage.objects(bucket_id, name) values ('strategy-pdfs', auth.uid() || '/s/b.pdf');
insert into public.saved_pdfs(id, user_id, title, filename) values ('00000000-0000-4000-8000-0000000000b5', auth.uid(), 'B pdf', 'b.pdf');
insert into public.backtest_jobs(user_id, pdf_id, stock_id, start_date, end_date, params)
  values (auth.uid(), '00000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-0000000000c1', '2024-01-01', '2024-12-31', '{}');
do $$ begin
  insert into public.backtest_jobs(user_id, strategy_id, pdf_id, stock_id, start_date, end_date, params)
    values (auth.uid(), '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-0000000000c1', '2024-01-01', '2024-12-31', '{}');
  insert into public.qa values ('a backtest with two sources', 'allowed', 'blocked');
exception when check_violation then insert into public.qa values ('a backtest with two sources', 'blocked', 'blocked'); end $$;

do $$ declare t text; n int; begin
  foreach t in array array['strategies','extracted_rules','backtest_jobs','backtest_trades','backtest_results','saved_pdfs'] loop
    execute format('select count(*) from public.%I', t) into n; insert into public.qa values ('B reads own ' || t, n, case t when 'backtest_jobs' then 2 else 1 end);
  end loop;
end $$;

-- User A must not see, change, delete or attach anything to B's data.
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000000a', false);
do $$ declare t text; n int; s text; begin
  foreach t in array array['public.strategies','public.extracted_rules','public.backtest_jobs','public.backtest_trades','public.backtest_results','public.saved_pdfs','storage.objects'] loop
    execute format('select count(*) from %s', t) into n; insert into public.qa values ('A reads B ' || t, n, 0);
    if t like 'public.%' then execute format('update %s set user_id = user_id', t); get diagnostics n = row_count; insert into public.qa values ('A edits B ' || t, n, 0); end if;
    execute format('delete from %s', t); get diagnostics n = row_count; insert into public.qa values ('A deletes B ' || t, n, 0);
  end loop;
  select count(*) into n from public.profiles; insert into public.qa values ('A reads only own profile', n, 1);
  foreach s in array array[
    $q$insert into public.strategies(user_id, name) values ('00000000-0000-4000-8000-00000000000b', 'forged')$q$,
    $q$insert into public.extracted_rules(strategy_id, user_id, rule_type, metric, operator, original_text) values ('00000000-0000-4000-8000-0000000000b1', auth.uid(), 'entry', 'rsi', '<', 'x')$q$,
    $q$insert into public.backtest_jobs(user_id, strategy_id, stock_id, start_date, end_date, params) values (auth.uid(), '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000c1', '2024-01-01', '2024-12-31', '{}')$q$,
    $q$insert into public.saved_pdfs(user_id, title, filename) values ('00000000-0000-4000-8000-00000000000b', 'forged', 'x.pdf')$q$,
    $q$insert into public.backtest_jobs(user_id, pdf_id, stock_id, start_date, end_date, params) values (auth.uid(), '00000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-0000000000c1', '2024-01-01', '2024-12-31', '{}')$q$,
    $q$insert into public.paper_positions(user_id, strategy_id, stock_id, entry_date, entry_price, quantity, last_price) values (auth.uid(), '00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000c1', '2024-01-01', 1, 1, 1)$q$,
    $q$insert into storage.objects(bucket_id, name) values ('strategy-pdfs', '00000000-0000-4000-8000-00000000000b/s/forged.pdf')$q$,
    $q$insert into public.stocks(symbol, exchange) values ('FAKE', 'NSE')$q$
  ] loop
    begin execute s; insert into public.qa values ('blocked: ' || left(s, 50), 'allowed', 'blocked');
    exception when insufficient_privilege then insert into public.qa values ('blocked: ' || left(s, 50), 'blocked', 'blocked'); end;
  end loop;
end $$;

-- Signed out.
set role anon;
do $$ declare t text; begin
  foreach t in array array['strategies','extracted_rules','backtest_jobs','backtest_trades','backtest_results','saved_pdfs','profiles','stocks'] loop
    begin execute format('select count(*) from public.%I', t); insert into public.qa values ('signed out reads ' || t, 'allowed', 'blocked');
    exception when insufficient_privilege then insert into public.qa values ('signed out reads ' || t, 'blocked', 'blocked'); end;
  end loop;
end $$;
reset role;
insert into public.qa select r || ' calls ' || f, case when has_function_privilege(r, 'public.' || f || '()', 'execute') then 'allowed' else 'blocked' end, 'blocked'
  from unnest(array['anon','authenticated']) r, unnest(array['handle_new_user','set_updated_at']) f;
select case when got = want then 'PASS' else 'FAIL' end as result, name, got, want from public.qa order by 1, 2;
do $$ begin if exists (select 1 from public.qa where got <> want) then raise exception 'isolation test failed'; end if; end $$;
