-- Read-only, run as postgres before and after. Save the single result row privately.
-- Compare fingerprints during a scoring pause, before testing writes.
begin read only;
with roles as (select oid,rolname from pg_roles where rolname in ('anon','authenticated')),
acl as (
 select rolname,c.relname,has_table_privilege(r.oid,c.oid,'SELECT') can_read,
 has_table_privilege(r.oid,c.oid,'TRUNCATE') can_truncate,
 has_any_column_privilege(r.oid,c.oid,'INSERT,UPDATE,REFERENCES') or
 has_table_privilege(r.oid,c.oid,'DELETE,TRIGGER,MAINTAIN') other_write_or_maintenance
 from roles r cross join pg_class c where c.relnamespace='public'::regnamespace
 and c.relname in ('league_admins','players','games','player_stats','bd_awards','bd_commissioners')
),
records as (
 select 'players' as entity,to_jsonb(p)-'bd_photo' as original from public.players p
 union all select 'games',to_jsonb(g)-'bd_removed_at' from public.games g
 union all select 'player_stats',to_jsonb(s) from public.player_stats s
 union all select 'league_admins',to_jsonb(a) from public.league_admins a
 union all select 'auth_ids',jsonb_build_object('id',id) from auth.users
),
snapshot as (
 select entity,count(*) as rows,md5(string_agg(md5(original::text),'' order by md5(original::text))) as fingerprint
 from records group by entity
)
select (select jsonb_agg(snapshot order by entity) from snapshot) as original_data,
 (select generation_expression from information_schema.columns where table_schema='public' and table_name='player_stats' and column_name='points') as points_expression,
 (select count(*) from public.player_stats where points is distinct from one_pm+2*two_pm) as mismatches,
 (select jsonb_agg(acl order by rolname,relname) from acl) as client_access,
 (select count(*) from acl where can_truncate) as truncate_grants,
 (select count(*) from acl where other_write_or_maintenance) as extra_grants,
 (select count(*) from public.games where not completed) as unpublished;
commit;
