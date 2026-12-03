\set ON_ERROR_STOP on
begin;
do $$
declare active text; batch jsonb; first_result jsonb; row_before jsonb;
begin
 select import_id into active from public.menu_catalogue;
 select jsonb_build_object('import_id','atomic-fixture','source_name','synthetic','report',jsonb_build_object('accepted',1),
 'locations','[]'::jsonb,'items','[]'::jsonb,'variants',jsonb_build_array(to_jsonb(v)-'import_id'),
 'groups','[]'::jsonb,'options','[]'::jsonb) into batch from public.menu_variants v where import_id=active order by id limit 1;
 first_result:=public.import_menu_catalogue(batch);
 if first_result->>'status'<>'imported' then raise exception 'initial import failed'; end if;
 if public.import_menu_catalogue(batch)->>'status'<>'unchanged' then raise exception 'idempotence failed'; end if;
 begin
  perform public.import_menu_catalogue(batch||'{"source_name":"changed source"}');
  raise exception 'conflicting identity accepted';
 exception when invalid_parameter_value then null; end;
 begin
  perform public.import_menu_catalogue(batch||'{"import_id":"invalid-fixture","report":{"accepted":2}}');
  raise exception 'incorrect count accepted';
 exception when invalid_parameter_value then null; end;
 if exists(select 1 from public.menu_imports where id='invalid-fixture') then raise exception 'partial import retained'; end if;
 if (select import_id from public.menu_catalogue)<>'atomic-fixture' then raise exception 'failed import switched live pointer'; end if;
 select to_jsonb(v) into row_before from public.menu_variants v where import_id=active order by id limit 1;
 perform public.import_menu_catalogue(batch||'{"import_id":"second-version"}');
 if (select to_jsonb(v) from public.menu_variants v where import_id=active order by id limit 1) is distinct from row_before then raise exception 'historical version changed'; end if;
end $$;
rollback;
