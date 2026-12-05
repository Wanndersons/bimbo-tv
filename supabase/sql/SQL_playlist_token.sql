-- BIMBO TV | Token individual para playlist M3U
-- Execute no SQL Editor do projeto Supabase ifhmnznfdfupimlrbfid.
create extension if not exists pgcrypto;

alter table public.clientes
  add column if not exists playlist_token text;

update public.clientes
set playlist_token = encode(gen_random_bytes(24), 'hex')
where playlist_token is null or playlist_token = '';

create unique index if not exists clientes_playlist_token_uidx
  on public.clientes (playlist_token);

alter table public.clientes
  alter column playlist_token set default encode(gen_random_bytes(24), 'hex');

-- Confirme que cada cliente recebeu um token:
select nome, status, validade,
       case when playlist_token is not null then 'TOKEN GERADO' else 'SEM TOKEN' end as token_status
from public.clientes
order by criado_em desc;
