\set ON_ERROR_STOP on
begin;
select set_config('test.student_a', gen_random_uuid()::text, true);
select set_config('test.student_b', gen_random_uuid()::text, true);
select set_config('test.entry', gen_random_uuid()::text, true);
insert into auth.users (id, email) values
    (current_setting('test.student_a')::uuid, 'diary-test-a@example.invalid'),
    (current_setting('test.student_b')::uuid, 'diary-test-b@example.invalid');

set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('test.student_a'), true);
insert into public.food_diary_entries (id, user_id, day, meal, servings, food) values (
    current_setting('test.entry')::uuid,
    current_setting('test.student_a')::uuid,
    '2026-11-11', 'lunch', 1,
    '{"source":"campus","sourceId":"synthetic-meal","name":"Fixture bowl","serving":"1 bowl","nutrients":{"calories_kcal":400,"protein_g":30,"carbs_g":40,"fat_g":12,"calcium_mg":null,"iron_mg":null,"potassium_mg":null,"vitamin_d_mcg":null}}'
);

do $test$
declare affected integer;
begin
    if (select version from public.food_diary_entries) != 1 then
        raise exception 'Initial entry version must be 1';
    end if;
    update public.food_diary_entries set servings = 0.5
        where id = current_setting('test.entry')::uuid and version = 1;
    get diagnostics affected = row_count;
    if affected != 1 then raise exception 'Own portion edit must succeed'; end if;
    if (select version from public.food_diary_entries) != 2 then
        raise exception 'Portion edit must increment version';
    end if;
    if (select (food -> 'nutrients' ->> 'calories_kcal')::numeric from public.food_diary_entries) != 400 then
        raise exception 'Portion edit must preserve the per-serving snapshot';
    end if;
    update public.food_diary_entries set servings = 2
        where id = current_setting('test.entry')::uuid and version = 1;
    get diagnostics affected = row_count;
    if affected != 0 then raise exception 'Stale portion edit must change no rows'; end if;
    delete from public.food_diary_entries where id = current_setting('test.entry')::uuid and version = 1;
    get diagnostics affected = row_count;
    if affected != 0 then raise exception 'Stale deletion must change no rows'; end if;
    begin
        update public.food_diary_entries set servings = 0 where id = current_setting('test.entry')::uuid;
        raise exception 'Zero servings must fail';
    exception when check_violation then null;
    end;
    begin
        update public.food_diary_entries set meal = 'invalid' where id = current_setting('test.entry')::uuid;
        raise exception 'Unknown meal group must fail';
    exception when check_violation then null;
    end;
    begin
        update public.food_diary_entries set food = jsonb_set(food, '{nutrients,protein_g}', '-1')
            where id = current_setting('test.entry')::uuid;
        raise exception 'Negative nutrient must fail';
    exception when check_violation then null;
    end;
    begin
        update public.food_diary_entries set user_id = current_setting('test.student_b')::uuid
            where id = current_setting('test.entry')::uuid;
        raise exception 'Transferring ownership must fail';
    exception when insufficient_privilege then null;
    end;
end;
$test$;

select set_config('request.jwt.claim.sub', current_setting('test.student_b'), true);
do $test$
declare affected integer;
begin
    if exists(select 1 from public.food_diary_entries) then
        raise exception 'Second user must not see first diary';
    end if;
    update public.food_diary_entries set servings = 2 where id = current_setting('test.entry')::uuid;
    get diagnostics affected = row_count;
    if affected != 0 then raise exception 'Second user must not edit first diary'; end if;
    delete from public.food_diary_entries where id = current_setting('test.entry')::uuid;
    get diagnostics affected = row_count;
    if affected != 0 then raise exception 'Second user must not delete first diary'; end if;
    begin
        insert into public.food_diary_entries (id, user_id, day, meal, servings, food)
        values (gen_random_uuid(), current_setting('test.student_a')::uuid, '2026-11-11', 'snack', 1,
            '{"source":"campus","sourceId":"synthetic-meal","name":"Fixture bowl","serving":"1 bowl","nutrients":{"calories_kcal":400,"protein_g":30,"carbs_g":40,"fat_g":12,"calcium_mg":null,"iron_mg":null,"potassium_mg":null,"vitamin_d_mcg":null}}');
        raise exception 'Forged diary owner must fail';
    exception when insufficient_privilege then null;
    end;
end;
$test$;

select set_config('request.jwt.claim.sub', current_setting('test.student_a'), true);
do $test$
declare affected integer;
begin
    delete from public.food_diary_entries where id = current_setting('test.entry')::uuid and version = 2;
    get diagnostics affected = row_count;
    if affected != 1 then raise exception 'Own current-version deletion must succeed'; end if;
end;
$test$;

set local role anon;
do $test$
begin
    begin
        perform * from public.food_diary_entries;
        raise exception 'Anonymous diary reads must fail';
    exception when insufficient_privilege then null;
    end;
end;
$test$;
reset role;
select 'Diary isolation, portions, versions, and deletion passed' as result;
rollback;
