-- ATENÇÃO: não é uma migração e não deve ser executado na produção antes da etapa 5,
-- da homologação e da autorização explícita para implantação.
-- Executar como proprietário no SQL Editor do ambiente de homologação após as migrações.
-- Requer a extensão pg_cron habilitada no Supabase (Database > Extensions / Cron).
-- Nome estável: uma chamada a cron.schedule com o mesmo nome substitui o agendamento.
select cron.schedule(
    'controle-financeiro-vencimentos',
    '* * * * *',
    $$select public.processar_vencimentos(100);$$
);

-- Acompanhar job e execuções por cron.job e cron.job_run_details, via SQL Editor.
-- Verificar se o lote de 100 por minuto é suficiente antes de liberar comercialmente.
-- Para desagendar: select cron.unschedule('controle-financeiro-vencimentos');
