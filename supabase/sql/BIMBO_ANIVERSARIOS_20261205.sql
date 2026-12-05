-- BIMBO TV / BIMBO ALERTA — cadastro de aniversário e homenagem pública opcional.
-- Aplicar no projeto Supabase correto após backup.
-- A data de nascimento é dado pessoal: somente a homenagem autorizada retorna nome.

alter table public.clientes
  add column if not exists data_nascimento date,
  add column if not exists aniversario_tv_autorizado boolean not null default false;

create index if not exists clientes_aniversario_dia_idx
  on public.clientes (extract(month from data_nascimento), extract(day from data_nascimento))
  where aniversario_tv_autorizado = true and data_nascimento is not null;

-- Retorna apenas o nome e um texto de homenagem; nunca expõe WhatsApp ou data completa.
create or replace function public.bimbo_aniversariantes_hoje()
returns table (nome text, mensagem text)
language sql
stable
security definer
set search_path = public
as $$
  select c.nome,
         'Feliz aniversário, ' || c.nome || '! Uma homenagem especial da BIMBO TV.'
  from public.clientes c
  where c.aniversario_tv_autorizado = true
    and c.data_nascimento is not null
    and extract(month from c.data_nascimento) = extract(month from (now() at time zone 'America/Sao_Paulo'))
    and extract(day from c.data_nascimento) = extract(day from (now() at time zone 'America/Sao_Paulo'))
    and coalesce(c.status, '') = 'ativo'
  order by c.nome;
$$;

revoke all on function public.bimbo_aniversariantes_hoje() from public;
grant execute on function public.bimbo_aniversariantes_hoje() to anon, authenticated;

-- Conferência das colunas adicionadas.
select column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'clientes'
  and column_name in ('data_nascimento','aniversario_tv_autorizado')
order by column_name;
