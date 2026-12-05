-- BIMBO TV — habilita cadastro pendente sem iniciar a assinatura.
-- Faça backup e confira a tabela antes de executar em produção.
-- A validade só recebe uma data quando o administrador confirma o pagamento.
alter table public.clientes
  alter column validade drop not null;

-- Verificação pós-migração:
select column_name, is_nullable, data_type
from information_schema.columns
where table_schema = 'public'
  and table_name = 'clientes'
  and column_name in ('auth_user_id','nome','whatsapp','status','validade','limite_dispositivos','playlist_token')
order by column_name;
