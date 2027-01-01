-- Phase 1 security hardening. Safe to run more than once. No rows are changed.

-- Trigger functions are never meant to be called through the API (/rest/v1/rpc/...). Triggers keep working without EXECUTE.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.set_updated_at() from public, anon, authenticated;
alter function public.set_updated_at() set search_path = '';

-- A paper position must belong to one of the user's own strategies, like every other child table.
drop policy if exists "Users can create their paper positions" on public.paper_positions;
create policy "Users can create their paper positions" on public.paper_positions for insert to authenticated
  with check ((select auth.uid()) = user_id and exists (select 1 from public.strategies s where s.id = strategy_id and s.user_id = (select auth.uid())));
drop policy if exists "Users can update their paper positions" on public.paper_positions;
create policy "Users can update their paper positions" on public.paper_positions for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id and exists (select 1 from public.strategies s where s.id = strategy_id and s.user_id = (select auth.uid())));
