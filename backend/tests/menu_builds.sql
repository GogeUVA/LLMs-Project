\set ON_ERROR_STOP on
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $$declare data jsonb;
begin
 data:=public.menu_build_data();
 if jsonb_array_length(data->'bases')<5 or jsonb_array_length(data->'groups')!=2 then raise exception 'component rules not imported';end if;
 if exists(select 1 from jsonb_array_elements(data->'bases') b where b->>'kind'!='base') then raise exception 'complete meal reused as base';end if;
 if not exists(select 1 from jsonb_array_elements(data->'groups') g where (g->>'minimum')::int=5 and (g->>'maximum')::int=5) then raise exception 'source count rules lost';end if;
end $$;
rollback;
