begin;

create table public.user_onboarding (
    user_id uuid primary key references auth.users(id) on delete cascade,
    status text not null default 'pending'
        check (status in ('pending', 'in_progress', 'completed', 'skipped', 'not_required')),
    step text not null default 'welcome'
        check (step in ('welcome', 'profile', 'nutrition', 'chat')),
    tour_version integer not null default 1 check (tour_version > 0),
    version bigint not null default 1 check (version > 0),
    updated_at timestamptz not null default now(),
    check (status != 'completed' or step = 'chat'),
    check (status not in ('pending', 'not_required') or step = 'welcome')
);
alter table public.user_onboarding enable row level security;
revoke all on public.user_onboarding from public, anon, authenticated;
grant select on public.user_onboarding to authenticated;
grant update (status, step) on public.user_onboarding to authenticated;
create policy own_onboarding_read on public.user_onboarding
    for select to authenticated using ((select auth.uid()) = user_id);
create policy own_onboarding_update on public.user_onboarding
    for update to authenticated using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

create function public.advance_onboarding_version()
returns trigger language plpgsql set search_path = '' as $$
begin
    new.version := old.version + 1;
    new.updated_at := now();
    return new;
end;
$$;
revoke all on function public.advance_onboarding_version() from public;
create trigger user_onboarding_version before update on public.user_onboarding
    for each row execute function public.advance_onboarding_version();

create function public.seed_user_onboarding()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    insert into public.user_onboarding (user_id) values (new.id);
    return new;
end;
$$;
revoke all on function public.seed_user_onboarding() from public;
-- Installing the trigger takes the Auth-table lock before the legacy backfill.
create trigger seed_user_onboarding after insert on auth.users
    for each row execute function public.seed_user_onboarding();
insert into public.user_onboarding (user_id, status)
    select id, 'not_required' from auth.users;

commit;
