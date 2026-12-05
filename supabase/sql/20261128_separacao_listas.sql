-- BIMBO TV — listas individuais por cliente (migração aditiva e sem cópia em massa)
-- Pré-requisito: clientes.id e m3u_canais.id devem ser UUID.
-- Faça backup e confira os tipos antes de executar. Não apaga dados existentes.
create extension if not exists pgcrypto;

create table if not exists public.cliente_m3u_canais (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  canal_id uuid not null references public.m3u_canais(id) on delete cascade,
  criado_em timestamptz not null default now(),
  unique (cliente_id, canal_id)
);
create index if not exists cliente_m3u_canais_cliente_idx on public.cliente_m3u_canais(cliente_id);
alter table public.cliente_m3u_canais enable row level security;
revoke all on public.cliente_m3u_canais from anon, authenticated;

-- Catálogo particular do administrador. O acesso é somente pela Edge Function autenticada.
create table if not exists public.m3u_admin_privada (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  categoria text not null default 'Geral',
  url text not null,
  logo text,
  criado_em timestamptz not null default now()
);
alter table public.m3u_admin_privada enable row level security;
revoke all on public.m3u_admin_privada from anon, authenticated;

-- Substituição atômica: se qualquer canal for inválido, a lista anterior não é apagada.
create or replace function public.admin_substituir_lista_cliente(p_cliente_id uuid, p_items jsonb)
returns integer language plpgsql security definer set search_path = public as $$
declare
  item jsonb;
  canal_id uuid;
  total integer := 0;
  nome text;
  categoria text;
  stream text;
  logo text;
begin
  if not exists (select 1 from public.clientes where id = p_cliente_id) then
    raise exception 'Cliente não encontrado';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 10000 then
    raise exception 'Lista inválida: limite de 10000 canais';
  end if;

  create temporary table if not exists tmp_bimbo_ids (canal_id uuid primary key) on commit drop;
  truncate tmp_bimbo_ids;

  -- Resolve/cria o catálogo antes de substituir os vínculos. Qualquer erro reverte a transação.
  for item in select value from jsonb_array_elements(p_items) loop
    nome := left(trim(coalesce(item->>'nome','')),120);
    categoria := left(trim(coalesce(item->>'categoria','Geral')),80);
    stream := trim(coalesce(item->>'url',''));
    logo := nullif(trim(coalesce(item->>'logo','')),'');
    if nome = '' or stream !~* '^https?://' then
      raise exception 'Canal com nome ou URL inválida';
    end if;
    canal_id := null;
    select mc.id into canal_id from public.m3u_canais mc where mc.url = stream limit 1;
    if canal_id is null then
      insert into public.m3u_canais(nome,categoria,url,logo)
      values(nome,categoria,stream,logo) returning id into canal_id;
    end if;
    insert into tmp_bimbo_ids(canal_id) values(canal_id) on conflict do nothing;
  end loop;

  delete from public.cliente_m3u_canais where cliente_id = p_cliente_id;
  insert into public.cliente_m3u_canais(cliente_id,canal_id)
    select p_cliente_id, ids.canal_id from tmp_bimbo_ids ids;
  select count(*) into total from tmp_bimbo_ids;
  return total;
end; $$;
revoke all on function public.admin_substituir_lista_cliente(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.admin_substituir_lista_cliente(uuid,jsonb) to service_role;
