begin;

-- Hosted Supabase defaults may grant these roles EXECUTE independently of PUBLIC.
revoke all on function public.seed_user_onboarding() from public, anon, authenticated;
revoke all on function public.advance_onboarding_version() from public, anon, authenticated;

commit;
