-- BIMBO ADS: campanhas administradas exclusivamente pelo proprietário/Bimbo.
-- Aplicar no projeto Supabase correto antes de publicar a versão WEB.
create table if not exists public.bimbo_anuncios (
  id uuid primary key default gen_random_uuid(),
  nome text not null,
  anunciante text,
  arquivo_path text not null,
  arquivo_url text not null,
  duracao_segundos integer check (duracao_segundos is null or duracao_segundos > 0),
  categoria text not null default 'ao_vivo' check (categoria in ('ao_vivo','filmes','series','todas')),
  posicao text not null default 'intervalo' check (posicao in ('antes','intervalo','depois')),
  intervalo_minutos integer not null default 15 check (intervalo_minutos between 1 and 240),
  inicio_em timestamptz,
  fim_em timestamptz,
  ativo boolean not null default false,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  constraint bimbo_ads_periodo_valido check (inicio_em is null or fim_em is null or fim_em > inicio_em)
);

alter table public.bimbo_anuncios add column if not exists anunciante text;
alter table public.bimbo_anuncios add column if not exists duracao_segundos integer;
alter table public.bimbo_anuncios add column if not exists categoria text not null default 'ao_vivo';
alter table public.bimbo_anuncios add column if not exists posicao text not null default 'intervalo';
alter table public.bimbo_anuncios add column if not exists intervalo_minutos integer not null default 15;
alter table public.bimbo_anuncios add column if not exists inicio_em timestamptz;
alter table public.bimbo_anuncios add column if not exists fim_em timestamptz;
alter table public.bimbo_anuncios add column if not exists atualizado_em timestamptz not null default now();

create index if not exists bimbo_anuncios_ativos_categoria_idx on public.bimbo_anuncios (ativo, categoria, criado_em desc);
alter table public.bimbo_anuncios enable row level security;

-- Administração: somente contas reconhecidas por public.is_admin().
drop policy if exists "bimbo_ads_admin_all" on public.bimbo_anuncios;
create policy "bimbo_ads_admin_all" on public.bimbo_anuncios
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Reprodução pública: somente metadados de campanhas ativas; arquivos são servidos pelo bucket.
drop policy if exists "bimbo_ads_read_active" on public.bimbo_anuncios;
create policy "bimbo_ads_read_active" on public.bimbo_anuncios
  for select to anon, authenticated using (
    ativo = true and (inicio_em is null or inicio_em <= now()) and (fim_em is null or fim_em > now())
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bimbo-anuncios','bimbo-anuncios',true,104857600,array['video/mp4','video/webm'])
on conflict (id) do update set public = true, file_size_limit = 104857600, allowed_mime_types = array['video/mp4','video/webm'];

drop policy if exists "bimbo_ads_admin_upload" on storage.objects;
create policy "bimbo_ads_admin_upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'bimbo-anuncios' and public.is_admin());
drop policy if exists "bimbo_ads_admin_update" on storage.objects;
create policy "bimbo_ads_admin_update" on storage.objects for update to authenticated
  using (bucket_id = 'bimbo-anuncios' and public.is_admin())
  with check (bucket_id = 'bimbo-anuncios' and public.is_admin());
drop policy if exists "bimbo_ads_admin_delete" on storage.objects;
create policy "bimbo_ads_admin_delete" on storage.objects for delete to authenticated
  using (bucket_id = 'bimbo-anuncios' and public.is_admin());
drop policy if exists "bimbo_ads_public_read" on storage.objects;
create policy "bimbo_ads_public_read" on storage.objects for select to anon, authenticated
  using (bucket_id = 'bimbo-anuncios');
