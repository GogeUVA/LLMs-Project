begin;

create function public.valid_diary_food(food jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare field text; amount jsonb;
begin
    if jsonb_typeof(food) is distinct from 'object'
       or not (food ?& array['source','sourceId','name','serving','nutrients'])
       or food ->> 'source' not in ('campus','usda','custom') then return false; end if;
    foreach field in array array['source','sourceId','name','serving'] loop
        if jsonb_typeof(food -> field) is distinct from 'string'
           or length(btrim(food ->> field)) not between 1 and 500 then return false; end if;
    end loop;
    if jsonb_typeof(food -> 'nutrients') is distinct from 'object' then return false; end if;
    foreach field in array array['calories_kcal','protein_g','carbs_g','fat_g','calcium_mg','iron_mg','potassium_mg','vitamin_d_mcg'] loop
        amount := food -> 'nutrients' -> field;
        if amount is null then return false; end if;
        if jsonb_typeof(amount) = 'null' then continue; end if;
        if jsonb_typeof(amount) is distinct from 'number' then return false; end if;
        if (amount::text)::numeric not between 0 and 1000000000 then return false; end if;
    end loop;
    return true;
end;
$$;
revoke all on function public.valid_diary_food(jsonb) from public;
grant execute on function public.valid_diary_food(jsonb) to authenticated;

create table public.food_diary_entries (
    id uuid primary key,
    user_id uuid not null references auth.users(id) on delete cascade,
    day date not null check (day between date '1900-01-01' and date '2200-12-31'),
    meal text not null check (meal in ('breakfast','lunch','dinner','snack')),
    servings numeric not null check (servings > 0 and servings <= 1000),
    food jsonb not null check (public.valid_diary_food(food)),
    version bigint not null default 1 check (version > 0),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);
create index food_diary_user_day on public.food_diary_entries (user_id, day, created_at);
alter table public.food_diary_entries enable row level security;
revoke all on public.food_diary_entries from anon;
revoke all on public.food_diary_entries from authenticated;
grant select, insert, update, delete on public.food_diary_entries to authenticated;
create policy own_diary_read on public.food_diary_entries for select to authenticated using ((select auth.uid()) = user_id);
create policy own_diary_insert on public.food_diary_entries for insert to authenticated with check ((select auth.uid()) = user_id);
create policy own_diary_update on public.food_diary_entries for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy own_diary_delete on public.food_diary_entries for delete to authenticated using ((select auth.uid()) = user_id);

create function public.advance_diary_version()
returns trigger language plpgsql set search_path = '' as $$
begin
    if new.id is distinct from old.id or new.food is distinct from old.food then
        raise exception 'Food snapshots cannot change; remove and log a different food' using errcode = '23514';
    end if;
    new.version := old.version + 1;
    new.created_at := old.created_at;
    new.updated_at := now();
    return new;
end;
$$;
revoke all on function public.advance_diary_version() from public;
create trigger food_diary_version before update on public.food_diary_entries
    for each row execute function public.advance_diary_version();

commit;
