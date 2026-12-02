begin;
create or replace function public.validate_menu_query(q jsonb) returns void
language plpgsql immutable set search_path='' as $$
declare entry record; boundary record; value jsonb; name text;
allowed constant text[] := array['calories_kcal','protein_g','carbs_g','fat_g','saturated_fat_g','fiber_g','sugars_g','sodium_mg'];
begin
 if q is null or jsonb_typeof(q)<>'object' or octet_length(q::text)>16000 then raise invalid_parameter_value using message='Invalid menu query.'; end if;
 foreach name in array array['excluded_locations','kinds','restrictions','allergies','required_ingredients','excluded_ingredients','exclude_ids','preferred_locations','preferred_ingredients','avoid_ingredients'] loop
  if q ? name then
   if jsonb_typeof(q->name)<>'array' then raise invalid_parameter_value using message='Invalid menu filter.'; end if;
   if jsonb_array_length(q->name)>50 then raise invalid_parameter_value using message='Too many menu filters.'; end if;
   for value in select jsonb_array_elements(q->name) loop
    if jsonb_typeof(value)<>'string' or length(value#>>'{}') not between 1 and 200 then raise invalid_parameter_value using message='Invalid menu filter.'; end if;
    if name='kinds' and (value#>>'{}') not in ('meal','base','component','side','beverage','snack') then raise invalid_parameter_value using message='Unsupported menu kind.'; end if;
   end loop;
  end if;
 end loop;
 foreach name in array array['location','text','category'] loop
  if q ? name and (jsonb_typeof(q->name)<>'string' or length(q->>name) not between 1 and 160) then raise invalid_parameter_value using message='Invalid menu text.'; end if;
 end loop;
 if q ? 'ranges' then
  if jsonb_typeof(q->'ranges')<>'object' then raise invalid_parameter_value using message='Invalid nutrient ranges.'; end if;
  for entry in select * from jsonb_each(q->'ranges') loop
   if not(entry.key=any(allowed)) or jsonb_typeof(entry.value)<>'object' then raise invalid_parameter_value using message='Unsupported nutrient range.'; end if;
   if not(entry.value ? 'min' or entry.value ? 'max') then raise invalid_parameter_value using message='A numeric boundary is required.'; end if;
   for boundary in select * from jsonb_each(entry.value) loop
    if boundary.key in ('min','max') then
     if jsonb_typeof(boundary.value)<>'number' then raise invalid_parameter_value using message='Invalid nutrient number.'; end if;
     if (boundary.value#>>'{}')::numeric not between 0 and 1000000000 then raise invalid_parameter_value using message='Invalid nutrient number.'; end if;
    elsif boundary.key in ('min_exclusive','max_exclusive') then
     if jsonb_typeof(boundary.value)<>'boolean' then raise invalid_parameter_value using message='Invalid nutrient operator.'; end if;
    else raise invalid_parameter_value using message='Unsupported nutrient operator.';
    end if;
   end loop;
   if (entry.value->>'min')::numeric>(entry.value->>'max')::numeric then raise invalid_parameter_value using message='Conflicting nutrient boundaries.'; end if;
  end loop;
 end if;
 if q ? 'remaining' then
  if jsonb_typeof(q->'remaining')<>'object' then raise invalid_parameter_value using message='Invalid daily targets.'; end if;
  for entry in select * from jsonb_each(q->'remaining') loop
   if not(entry.key=any(allowed||array['calcium_mg','iron_mg','potassium_mg','vitamin_d_mcg'])) or jsonb_typeof(entry.value) not in ('number','null') then raise invalid_parameter_value using message='Invalid daily target.'; end if;
  end loop;
 end if;
end $$;
revoke all on function public.validate_menu_query(jsonb) from public,anon;
grant execute on function public.validate_menu_query(jsonb) to authenticated;
create or replace function public.search_menu(p_query jsonb default '{}',p_limit integer default 24)
returns jsonb language plpgsql stable security invoker set search_path='' set statement_timeout='2000ms' set plan_cache_mode='force_custom_plan' set jit='off' as $$
declare answer jsonb;
begin
 perform public.validate_menu_query(p_query);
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
create or replace function public.meal_chat_context(p_day date)
returns jsonb language sql stable security invoker set search_path='' set statement_timeout='2000ms' as $$
 with current_profile as (
  select profile from public.student_profiles where user_id=(select auth.uid())
 ), daily as (
  select servings,food from public.food_diary_entries where user_id=(select auth.uid()) and day=p_day
 ), goals as (select profile->'nutritionGoals'->'targets' as targets from current_profile),
 nutrients as (
  select key,(value #>> '{}')::numeric as goal from goals,jsonb_each(targets)
  where key in ('calories_kcal','protein_g','carbs_g','fat_g','calcium_mg','iron_mg','potassium_mg','vitamin_d_mcg') and jsonb_typeof(value)='number'
 ), totals as (
  select n.key,n.goal,
   case when exists(select 1 from daily d where jsonb_typeof(d.food->'nutrients'->n.key) is distinct from 'number') then null
    else n.goal-coalesce((select sum((d.food->'nutrients'->>n.key)::numeric*d.servings) from daily d),0) end as remaining
  from nutrients n
 ), recent_locations as (
  select state->>'last_location' as name from public.meal_conversations
  where user_id=(select auth.uid()) and updated_at>now()-interval '7 days' and state->>'last_location' is not null
  order by updated_at desc limit 5
 )
 select jsonb_build_object(
  'dietary',coalesce((select profile->'dietary' from current_profile),'{}'),
  'remaining',coalesce((select jsonb_object_agg(key,remaining) from totals),'{}'),
  'goals',coalesce((select targets from goals),'{}'),
  'preferred_locations',coalesce((select jsonb_agg(distinct name) from recent_locations),'[]'),
  'locations',coalesce((select jsonb_agg(jsonb_build_object('name',name,'aliases',aliases)) from public.dining_locations l where available and exists(select 1 from public.menu_variants v join public.menu_catalogue c on c.import_id=v.import_id where v.location_id=l.id)),'[]')
 );
$$;
commit;
