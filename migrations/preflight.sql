-- Read-only. Save results privately for before/after comparison.
begin read only;
select current_database(),current_user;
select 'players' as entity,count(*) from public.players
union all select 'games', count(*) from public.games
union all select 'published', count(*) from public.games where completed
union all select 'player_stats', count(*) from public.player_stats
union all select 'auth.users', count(*) from auth.users;
select table_name,column_name,data_type,is_nullable,column_default,is_identity
from information_schema.columns where table_schema='public' and table_name in ('players','games','player_stats')
order by table_name,ordinal_position;
select conrelid::regclass,conname,pg_get_constraintdef(oid)
from pg_constraint where conrelid in ('public.games'::regclass,'public.players'::regclass,'public.player_stats'::regclass);
select tgrelid::regclass,pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
and tgrelid in ('public.games'::regclass,'public.players'::regclass,'public.player_stats'::regclass);
select * from pg_policies where schemaname='public';
select relname,relrowsecurity,relacl from pg_class where relnamespace='public'::regnamespace and relkind in ('r','p','v');
select pg_get_functiondef('public.is_league_admin()'::regprocedure);
select oid::regprocedure,prosecdef,has_function_privilege('anon',oid,'execute') as anonymous,
has_function_privilege('authenticated',oid,'execute') as signed_in
from pg_proc where pronamespace='public'::regnamespace and prokind='f';
select game_id,player_id,count(*) from public.player_stats group by game_id,player_id having count(*)>1;
select game_date,game_number,count(*) from public.games group by game_date,game_number having count(*)>1;
commit;
