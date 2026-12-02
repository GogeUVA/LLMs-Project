\set ON_ERROR_STOP on
begin;
select public.import_menu_catalogue('{"import_id":"test-v1","source_name":"synthetic","report":{"accepted":4},"locations":[{"id":"a","name":"Cafe"}],"items":[{"id":"bowl","location_id":"a","name":"Bowl"},{"id":"drink","location_id":"a","name":"Drink"}],"variants":[{"id":"bowl-a","location_id":"a","item_id":"bowl","location":"Cafe","item_name":"Bowl","variant":"Small","kind":"meal","category":"bowl","total_basis":"complete","row_type":"Menu item","serving_description":"1 bowl","calories_kcal":400,"protein_g":25.5,"carbs_g":40,"fat_g":10,"nutrition_status":"unverified","meal_exchange_status":"unknown","dietary":{"vegetarian":true},"metadata_source":"https://example.invalid/official","quality_warnings":[],"original":{}},{"id":"bowl-b","location_id":"a","item_id":"bowl","location":"Cafe","item_name":"Bowl","variant":"Large","kind":"meal","category":"bowl","total_basis":"complete","row_type":"Menu item","serving_description":"1 bowl","calories_kcal":600,"protein_g":35,"carbs_g":60,"fat_g":15,"nutrition_status":"unverified","meal_exchange_status":"unknown","dietary":{"vegetarian":true},"metadata_source":"https://example.invalid/official","quality_warnings":[],"original":{}},{"id":"unknown","location_id":"a","item_id":"bowl","location":"Cafe","item_name":"Bowl","variant":"Unknown","kind":"meal","category":"bowl","total_basis":"complete","row_type":"Menu item","serving_description":"1 bowl","calories_kcal":300,"nutrition_status":"unverified","meal_exchange_status":"unknown","dietary":{},"quality_warnings":[],"original":{}},{"id":"drink","location_id":"a","item_id":"drink","location":"Cafe","item_name":"Drink","variant":"Small","kind":"beverage","category":"drink","total_basis":"complete","row_type":"Menu item","serving_description":"1 cup","calories_kcal":50,"protein_g":1,"nutrition_status":"unverified","meal_exchange_status":"unknown","dietary":{},"quality_warnings":[],"original":{}}]}');
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $$
declare result jsonb;
begin
 result := public.search_menu('{"targets":{"protein_g":26},"sort":"target_distance"}',24);
 if result->'candidates'->0->>'id'<>'bowl-a' then raise exception 'approximate protein did not select closest variant'; end if;
 result := public.search_menu('{"targets":{"protein_g":40},"sort":"target_distance"}',24);
 if result->'candidates'->0->>'id'<>'bowl-b' then raise exception 'approximate protein incorrectly became an exact requirement'; end if;
 result := public.search_menu('{"restrictions":["vegetarian"],"min_protein":25.5,"max_calories":600}',24);
 if (result->>'distinct_count')::int != 1 or (result->>'variant_count')::int != 2 then raise exception 'distinct variants/filtering failed'; end if;
 result := public.search_menu('{"restrictions":["vegetarian"],"min_protein":25.5,"min_protein_exclusive":true,"max_calories":600,"max_calories_exclusive":true}',24);
 if (result->>'variant_count')::int != 0 then raise exception 'strict boundaries failed'; end if;
 result := public.search_menu('{"allergies":["peanut"]}',24);
 if (result->>'variant_count')::int != 0 then raise exception 'unknown allergen bypass'; end if;
 result := public.search_menu('{"meal_exchange_only":true}',24);
 if (result->>'variant_count')::int != 0 then raise exception 'unknown eligibility bypass'; end if;
 result := public.search_menu('{"location":"Cafe''; drop table public.menu_items;--"}',24);
 if (result->>'variant_count')::int != 0 then raise exception 'location restriction ignored'; end if;
 if not exists(select 1 from public.menu_items) then raise exception 'injection'; end if;
 begin perform public.search_menu('{"sort":"drop table"}',24); raise exception 'invalid sort accepted'; exception when invalid_parameter_value then null; end;
 begin delete from public.menu_variants; raise exception 'client menu write accepted'; exception when insufficient_privilege then null; end;
 if has_function_privilege('authenticated','public.import_menu_catalogue(jsonb)','EXECUTE') then raise exception 'client import access'; end if;
end $$;
reset role;
set local role anon;
do $$begin
 begin perform public.search_menu('{}',24); raise exception 'anonymous search accepted'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
