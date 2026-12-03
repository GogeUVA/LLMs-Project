begin;
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;

create table public.menu_imports (
 id text primary key, source_name text not null,
 payload_hash text not null, report jsonb not null,
 created_at timestamptz not null default now()
);
create table public.dining_locations (
 id text primary key, name text not null unique,
 aliases text[] not null default '{}', available boolean not null default true,
 meal_exchange_status text not null default 'unknown' check(meal_exchange_status in ('unknown','eligible','ineligible'))
);
create table public.menu_items (
 id text primary key, location_id text not null references public.dining_locations(id),
 name text not null, unique(id,location_id), unique(location_id,name)
);
create index menu_items_location on public.menu_items(location_id);
create table public.menu_variants (
 import_id text not null references public.menu_imports(id), id text not null,
 item_id text not null, location_id text not null,
 location text not null, item_name text not null, variant text not null default '',
 row_type text not null, serving_description text not null,
 kind text not null check(kind in ('meal','base','component','side','beverage','snack')),
 category text not null, total_basis text not null check(total_basis in ('complete','base','component','additive')),
 calories_kcal numeric, protein_g numeric, carbs_g numeric, fat_g numeric,
 saturated_fat_g numeric, fiber_g numeric, sugars_g numeric, sodium_mg numeric,
 nutrition_status text not null check(nutrition_status in ('documented','unverified','estimated')),
 meal_exchange_status text not null check(meal_exchange_status in ('unknown','eligible','ineligible')),
 ingredients jsonb, allergens jsonb, allergen_complete boolean not null default false,
 dietary jsonb not null default '{}', metadata_source text,
 quality_warnings text[] not null default '{}', source_row integer,
 original jsonb not null, legacy_record jsonb,
 primary key(import_id,id),
 foreign key(item_id,location_id) references public.menu_items(id,location_id),
 check(least(calories_kcal,protein_g,carbs_g,fat_g,saturated_fat_g,fiber_g,sugars_g,sodium_mg)>=0),
 check(greatest(calories_kcal,protein_g,carbs_g,fat_g,saturated_fat_g,fiber_g,sugars_g,sodium_mg)<=1000000000),
 check(ingredients is null or jsonb_typeof(ingredients)='array'),
 check(allergens is null or jsonb_typeof(allergens)='array'),
 check(jsonb_typeof(dietary)='object')
);
create index menu_variants_item on public.menu_variants(item_id,location_id);
create index menu_variants_location_protein on public.menu_variants(import_id,location_id,protein_g desc) where kind='meal';
create index menu_variants_calories on public.menu_variants(import_id,calories_kcal) where kind='meal';
create index menu_variants_names on public.menu_variants using gin(lower(item_name||' '||variant) extensions.gin_trgm_ops);
create table public.menu_catalogue (
 singleton boolean primary key default true check(singleton),
 import_id text not null references public.menu_imports(id)
);
-- Rules describe only supported additive configurations; complete variants never
-- receive implicit components. Historical diary snapshots have no mutable menu FK.
create table public.menu_component_groups (
 import_id text not null references public.menu_imports(id), id text not null,
 location_id text not null references public.dining_locations(id),
 name text not null, minimum integer not null check(minimum>=0),
 maximum integer not null check(maximum>=minimum and maximum<=10),
 source_url text not null, primary key(import_id,id)
);
create table public.menu_component_options (
 group_id text not null,
 import_id text not null, variant_id text not null,
 quantity numeric not null default 1 check(quantity>0 and quantity<=100),
 primary key(group_id,import_id,variant_id),
 foreign key(import_id,group_id) references public.menu_component_groups(import_id,id),
 foreign key(import_id,variant_id) references public.menu_variants(import_id,id)
);
create index menu_component_options_variant on public.menu_component_options(import_id,variant_id);

create function public.import_menu_catalogue(p_batch jsonb)
returns jsonb language plpgsql set search_path='' as $$
declare imported integer; previous_hash text;
begin
 if coalesce(jsonb_array_length(p_batch->'variants'),0)=0 or length(p_batch->>'import_id')>100 then
  raise invalid_parameter_value using message='A nonempty menu import is required.';
 end if;
 perform pg_advisory_xact_lock(440056);
 select payload_hash into previous_hash from public.menu_imports where id=p_batch->>'import_id';
 if found then
  if previous_hash<>md5(p_batch::text) then raise invalid_parameter_value using message='Import identity conflict.'; end if;
  return jsonb_build_object('status','unchanged','import_id',p_batch->>'import_id');
 end if;
 insert into public.menu_imports(id,source_name,payload_hash,report)
 values(p_batch->>'import_id',p_batch->>'source_name',md5(p_batch::text),p_batch->'report');
 insert into public.dining_locations(id,name,aliases)
 select id,name,coalesce(aliases,'{}') from jsonb_to_recordset(p_batch->'locations') as x(id text,name text,aliases text[])
 on conflict(id) do nothing;
 insert into public.menu_items(id,location_id,name)
 select id,location_id,name from jsonb_to_recordset(p_batch->'items') as x(id text,location_id text,name text)
 on conflict(id) do nothing;
 insert into public.menu_variants
 select (jsonb_populate_record(null::public.menu_variants,
   jsonb_build_object('variant','','allergen_complete',false,'dietary','{}'::jsonb,'quality_warnings','[]'::jsonb)
   ||v||jsonb_build_object('import_id',p_batch->>'import_id'))).*
 from jsonb_array_elements(p_batch->'variants') as v;
 get diagnostics imported=row_count;
 if imported<>(p_batch->'report'->>'accepted')::integer then
  raise invalid_parameter_value using message='Import count mismatch.';
 end if;
 insert into public.menu_component_groups(import_id,id,location_id,name,minimum,maximum,source_url)
 select p_batch->>'import_id',id,location_id,name,minimum,maximum,source_url
 from jsonb_to_recordset(coalesce(p_batch->'groups','[]')) x(id text,location_id text,name text,minimum int,maximum int,source_url text);
 insert into public.menu_component_options(group_id,import_id,variant_id,quantity)
 select group_id,p_batch->>'import_id',variant_id,quantity
 from jsonb_to_recordset(coalesce(p_batch->'options','[]')) x(group_id text,variant_id text,quantity numeric);
 insert into public.menu_catalogue(singleton,import_id) values(true,p_batch->>'import_id')
 on conflict(singleton) do update set import_id=excluded.import_id;
 return jsonb_build_object('status','imported','count',imported,'import_id',p_batch->>'import_id');
end $$;
revoke all on function public.import_menu_catalogue(jsonb) from public,anon,authenticated;
grant execute on function public.import_menu_catalogue(jsonb) to service_role;

create function public.search_menu(p_query jsonb default '{}',p_limit integer default 24)
returns jsonb language plpgsql stable security invoker set search_path='' set statement_timeout='2000ms' set plan_cache_mode='force_custom_plan' as $$
declare answer jsonb;
begin
 if (select auth.uid()) is null then raise insufficient_privilege using message='Sign in to search.'; end if;
 if p_limit not between 1 and 100 or jsonb_typeof(p_query)<>'object' or
    coalesce(p_query->>'sort','balanced') not in ('balanced','protein_desc','calories_asc') or
    exists(select 1 from jsonb_object_keys(p_query) k where k not in
     ('location','excluded_locations','text','category','kinds','restrictions','allergies','required_ingredients','excluded_ingredients','meal_exchange_only','exclude_ids','ranges','sort','remaining','preferred_locations','preferred_ingredients','avoid_ingredients','min_protein','max_calories','min_protein_exclusive','max_calories_exclusive')) then
  raise invalid_parameter_value using message='Invalid menu query.';
 end if;
 if exists(select 1 from jsonb_object_keys(coalesce(p_query->'ranges','{}')) k where k not in
  ('calories_kcal','protein_g','carbs_g','fat_g','saturated_fat_g','fiber_g','sugars_g','sodium_mg')) then
  raise invalid_parameter_value using message='Unsupported nutrition field.';
 end if;
 with base as materialized (
  select v.*,
   case when p_query->>'text' is null then 1 else extensions.similarity(lower(v.item_name||' '||v.variant),lower(p_query->>'text')) end as relevance
  from public.menu_variants v
  join public.menu_catalogue c on c.import_id=v.import_id
  join public.dining_locations l on l.id=v.location_id and l.available
  where v.kind in (select jsonb_array_elements_text(coalesce(p_query->'kinds','["meal"]')))
   and (p_query->>'location' is null or lower(v.location)=lower(p_query->>'location') or lower(p_query->>'location')=any(l.aliases))
   and not exists(select 1 from jsonb_array_elements_text(coalesce(p_query->'excluded_locations','[]')) x where lower(x)=lower(v.location))
   and (p_query->>'category' is null or v.category=p_query->>'category')
   and not (coalesce(p_query->'exclude_ids','[]') ? v.id)
   and (p_query->'ranges'->'protein_g'->>'min' is null or v.protein_g >= (p_query->'ranges'->'protein_g'->>'min')::numeric)
   and (p_query->'ranges'->'calories_kcal'->>'max' is null or v.calories_kcal <= (p_query->'ranges'->'calories_kcal'->>'max')::numeric)
   and (not coalesce((p_query->>'meal_exchange_only')::boolean,false) or v.meal_exchange_status='eligible')
   and (p_query->>'text' is null or lower(v.item_name||' '||v.variant) like '%'||replace(replace(replace(lower(p_query->>'text'),'\','\\'),'%','\%'),'_','\_')||'%' or extensions.similarity(lower(v.item_name||' '||v.variant),lower(p_query->>'text'))>=0.25)
 ), eligible as materialized (
  select * from base v where
   not exists(select 1 from jsonb_array_elements_text(coalesce(p_query->'restrictions','[]')) r where v.dietary->>lower(r) is distinct from 'true' or v.metadata_source is null)
   and (jsonb_array_length(coalesce(p_query->'allergies','[]'))=0 or (v.allergen_complete and v.allergens is not null and not exists(select 1 from jsonb_array_elements_text(p_query->'allergies') a where v.allergens ? lower(a))))
   and not exists(select 1 from jsonb_array_elements_text(coalesce(p_query->'excluded_ingredients','[]')) e where v.ingredients is null or exists(select 1 from jsonb_array_elements_text(v.ingredients) i where lower(i) like '%'||lower(e)||'%'))
   and not exists(select 1 from jsonb_array_elements_text(coalesce(p_query->'required_ingredients','[]')) r where v.ingredients is null or not exists(select 1 from jsonb_array_elements_text(v.ingredients) i where lower(i) like '%'||lower(r)||'%'))
   and (p_query->>'min_protein' is null or case when coalesce((p_query->>'min_protein_exclusive')::boolean,false) then v.protein_g>(p_query->>'min_protein')::numeric else v.protein_g>=(p_query->>'min_protein')::numeric end)
   and (p_query->>'max_calories' is null or case when coalesce((p_query->>'max_calories_exclusive')::boolean,false) then v.calories_kcal<(p_query->>'max_calories')::numeric else v.calories_kcal<=(p_query->>'max_calories')::numeric end)
   and not exists (
    select 1 from jsonb_each(coalesce(p_query->'ranges','{}')) r
    where (to_jsonb(v)->>r.key) is null
     or (r.value->>'min' is not null and case when coalesce((r.value->>'min_exclusive')::boolean,false) then (to_jsonb(v)->>r.key)::numeric<=(r.value->>'min')::numeric else (to_jsonb(v)->>r.key)::numeric<(r.value->>'min')::numeric end)
     or (r.value->>'max' is not null and case when coalesce((r.value->>'max_exclusive')::boolean,false) then (to_jsonb(v)->>r.key)::numeric>=(r.value->>'max')::numeric else (to_jsonb(v)->>r.key)::numeric>(r.value->>'max')::numeric end)
   )
 ), weighted as (
  select v.*,
   case when coalesce(p_query->'remaining','{}')='{}'::jsonb then 0 else (select coalesce(sum(greatest(0,(to_jsonb(v)->>k)::numeric-coalesce((p_query->'remaining'->>k)::numeric,1000000000))/greatest(1,abs(coalesce((p_query->'remaining'->>k)::numeric,1)))),0)
    from unnest(array['calories_kcal','protein_g','carbs_g','fat_g']) k) end as nutrition_penalty,
   (select count(*) from jsonb_array_elements_text(coalesce(p_query->'avoid_ingredients','[]')) e where position(lower(e) in lower(v.item_name||' '||v.variant))>0)
   -(select count(*) from jsonb_array_elements_text(coalesce(p_query->'preferred_ingredients','[]')) e where position(lower(e) in lower(v.item_name||' '||v.variant))>0) as preference_penalty
  from eligible v
 ), scored as (
  select v.*, row_number() over(partition by item_id order by
   case when p_query->>'sort'='protein_desc' then protein_g end desc nulls last,
   case when p_query->>'sort'='calories_asc' then calories_kcal end asc nulls last,
   relevance desc,
   nutrition_penalty asc,preference_penalty asc,
   case when nutrition_status='documented' then 0 else 1 end,id) as family_rank
  from weighted v
 ), ranked as (
  select * from scored order by
   case when p_query->>'sort'='protein_desc' then protein_g end desc nulls last,
   case when p_query->>'sort'='calories_asc' then calories_kcal end asc nulls last,
   case when coalesce(p_query->'preferred_locations','[]') ? location then 0 else 1 end,
   relevance desc,
   nutrition_penalty asc,preference_penalty asc,
   case when nutrition_status='documented' then 0 else 1 end,id
 ), top_rows as (select * from ranked where family_rank=1 limit p_limit)
 select jsonb_build_object(
  'import_id',(select import_id from public.menu_catalogue),
  'has_builds',exists(select 1 from public.menu_component_groups g join public.menu_catalogue c on c.import_id=g.import_id),
  'distinct_count',(select count(distinct item_id) from eligible),
  'variant_count',(select count(*) from eligible),
  'unknown_dietary_count',(select count(*) from base v where exists(select 1 from jsonb_array_elements_text(coalesce(p_query->'restrictions','[]')) r where v.dietary->>lower(r) is null)),
  'facets',jsonb_build_object(
   'location',coalesce((select jsonb_agg(x) from (select location as value,count(distinct item_id) as count from eligible group by location order by count(distinct item_id) desc,location limit 20)x),'[]'),
   'category',coalesce((select jsonb_agg(x) from (select category as value,count(distinct item_id) as count from eligible group by category order by count(distinct item_id) desc,category)x),'[]')),
  'candidates',coalesce((select jsonb_agg(to_jsonb(t)-'original'-'family_rank') from top_rows t),'[]')
 ) into answer;
 return answer;
end $$;
-- Compatibility records are served from the imported database snapshot; the JSON
-- source remains available only to offline import and provenance regression tests.
create function public.legacy_menu_records()
returns jsonb language sql stable security invoker set search_path='' as $$
 select coalesce(jsonb_agg(v.legacy_record order by v.id),'[]')
 from public.menu_variants v join public.menu_catalogue c on c.import_id=v.import_id
 where v.legacy_record is not null;
$$;
revoke all on function public.legacy_menu_records() from public,anon;
grant execute on function public.legacy_menu_records() to authenticated;

create function public.menu_build_data()
returns jsonb language sql stable security invoker set search_path='' set statement_timeout='2000ms' as $$
 select jsonb_build_object(
  'bases',coalesce((select jsonb_agg(to_jsonb(v)-'original'-'legacy_record') from public.menu_variants v join public.menu_catalogue c on c.import_id=v.import_id where v.kind='base'),'[]'),
  'groups',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'location_id',g.location_id,'name',g.name,'minimum',g.minimum,'maximum',g.maximum,'source_url',g.source_url,'options',
   (select jsonb_agg((to_jsonb(v)-'original'-'legacy_record')||jsonb_build_object('quantity',o.quantity)) from public.menu_component_options o join public.menu_variants v on v.import_id=o.import_id and v.id=o.variant_id where o.import_id=g.import_id and o.group_id=g.id)))
   from public.menu_component_groups g join public.menu_catalogue c on c.import_id=g.import_id),'[]'));
$$;
revoke all on function public.menu_build_data() from public,anon;
grant execute on function public.menu_build_data() to authenticated;
revoke all on function public.search_menu(jsonb,integer) from public,anon;
grant execute on function public.search_menu(jsonb,integer) to authenticated;
grant usage on schema extensions to authenticated;
grant execute on function extensions.similarity(text,text) to authenticated;

do $$declare t text;
begin
 foreach t in array array['menu_imports','dining_locations','menu_items','menu_variants','menu_catalogue','menu_component_groups','menu_component_options'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy authenticated_menu_read on public.%I for select to authenticated using ((select auth.uid()) is not null)',t);
 end loop;
end $$;
grant select,insert on public.menu_imports,public.dining_locations,public.menu_items,public.menu_variants,public.menu_component_groups,public.menu_component_options,public.menu_catalogue to service_role;
grant update on public.menu_catalogue to service_role;
commit;
