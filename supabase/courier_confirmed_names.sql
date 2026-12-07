begin;

do $block$
declare
  v_count integer;
begin
  -- Lock writes while checking all five mappings and applying them together.
  lock table public.profiles in share row exclusive mode;

  select count(*) into v_count
  from (values (1,'Alexander'),(2,'Anderson'),(3,'Erasmo'),(4,'Ricardo'),(5,'Federico')) as expected(numero,nombre)
  where (select count(*) from public.profiles p
    where p.role = 'courier'
      and (regexp_replace(lower(btrim(p.full_name)), '[[:space:]]+', '', 'g') = 'cadete' || expected.numero::text
        or lower(btrim(p.full_name)) = lower(expected.nombre))
  ) = 1;

  if v_count <> 5 then
    raise exception 'La correspondencia de cadetes no es única o está incompleta. No se cambió ningún nombre.';
  end if;

  update public.profiles p
    set full_name = expected.nombre
    from (values (1,'Alexander'),(2,'Anderson'),(3,'Erasmo'),(4,'Ricardo'),(5,'Federico')) as expected(numero,nombre)
    where p.role = 'courier'
      and regexp_replace(lower(btrim(p.full_name)), '[[:space:]]+', '', 'g') = 'cadete' || expected.numero::text;
end;
$block$;

commit;
