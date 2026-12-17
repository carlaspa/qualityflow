-- =====================================================================
-- QUALITYFLOW · 0006 · Programación del worker (correos y Drive)
-- Aplicar cuando la app esté publicada. Antes, en el SQL Editor:
--   1. Database → Extensions: habilitar pg_net.
--   2. Guardar en Vault (lo hace la titular, porque es un secreto):
--        select vault.create_secret('https://TU-DOMINIO/api/jobs/run', 'qf_worker_url');
--        select vault.create_secret('EL_MISMO_VALOR_DE_CRON_SECRET', 'qf_cron_secret');
-- =====================================================================

select cron.schedule('qf-worker', '* * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'qf_worker_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'qf_cron_secret')
    ),
    body := '{}'::jsonb
  );
$$);
