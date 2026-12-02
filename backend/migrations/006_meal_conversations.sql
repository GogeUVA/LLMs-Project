begin;
create table public.meal_conversations (
 id uuid primary key,
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 title text not null check(length(btrim(title)) between 1 and 100),
 state jsonb not null default '{}' check(jsonb_typeof(state)='object' and octet_length(state::text)<=12000),
 turns jsonb not null default '[]' check(jsonb_typeof(turns)='array' and jsonb_array_length(turns)<=20 and octet_length(turns::text)<=250000),
 version bigint not null default 1 check(version>0),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index meal_conversations_owner_recent on public.meal_conversations(user_id,updated_at desc,id);
alter table public.meal_conversations enable row level security;
revoke all on public.meal_conversations from public,anon,authenticated;
grant select on public.meal_conversations to authenticated;
grant insert(id,user_id,title,state,turns),update(title,state,turns) on public.meal_conversations to authenticated;
create policy own_chat_read on public.meal_conversations for select to authenticated using((select auth.uid())=user_id);
create policy own_chat_insert on public.meal_conversations for insert to authenticated with check((select auth.uid())=user_id);
create policy own_chat_update on public.meal_conversations for update to authenticated using((select auth.uid())=user_id) with check((select auth.uid())=user_id);
create function public.advance_chat_version() returns trigger language plpgsql set search_path='' as $$
begin new.version:=old.version+1;new.updated_at:=now();return new;end $$;
revoke all on function public.advance_chat_version() from public,anon,authenticated;
create trigger meal_conversation_version before update on public.meal_conversations for each row execute function public.advance_chat_version();

create function public.meal_chat_context(p_day date)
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
  'locations',coalesce((select jsonb_agg(jsonb_build_object('name',name,'aliases',aliases)) from public.dining_locations where available),'[]')
 );
$$;
revoke all on function public.meal_chat_context(date) from public,anon;
grant execute on function public.meal_chat_context(date) to authenticated;
commit;
