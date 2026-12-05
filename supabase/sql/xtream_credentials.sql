-- Execute somente se ainda não executou esta alteração.
-- Não apaga clientes, assinaturas nem canais existentes.
alter table public.clientes
  add column if not exists xtream_username text,
  add column if not exists xtream_password_hash text;

create unique index if not exists clientes_xtream_username_unique
  on public.clientes (xtream_username)
  where xtream_username is not null;
