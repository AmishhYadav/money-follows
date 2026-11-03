-- Server plumbing: scheduler extensions, Vault-backed secrets only the Edge Function
-- (service role) can read, and housekeeping jobs. Secrets are generated in-database or in
-- the function, so they never leave the server. The per-minute `tick` schedule is added in a
-- later migration, once the `api` function is deployed.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

create or replace function public.mf_secret(secret_name text)
returns text language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = secret_name limit 1;
$$;

-- Store a value only if the name is free; always return what is stored.
create or replace function public.mf_secret_init(secret_name text, secret_value text)
returns text language plpgsql security definer set search_path = '' as $$
declare stored text;
begin
  select decrypted_secret into stored from vault.decrypted_secrets where name = secret_name limit 1;
  if stored is not null then
    return stored;
  end if;
  begin
    perform vault.create_secret(secret_value, secret_name);
  exception when unique_violation then
    null;
  end;
  select decrypted_secret into stored from vault.decrypted_secrets where name = secret_name limit 1;
  return stored;
end $$;

revoke all on function public.mf_secret(text) from public, anon, authenticated;
revoke all on function public.mf_secret_init(text, text) from public, anon, authenticated;
grant execute on function public.mf_secret(text) to service_role;
grant execute on function public.mf_secret_init(text, text) to service_role;

-- Shared secret the scheduler sends to the `tick` route.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'mf_cron_secret')
where not exists (select 1 from vault.secrets where name = 'mf_cron_secret');

-- Soft-deleted rows stay 30 days (Undo, Recently deleted), then go for good.
create or replace function private.purge_tombstones()
returns void language plpgsql security definer set search_path = '' as $$
declare t text;
begin
  foreach t in array array[
    'transaction_lines', 'shares', 'attachments', 'goal_moves', 'budget_overrides', 'group_members',
    'settlements', 'transactions', 'templates', 'rules', 'insights', 'share_links', 'budgets',
    'recurrings', 'loans', 'goals', 'payees', 'groups', 'people', 'categories', 'accounts',
    'payment_modes', 'net_worth_snapshots'
  ]
  loop
    execute format('delete from public.%I where deleted_at < now() - interval ''30 days''', t);
  end loop;
end $$;

select cron.schedule('mf-purge-tombstones', '23 3 * * *', $$ select private.purge_tombstones() $$);
select cron.schedule(
  'mf-prune-notification-log',
  '17 3 * * *',
  $$ delete from public.notification_log where sent_at < now() - interval '45 days' $$
);
