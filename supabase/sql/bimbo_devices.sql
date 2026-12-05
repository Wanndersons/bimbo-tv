-- BIMBO TV | Cadastro e autorização de aparelhos por cliente
-- Execute uma única vez no SQL Editor do projeto Supabase.
create table if not exists public.bimbo_devices (
 id uuid primary key default gen_random_uuid(),
 cliente_auth_user_id uuid not null references auth.users(id) on delete cascade,
 device_id text not null,
 nome text not null default 'Smart TV / Navegador',
 mac_address text,
 status text not null default 'ativo' check (status in ('ativo','bloqueado')),
 created_at timestamptz not null default now(),
 last_seen_at timestamptz not null default now(),
 unique (cliente_auth_user_id, device_id)
);
create index if not exists bimbo_devices_cliente_idx on public.bimbo_devices(cliente_auth_user_id);
create index if not exists bimbo_devices_status_idx on public.bimbo_devices(status);
alter table public.bimbo_devices enable row level security;
revoke all on public.bimbo_devices from anon, authenticated;
-- A Edge Function usa service_role no servidor; nenhuma chave privilegiada vai ao navegador.
