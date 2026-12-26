-- Big Dawgs Ball League | run the whole read-only audit as database owner.
-- One result grid. Keep results private: routine definitions can contain sensitive text.
-- STOP = prerequisite missing or unsafe. REVIEW = inspect before staging.
-- No league rows, authentication records or admin identities are returned.
begin read only;
with
targets(tbl) as (
 values ('games'),('players'),('player_stats'),('league_admins'),('bd_commissioners'),('bd_awards')
),
api as (select * from pg_roles where rolname in ('anon','authenticated')),
rels as (
 select c.* from pg_class c where c.relnamespace='public'::regnamespace
 and c.relkind in ('r','p','v','m','f')
),
required(tbl,col,types) as (
 values ('games','id','uuid'),('games','game_date','date'),('games','completed','bool'),
 ('games','game_number','int2 int4 int8'),('players','id','uuid int2 int4 int8'),
 ('players','name','text varchar'),('players','active','bool'),('players','jersey_number','int2 int4 int8'),
 ('player_stats','game_id','uuid'),('player_stats','team','text varchar'),
 ('player_stats','player_id','uuid int2 int4 int8')
 union all select 'player_stats',k,'int2 int4 int8' from unnest(array[
 'one_pm','one_pa','two_pm','two_pa','rebounds','assists','steals','blocks','turnovers']) k
),
base_counts as (
 select t.tbl,count(a.attnum) as columns_found
 from targets t left join rels c on c.relname=t.tbl and c.relkind in ('r','p')
 left join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
 where t.tbl in ('games','league_admins','player_stats','players') group by t.tbl
),
report(level,section,object_name,details) as (
 select case when sum(columns_found)=24 and min(columns_found)>0 then 'INFO' else 'REVIEW' end,
 'Original schema','Four base tables',jsonb_build_object('expected_before_migration',24,
 'actual',sum(columns_found),'by_table',jsonb_object_agg(tbl,columns_found))
 from base_counts
 union all
 select case when c.oid is null or not c.relrowsecurity or c.relkind not in ('r','p') then 'STOP' else 'INFO' end,
 'Base tables',t.tbl,jsonb_build_object('rls',c.relrowsecurity,'forced',c.relforcerowsecurity,
 'owner',pg_get_userbyid(c.relowner),'acl',c.relacl)
 from targets t left join rels c on c.relname=t.tbl where t.tbl not like 'bd_%'
 union all
 select case when p.typname=any(string_to_array(q.types,' ')) then 'INFO' else 'STOP' end,
 'Required columns',q.tbl||'.'||q.col,jsonb_build_object('expected',q.types,'actual',p.typname)
 from required q left join rels c on c.relname=q.tbl
 left join pg_attribute a on a.attrelid=c.oid and a.attname=q.col and not a.attisdropped
 left join pg_type p on p.oid=a.atttypid
 union all
 select case when (select atttypid from pg_attribute where attrelid=to_regclass('public.players') and attname='id')
 = (select atttypid from pg_attribute where attrelid=to_regclass('public.player_stats') and attname='player_id')
 then 'INFO' else 'STOP' end,'ID compatibility','players.id / player_stats.player_id','{}'::jsonb
 union all
 select case when table_name='players' and column_name='id' and column_default is null and is_identity='NO' then 'STOP'
 when column_name in ('bd_photo','bd_removed_at') then 'STOP' else 'INFO' end,
 'Columns',table_name||'.'||column_name,jsonb_build_object('type',data_type,'nullable',is_nullable,
 'identity',is_identity,'default',column_default,'generated',is_generated,'expression',generation_expression)
 from information_schema.columns where table_schema='public' and table_name in (select tbl from targets)
 union all
 select 'REVIEW','Constraints',c.relname||'.'||k.conname,jsonb_build_object('definition',pg_get_constraintdef(k.oid),'validated',k.convalidated)
 from pg_constraint k join rels c on c.oid=k.conrelid
 union all
 select 'INFO','Indexes',tablename||'.'||indexname,to_jsonb(indexdef) from pg_indexes where schemaname='public'
 union all
 select 'REVIEW','Triggers',c.relname||'.'||t.tgname,to_jsonb(pg_get_triggerdef(t.oid))
 from pg_trigger t join rels c on c.oid=t.tgrelid where not t.tgisinternal
 union all
 select 'REVIEW','RLS policies',tablename||'.'||policyname,to_jsonb(p) from pg_policies p where schemaname='public'
 union all
 select case when r.oid is null or r.rolsuper or r.rolbypassrls then 'STOP' else 'INFO' end,
 'API roles',x.n,jsonb_build_object('superuser',r.rolsuper,'bypass_rls',r.rolbypassrls,
 'can_create_public',has_schema_privilege(r.oid,'public','CREATE'))
 from (values ('anon'),('authenticated')) x(n) left join api r on r.rolname=x.n
 union all
 select 'REVIEW','Role membership',r.rolname::text,to_jsonb(pg_get_userbyid(m.roleid))
 from pg_auth_members m join api r on r.oid=m.member
 union all
 select case when has_any_column_privilege(r.oid,c.oid,'INSERT,UPDATE') or has_table_privilege(r.oid,c.oid,'DELETE,TRUNCATE')
 or c.relname='league_admins' then 'REVIEW' else 'INFO' end,
 'Effective privileges',r.rolname||' / '||c.relname,jsonb_build_object(
 'select',has_table_privilege(r.oid,c.oid,'SELECT'),'insert_any',has_any_column_privilege(r.oid,c.oid,'INSERT'),
 'update_any',has_any_column_privilege(r.oid,c.oid,'UPDATE'),'delete',has_table_privilege(r.oid,c.oid,'DELETE'),
 'maintain',has_table_privilege(r.oid,c.oid,'MAINTAIN'),'truncate',has_table_privilege(r.oid,c.oid,'TRUNCATE'),'acl',c.relacl,'kind',c.relkind)
 from rels c cross join api r
 union all
 select 'REVIEW','Column ACL',c.relname||'.'||a.attname,to_jsonb(a.attacl)
 from pg_attribute a join rels c on c.oid=a.attrelid where a.attacl is not null and not a.attisdropped
 union all
 select 'REVIEW','Default grants',pg_get_userbyid(d.defaclrole)::text,to_jsonb(d) from pg_default_acl d
 where d.defaclnamespace in (0,'public'::regnamespace)
 union all
 select case when p.prorettype='boolean'::regtype and not p.proretset and exists(
 select from api r where r.rolname='authenticated' and has_function_privilege(r.oid,p.oid,'execute'))
 then 'REVIEW' else 'STOP' end,'Admin predicate','public.is_league_admin()',
 jsonb_build_object('check','Verify auth.uid() checks protected league_admins membership, including inside security-definer calls. Never trust editable user metadata.')
 from (values(1)) dummy(x) left join pg_proc p on p.oid=to_regprocedure('public.is_league_admin()')
 union all
 select 'REVIEW','Functions and procedures',p.oid::regprocedure::text,jsonb_build_object(
 'owner',pg_get_userbyid(p.proowner),'security_definer',p.prosecdef,'settings',p.proconfig,'acl',p.proacl,
 'api_execute',(select jsonb_object_agg(r.rolname,has_function_privilege(r.oid,p.oid,'EXECUTE')) from api r),
 'definition',pg_get_functiondef(p.oid))
 from pg_proc p where p.pronamespace='public'::regnamespace and p.prokind in ('f','p')
 union all
 select 'REVIEW','Views',relname::text,jsonb_build_object('settings',reloptions,'definition',pg_get_viewdef(oid))
 from rels where relkind in ('v','m')
 union all
 select 'REVIEW','Existing upgrade objects',relname::text,to_jsonb('Check for prior migration before running'::text)
 from rels where relname in ('bd_awards','bd_commissioners')
)
select * from report order by case level when 'STOP' then 1 when 'REVIEW' then 2 else 3 end,section,object_name;
commit;
