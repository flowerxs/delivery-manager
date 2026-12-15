-- Compatibility repair for the previously supplied installer. Changes formatting only.
begin;
do $fix$
declare
 code text;
 matches integer;
 pattern text:='select[[:space:]]+id[[:space:]]*,[[:space:]]*closed_at[[:space:]]+into[[:space:]]+v_last_closure[[:space:]]*,[[:space:]]*v_closed_at[[:space:]]+from[[:space:]]+public[.]operating_shift_closures[[:space:]]+order[[:space:]]+by[[:space:]]+closed_at[[:space:]]+desc[[:space:]]*,[[:space:]]*id[[:space:]]+desc[[:space:]]+limit[[:space:]]+1[[:space:]]*;';
 normalized text:='select id, closed_at into v_last_closure, v_closed_at from public.operating_shift_closures order by closed_at desc, id desc limit 1;';
begin
 if to_regprocedure('public.import_delysoft_orders(jsonb,text,timestamptz,uuid)') is null then
  raise exception 'No se encontró el importador. No se cambió nada.';
 end if;
 code:=pg_get_functiondef('public.import_delysoft_orders(jsonb,text,timestamptz,uuid)'::regprocedure);
 select count(*) into matches from regexp_matches(code,pattern,'gi');
 if matches<>1 then
  raise exception 'El importador no coincide con el revisado. No se cambió nada.';
 end if;
 execute regexp_replace(code,pattern,normalized,'i');
end;
$fix$;
commit;
