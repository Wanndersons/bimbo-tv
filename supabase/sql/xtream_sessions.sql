-- BIMBO TV: controle de sessões simultâneas (aproximado por IP + User-Agent).
-- Não altera nem apaga clientes ou canais existentes.
create table if not exists public.xtream_sessions (
  id bigserial primary key,
  cliente_auth_user_id uuid not null,
  session_key text not null,
  last_seen_at timestamptz not null default now(),
  unique (cliente_auth_user_id, session_key)
);
create index if not exists xtream_sessions_last_seen_idx
  on public.xtream_sessions (last_seen_at);

create or replace function public.xtream_touch_session(
  p_cliente_auth_user_id uuid,
  p_session_key text,
  p_max_sessions integer,
  p_ttl_seconds integer default 240
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_limit integer := greatest(1, least(coalesce(p_max_sessions, 1), 20));
  v_ttl integer := greatest(60, least(coalesce(p_ttl_seconds, 240), 3600));
begin
  perform pg_advisory_xact_lock(hashtext(p_cliente_auth_user_id::text));
  delete from public.xtream_sessions
    where last_seen_at < now() - make_interval(secs => v_ttl);

  update public.xtream_sessions
    set last_seen_at = now()
    where cliente_auth_user_id = p_cliente_auth_user_id
      and session_key = p_session_key;

  if not found then
    select count(*) into v_count
      from public.xtream_sessions
      where cliente_auth_user_id = p_cliente_auth_user_id
        and last_seen_at >= now() - make_interval(secs => v_ttl);
    if v_count >= v_limit then
      return false;
    end if;
    insert into public.xtream_sessions (cliente_auth_user_id, session_key, last_seen_at)
      values (p_cliente_auth_user_id, p_session_key, now());
  end if;
  return true;
end;
$$;

revoke all on function public.xtream_touch_session(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.xtream_touch_session(uuid, text, integer, integer) to service_role;
revoke all on public.xtream_sessions from public, anon, authenticated;
grant select, insert, update, delete on public.xtream_sessions to service_role;

-- Limpeza opcional periódica: delete from public.xtream_sessions where last_seen_at < now() - interval '1 hour';
