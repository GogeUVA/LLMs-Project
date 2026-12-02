-- Run only against an isolated, imported test database. All synthetic rows roll back.
\set ON_ERROR_STOP on
begin;
create temporary table bench_samples(scale int,scenario text,ms double precision);
create function pg_temp.sample_menu(scale int) returns void language plpgsql as $$
declare q jsonb; label text; started timestamptz; n int;
begin
 perform set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
 for label,q in select * from (values
 ('broad','{}'::jsonb),
 ('location-protein','{"location":"The Halal Shack","sort":"protein_desc","ranges":{"protein_g":{"min":25},"calories_kcal":{"max":900}}}'::jsonb),
 ('vegetarian','{"restrictions":["vegetarian"]}'::jsonb)
 ) t(label,q) loop
  perform public.search_menu(q,24);
  for n in 1..10 loop
   started:=clock_timestamp(); perform public.search_menu(q,24);
   insert into bench_samples values(scale,label,extract(epoch from clock_timestamp()-started)*1000);
  end loop;
 end loop;
end $$;
select pg_temp.sample_menu(1);
insert into public.dining_locations(id,name) select 'benchmark-'||n||'-'||id,name||' [synthetic '||n||']' from public.dining_locations cross join generate_series(1,99) n;
insert into public.menu_items(id,location_id,name) select 'benchmark-'||n||'-'||id,'benchmark-'||n||'-'||location_id,name from public.menu_items cross join generate_series(1,99) n;
create temporary table original_menu as select v.* from public.menu_variants v join public.menu_catalogue c using(import_id);
insert into public.menu_variants select (jsonb_populate_record(null::public.menu_variants,to_jsonb(v)||jsonb_build_object('id','benchmark-'||n||'-'||v.id,'item_id','benchmark-'||n||'-'||v.item_id,'location_id','benchmark-'||n||'-'||v.location_id,'location',v.location||' [synthetic '||n||']'))).* from original_menu v cross join generate_series(1,9) n;
analyze public.menu_variants;
select pg_temp.sample_menu(10);
insert into public.menu_variants select (jsonb_populate_record(null::public.menu_variants,to_jsonb(v)||jsonb_build_object('id','benchmark-'||n||'-'||v.id,'item_id','benchmark-'||n||'-'||v.item_id,'location_id','benchmark-'||n||'-'||v.location_id,'location',v.location||' [synthetic '||n||']'))).* from original_menu v cross join generate_series(10,99) n;
analyze public.menu_variants;
select pg_temp.sample_menu(100);
select jsonb_agg(to_jsonb(s)) from (select scale,scenario,count(*) as samples,round(percentile_cont(.5) within group(order by ms)::numeric,3) p50_ms,round(percentile_cont(.95) within group(order by ms)::numeric,3) p95_ms,round(percentile_cont(.99) within group(order by ms)::numeric,3) p99_ms from bench_samples group by scale,scenario order by scale,scenario)s;
explain(analyze,buffers) select id,protein_g,calories_kcal from public.menu_variants where import_id=(select import_id from public.menu_catalogue) and location_id=(select id from public.dining_locations where name='The Halal Shack') and kind='meal' and protein_g>=25 order by protein_g desc limit 24;
rollback;
