\set ON_ERROR_STOP on
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
do $$declare q jsonb;
begin
 for q in select value from jsonb_array_elements('[
 {"targets":{"secret":40}},
 {"targets":{"protein_g":-1}},
 {"targets":{"protein_g":"40"}},
 {"ranges":{"protein_g":{"unexpected":10}}},
 {"ranges":{"protein_g":{"min":-1}}},
 {"ranges":{"protein_g":{"min":30,"max":10}}},
 {"ranges":{"protein_g":{"min":30,"min_exclusive":"true"}}},
 {"ranges":{"protein_g":{"min_exclusive":true}}},
 {"kinds":["unrecognized"]},
 {"restrictions":[{"vegan":true}]},
 {"remaining":{"secret":10}}
 ]') loop
  begin
   perform public.search_menu(q,24);
   raise exception 'malformed query accepted: %',q;
  exception when invalid_parameter_value then null; end;
 end loop;
end $$;
rollback;
