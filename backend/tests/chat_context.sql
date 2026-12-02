\set ON_ERROR_STOP on
begin;
insert into auth.users(id) values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
insert into public.student_profiles(user_id,profile) values
('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','{"name":"A","age":"21","height":"70","weight":"160","dietary":{"allergies":["peanut"],"restrictions":["vegetarian"],"preferences":[],"dislikes":[]},"nutritionGoals":{"targets":{"calories_kcal":2000,"protein_g":100,"carbs_g":250,"fat_g":60}}}'),
('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','{"name":"B","age":"21","height":"70","weight":"160","dietary":{"allergies":["milk"],"restrictions":[],"preferences":[],"dislikes":[]}}');
insert into public.food_diary_entries(id,user_id,day,meal,servings,food) values
('cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','2026-12-02','lunch',2,'{"source":"campus","sourceId":"fixture","name":"Fixture","serving":"1 serving","nutrients":{"calories_kcal":500,"protein_g":30,"carbs_g":null,"fat_g":20,"calcium_mg":null,"iron_mg":null,"potassium_mg":null,"vitamin_d_mcg":null}}');
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
insert into public.meal_conversations(id,title,state,turns) values('dddddddd-dddd-4ddd-8ddd-dddddddddddd','Meal search','{"last_location":"Cafe"}','[]');
do $$declare c jsonb; n integer;
begin
 c:=public.meal_chat_context('2026-12-02');
 if c->'dietary'->'allergies' != '["peanut"]'::jsonb then raise exception 'owner dietary leak'; end if;
 if (c->'remaining'->>'calories_kcal')::numeric !=1000 or (c->'remaining'->>'protein_g')::numeric !=40 then raise exception 'portion totals wrong'; end if;
 if c->'remaining'->'carbs_g' != 'null'::jsonb then raise exception 'unknown diary nutrition treated as zero'; end if;
 update public.meal_conversations set title='Updated' where id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and version=1;
 update public.meal_conversations set title='Stale' where id='dddddddd-dddd-4ddd-8ddd-dddddddddddd' and version=1;
 get diagnostics n=row_count;
 if n!=0 then raise exception 'stale write accepted'; end if;
end $$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',true);
do $$begin
 if exists(select 1 from public.meal_conversations) then raise exception 'cross-account history leak'; end if;
 if public.meal_chat_context('2026-12-02')->'dietary'->'allergies' != '["milk"]'::jsonb then raise exception 'cross-account context leak'; end if;
end $$;
rollback;
