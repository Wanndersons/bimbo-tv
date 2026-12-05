-- BIMBO TV: autorização administrativa usada pela função Netlify de publicação.
-- Baseada no esquema já consultado pelo front-end: administradores(id, ativo).
-- Revisar/aplicar primeiro em homologação; não altera registros existentes.

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.administradores a
    where a.id = (select auth.uid())
      and a.ativo is true
  );
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;
