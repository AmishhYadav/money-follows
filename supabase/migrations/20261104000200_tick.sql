-- Every minute: ask the `api` Edge Function to send any notifications that are due.
-- The shared secret comes from Vault (created in the server migration) and is checked by the
-- function in the `x-mf-cron` header. Re-running this migration replaces the job.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'mf-tick') then
    perform cron.unschedule('mf-tick');
  end if;
end $$;

select cron.schedule(
  'mf-tick',
  '* * * * *',
  $$
  select net.http_post(
    url := 'https://otlwlmrwgirdujntscjk.supabase.co/functions/v1/api/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-mf-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'mf_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  );
  $$
);
