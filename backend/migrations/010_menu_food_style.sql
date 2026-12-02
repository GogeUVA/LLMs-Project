-- Match sweet requests using explicit food names before ranking and pagination.
-- Culinary matching never establishes dietary compatibility or allergen safety.
begin;
create or replace function public.search_menu(p_query jsonb default '{}',p_limit integer default 24)
returns jsonb language plpgsql stable security invoker set search_path='' set statement_timeout='2000ms' set plan_cache_mode='force_custom_plan' set jit='off' as $$
declare answer jsonb;
begin
 perform public.validate_menu_query(p_query);
 if p_query ? 'food_style' and (jsonb_typeof(p_query->'food_style')<>'string' or p_query->>'food_style'<>'sweet') then
  raise invalid_parameter_value using message='Unsupported food style.';
 end if;
 if (select auth.uid()) is null then raise insufficient_privilege using message='Sign in to search.'; end if;
 if p_limit not between 1 and 100 or jsonb_typeof(p_query)<>'object' or
    coalesce(p_query->>'sort','balanced') not in ('balanced','protein_desc','calories_asc','target_distance') or
    exists(select 1 from jsonb_object_keys(p_query) k where k not in
     ('food_style','location','excluded_locations','text','category','kinds','restrictions','allergies','required_ingredients','excluded_ingredients','meal_exchange_only','exclude_ids','ranges','targets','sort','remaining','preferred_locations','preferred_ingredients','avoid_ingredients','min_protein','max_calories','min_protein_exclusive','max_calories_exclusive')) then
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
   and (p_query->>'food_style' is null or (v.total_basis='complete'
    and lower(v.item_name) ~ '(^|[^a-z])(cookies?|brownies?|muffins?|cup[ -]?cakes?|cakes?|pastr(y|ies)|parfaits?|smoothies?|milk[ -]?shakes?|ice[ -]?cream|gelato|sorbet|sundaes?|waffles?|pancakes?|french toast|cinnamon (roll|raisin)|desserts?|donuts?|doughnuts?|scones?|danish|acai|açaí|pudding)($|[^a-z])'
    and lower(v.item_name) !~ 'waffle (fries|potato|chips)'))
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
   case when p_query->>'sort'='target_distance' then
    (select coalesce(sum(case when to_jsonb(v)->>t.key is null then 1000000000 else abs((to_jsonb(v)->>t.key)::numeric-(t.value#>>'{}')::numeric)/greatest(1,abs((t.value#>>'{}')::numeric)) end),0) from jsonb_each(coalesce(p_query->'targets','{}')) t)
    else 0 end as target_penalty,
   case when coalesce(p_query->'remaining','{}')='{}'::jsonb then 0 else (select coalesce(sum(greatest(0,(to_jsonb(v)->>k)::numeric-coalesce((p_query->'remaining'->>k)::numeric,1000000000))/greatest(1,abs(coalesce((p_query->'remaining'->>k)::numeric,1)))),0)
    from unnest(array['calories_kcal','protein_g','carbs_g','fat_g']) k) end as nutrition_penalty,
   (select count(*) from jsonb_array_elements_text(coalesce(p_query->'avoid_ingredients','[]')) e where position(lower(e) in lower(v.item_name||' '||v.variant))>0)
   -(select count(*) from jsonb_array_elements_text(coalesce(p_query->'preferred_ingredients','[]')) e where position(lower(e) in lower(v.item_name||' '||v.variant))>0) as preference_penalty
  from eligible v
 ), scored as (
  select v.*, row_number() over(partition by item_id order by
   case when p_query->>'sort'='target_distance' then target_penalty end asc nulls last,
   case when p_query->>'sort'='protein_desc' then protein_g end desc nulls last,
   case when p_query->>'sort'='calories_asc' then calories_kcal end asc nulls last,
   relevance desc,
   nutrition_penalty asc,preference_penalty asc,
   case when nutrition_status='documented' then 0 else 1 end,id) as family_rank
  from weighted v
 ), ranked as (
  select * from scored order by
   case when p_query->>'sort'='target_distance' then target_penalty end asc nulls last,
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
commit;
