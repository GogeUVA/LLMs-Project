-- Stable retrieval work benefits from predictable planning rather than JIT compilation.
begin;
alter function public.search_menu(jsonb,integer) set jit='off';
commit;
