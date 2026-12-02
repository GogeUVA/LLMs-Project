\set ON_ERROR_STOP on
begin;
select set_config('test.student_a', gen_random_uuid()::text, true);
select set_config('test.student_b', gen_random_uuid()::text, true);
insert into auth.users (id, email) values
    (current_setting('test.student_a')::uuid, 'tour-a@example.invalid'),
    (current_setting('test.student_b')::uuid, 'tour-b@example.invalid');

set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('test.student_a'), true);
do $test$
declare affected integer;
begin
    if has_function_privilege(current_user, 'public.seed_user_onboarding()', 'execute') then
        raise exception 'App roles must not execute the signup trigger function directly';
    end if;
    if (select count(*) from public.user_onboarding) != 1 then
        raise exception 'A user must see exactly their own signup-created state';
    end if;
    if not exists(select 1 from public.user_onboarding
                  where status = 'pending' and step = 'welcome' and version = 1) then
        raise exception 'New signups must enter pending Welcome before any profile exists';
    end if;
    update public.user_onboarding set status = 'in_progress', step = 'profile'
        where user_id = current_setting('test.student_a')::uuid and version = 1;
    get diagnostics affected = row_count;
    if affected != 1 then raise exception 'Own progress update must succeed'; end if;
    if (select version from public.user_onboarding) != 2 then
        raise exception 'A progress update must advance the version';
    end if;
    update public.user_onboarding set status = 'completed', step = 'chat'
        where user_id = current_setting('test.student_a')::uuid and version = 2;
    update public.user_onboarding set status = 'in_progress', step = 'profile'
        where user_id = current_setting('test.student_a')::uuid and version = 2;
    get diagnostics affected = row_count;
    if affected != 0 then raise exception 'A stale device must not resurrect a completed tour'; end if;
    begin
        update public.user_onboarding set status = 'unknown';
        raise exception 'Unknown tour statuses must fail';
    exception when check_violation then null;
    end;
    begin
        update public.user_onboarding set step = 'unknown';
        raise exception 'Unknown tour steps must fail';
    exception when check_violation then null;
    end;
    begin
        update public.user_onboarding set user_id = current_setting('test.student_b')::uuid;
        raise exception 'Ownership reassignment must fail';
    exception when insufficient_privilege then null;
    end;
end;
$test$;

select set_config('request.jwt.claim.sub', current_setting('test.student_b'), true);
do $test$
declare affected integer;
begin
    if exists(select 1 from public.user_onboarding
              where user_id = current_setting('test.student_a')::uuid) then
        raise exception 'Another account must not read the first user''s tour';
    end if;
    update public.user_onboarding set status = 'skipped'
        where user_id = current_setting('test.student_a')::uuid;
    get diagnostics affected = row_count;
    if affected != 0 then raise exception 'Another account must not write tour progress'; end if;
    if not exists(select 1 from public.user_onboarding where status = 'pending') then
        raise exception 'The second account must retain its independent pending tour';
    end if;
end;
$test$;

set local role anon;
do $test$
begin
    if has_function_privilege(current_user, 'public.seed_user_onboarding()', 'execute') then
        raise exception 'App roles must not execute the signup trigger function directly';
    end if;
    begin
        perform * from public.user_onboarding;
        raise exception 'Anonymous onboarding access must fail';
    exception when insufficient_privilege then null;
    end;
end;
$test$;
reset role;
select 'Onboarding ownership, signup eligibility, versions and state validation passed' as result;
rollback;
