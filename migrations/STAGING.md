# Complete staging migration

Review [the checklist](../RELEASE.md) first. Copy the entire block into the SQL editor of an isolated staging clone of the original database. Run once.

```sql
-- Big Dawgs Ball League | complete one-time migration for the original four-table schema.
-- First run preflight.sql, inspect all warnings, back up, and test on an isolated clone.
-- Confirm is_league_admin() uses auth.uid() and protected public.league_admins membership.
-- Existing RLS policies remain. Client writes switch to gated RPCs; pause old clients.
-- Membership edits require a trusted database operator. No user is promoted automatically.
-- After successful migration only, separately designate an existing administrator:
-- Use migrations/commissioner.sql separately after verifying the administrator UID.
begin;
set local lock_timeout='5s';
-- Abort before modifying a mismatched database.
do $$
declare t text; r text; c record;
begin
 if current_user <> 'postgres' then raise exception 'Run as postgres in the Supabase SQL Editor'; end if;
 if not exists(select from pg_proc where oid='public.is_league_admin()'::regprocedure
 and prosecdef and proowner='postgres'::regrole and 'search_path=""' = any(proconfig))
 or has_function_privilege('anon','public.is_league_admin()','execute')
 then raise exception 'Admin predicate security settings differ from audit'; end if;
 if not exists(select from pg_attribute where attrelid='public.player_stats'::regclass
 and attname='points' and attgenerated='s' and atttypid='integer'::regtype)
 then raise exception 'Expected stored generated integer points'; end if;
 if exists(select from public.player_stats where points is distinct from one_pm + 2*two_pm)
 then raise exception 'Existing points differ from the league formula'; end if;
 if (select prorettype from pg_proc where oid='public.is_league_admin()'::regprocedure)
 is distinct from 'boolean'::regtype then raise exception 'Expected boolean is_league_admin()'; end if;
 if not has_function_privilege('authenticated','public.is_league_admin()','execute')
 or (select proretset from pg_proc where oid='public.is_league_admin()'::regprocedure)
 then raise exception 'Expected an authenticated scalar admin predicate'; end if;
 if exists(select from pg_roles where rolname in ('anon','authenticated') and (rolsuper or rolbypassrls))
 then raise exception 'Unsafe API role'; end if;
 for c in select * from (values
 ('games','id','uuid'),('games','game_date','date'),('games','completed','bool'),
 ('games','game_number','int2 int4 int8'),('players','id','uuid'),('league_admins','user_id','uuid'),('games','duration_minutes','int4'),
 ('players','name','text varchar'),('players','active','bool'),('players','jersey_number','int2 int4 int8'),
 ('player_stats','game_id','uuid'),('player_stats','team','text varchar')
 ) v(tbl,col,types)
 union all select 'player_stats',k,'int2 int4 int8' from unnest(array[
 'one_pm','one_pa','two_pm','two_pa','rebounds','assists','steals','blocks','turnovers']) k
 loop
 if not exists(select from pg_attribute a join pg_type p on p.oid=a.atttypid
 where a.attrelid=('public.'||c.tbl)::regclass and a.attname=c.col and not a.attisdropped
 and p.typname=any(string_to_array(c.types,' '))) then
 raise exception 'Check column %.% (expected %)',c.tbl,c.col,c.types; end if;
 end loop;
 if (select atttypid from pg_attribute where attrelid='public.players'::regclass and attname='id')
 is distinct from (select atttypid from pg_attribute where attrelid='public.player_stats'::regclass and attname='player_id')
 then raise exception 'Player ID types must match'; end if;
 if not exists(select from pg_attribute where attrelid='public.players'::regclass and attname='id'
 and (atthasdef or attidentity<>'')) then raise exception 'Player ID needs a default'; end if;
 foreach t in array array['players','games','player_stats','league_admins'] loop
 if not (select relrowsecurity from pg_class where oid=('public.'||t)::regclass)
 then raise exception 'Review and enable RLS on % before migration',t; end if;
 -- Clients use gated RPCs for writes after cutover.
 execute format('revoke all privileges on public.%I from public,anon,authenticated',t);
 execute format('revoke truncate,trigger,references,maintain on public.%I from service_role',t);
 if t <> 'league_admins' then
 execute format('grant select on public.%I to anon, authenticated',t);
 end if;
 foreach r in array array['anon','authenticated'] loop
 if has_any_column_privilege(r,'public.'||t,'INSERT,UPDATE') or
 has_table_privilege(r,'public.'||t,'DELETE,TRUNCATE') then
 raise exception 'Check inherited or column write grants for % on %',r,t; end if;
 end loop;
 end loop;
end $$;
-- The audited postgres defaults give browser roles TRUNCATE even with RLS.
-- Limit this change to future postgres-created public tables. Do not alter managed owners.
alter default privileges for role postgres in schema public
 revoke all on tables from public,anon,authenticated;
alter default privileges for role postgres in schema public
 revoke truncate,trigger,references,maintain on tables from service_role;
alter table public.games add column bd_removed_at timestamptz;
create policy bd_visible_games on public.games as restrictive for select to anon,authenticated
using(completed and bd_removed_at is null);
create policy bd_visible_stats on public.player_stats as restrictive for select to anon,authenticated
using(exists(select from public.games g where g.id=player_stats.game_id and g.completed and g.bd_removed_at is null));
alter table public.players add column bd_photo text;
create table public.bd_commissioners(user_id uuid primary key references public.league_admins(user_id) on delete cascade);
alter table public.bd_commissioners enable row level security;
revoke all on public.bd_commissioners from public, anon, authenticated;
create table public.bd_awards(
 period text not null, title text not null, player_id text not null,
 reason text not null, approved_at timestamptz not null default now(),
 primary key(period,title));
alter table public.bd_awards enable row level security;
revoke all on public.bd_awards from public, anon, authenticated;
grant select on public.bd_awards to anon, authenticated;
create policy published_awards on public.bd_awards for select to anon, authenticated using(true);

create function public.bd_commissioner() returns boolean
language sql stable security definer set search_path='' as $$
 select public.is_league_admin() is true and exists(
 select from public.bd_commissioners where user_id=auth.uid())
$$;

create function public.bd_player(pid text, display_name text, jersey integer, enabled boolean, picture text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.is_league_admin() is not true then raise exception 'Admin required'; end if;
 if nullif(btrim(display_name),'') is null or jersey not between 0 and 999 or jersey is null or enabled is null
 or (picture is not null and (length(picture)>100000 or picture !~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'))
 then raise exception 'Invalid player'; end if;
 if pid is null then
 insert into public.players(name,jersey_number,active,bd_photo) values(btrim(display_name),jersey,enabled,picture);
 else
 update public.players set name=btrim(display_name),jersey_number=jersey,active=enabled,bd_photo=coalesce(picture,bd_photo) where id::text=pid;
 if not found then raise exception 'Player missing'; end if;
 end if;
end $$;

-- Internal helper. Only the two gated functions below may call it.
create function public.bd_lines(gid uuid, lines jsonb, correction boolean) returns void
language plpgsql set search_path='' as $$
declare r public.player_stats; n integer;
begin
 if jsonb_typeof(lines) is distinct from 'array' or jsonb_array_length(lines)=0 then raise exception 'Missing rows'; end if;
 n=jsonb_array_length(lines);
 if (select count(distinct player_id) from jsonb_populate_recordset(null::public.player_stats,lines))<>n
 then raise exception 'Duplicate or missing players'; end if;
 if correction then
 if (select count(*) from public.player_stats where game_id=gid)<>n then raise exception 'Roster mismatch'; end if;
 elsif n<>10 or (select count(*) from jsonb_array_elements(lines) x where x->>'team'='Black')<>5
 or (select count(*) from jsonb_array_elements(lines) x where x->>'team'='White')<>5 then raise exception 'Five per team required'; end if;
 for r in select * from jsonb_populate_recordset(null::public.player_stats,lines) loop
 if exists(select from unnest(array[r.one_pm,r.one_pa,r.two_pm,r.two_pa,r.rebounds,r.assists,r.steals,r.blocks,r.turnovers]) v where v is null or v<0)
 or r.one_pm>r.one_pa or r.two_pm>r.two_pa then raise exception 'Invalid box score'; end if;
 if correction then
 update public.player_stats set one_pm=r.one_pm,one_pa=r.one_pa,two_pm=r.two_pm,two_pa=r.two_pa,
 rebounds=r.rebounds,assists=r.assists,steals=r.steals,blocks=r.blocks,turnovers=r.turnovers
 where game_id=gid and player_id=r.player_id;
 if not found then raise exception 'Unknown game participant'; end if;
 else
 if not exists(select from public.players where id=r.player_id and active) then raise exception 'Inactive or missing player'; end if;
 insert into public.player_stats(game_id,player_id,team,one_pm,one_pa,two_pm,two_pa,rebounds,assists,steals,blocks,turnovers)
 values(gid,r.player_id,r.team,r.one_pm,r.one_pa,r.two_pm,r.two_pa,r.rebounds,r.assists,r.steals,r.blocks,r.turnovers);
 end if;
 end loop;
 if exists(select from public.player_stats where game_id=gid and points is distinct from one_pm+2*two_pm)
 then raise exception 'Generated score mismatch'; end if;
end $$;

create function public.bd_publish(gid uuid,played date,number_in_day integer,lines jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.is_league_admin() is not true then raise exception 'Admin required'; end if;
 if played is null or number_in_day is null or number_in_day<1 then raise exception 'Invalid game'; end if;
 perform pg_advisory_xact_lock(271227,number_in_day);
 if exists(select from public.games where id=gid or (game_date=played and game_number=number_in_day))
 then raise exception 'Game already exists. Refresh and verify before discarding draft.'; end if;
 insert into public.games(id,game_date,game_number,completed,duration_minutes) values(gid,played,number_in_day,false,12);
 perform public.bd_lines(gid,lines,false);
 update public.games set completed=true where id=gid;
end $$;

create function public.bd_correct(gid uuid,lines jsonb) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.is_league_admin() is not true then raise exception 'Admin required'; end if;
 perform from public.games where id=gid and completed for update;
 if not found then raise exception 'Published game required'; end if;
 perform public.bd_lines(gid,lines,true);
end $$;

create function public.bd_approve(award_period text,award_title text,winner text,explanation text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if public.bd_commissioner() is not true then raise exception 'Commissioner required'; end if;
 if nullif(btrim(explanation),'') is null or not (
 (award_period='' and award_title in ('Season MVP','Scoring champion','Rebounding champion','Assist champion','Steals champion','Blocks champion','Defensive Player of the Year','Most Improved Player','Best Win Percentage'))
 or (award_period ~ '^(2026-12|2027-0[1-6])$' and award_title in ('Monthly MVP','Offensive Player of the Month','Defensive Player of the Month')))
 then raise exception 'Invalid decision'; end if;
 if not exists(select from public.player_stats s join public.games g on g.id=s.game_id
 where g.completed and g.game_date between date '2026-12-27' and date '2027-06-13'
 and (award_period='' or to_char(g.game_date,'YYYY-MM')=award_period) and s.player_id::text=winner)
 then raise exception 'Winner must have played in period'; end if;
 insert into public.bd_awards(period,title,player_id,reason) values(award_period,award_title,winner,btrim(explanation))
 on conflict(period,title) do update set player_id=excluded.player_id,reason=excluded.reason,approved_at=now();
end $$;

create function public.bd_remove_game(gid uuid,removed boolean) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.is_league_admin() is not true then raise exception 'Admin required'; end if;
 update public.games set completed=not removed,
 bd_removed_at=case when removed then now() else null end
 where id=gid and ((removed and completed and bd_removed_at is null)
 or (not removed and not completed and bd_removed_at is not null));
 if not found then raise exception 'Game missing or state changed'; end if;
end $$;

create function public.bd_removed_games() returns table(id uuid,game_date date,game_number bigint)
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.is_league_admin() is not true then raise exception 'Admin required'; end if;
 return query select g.id,g.game_date,g.game_number::bigint from public.games g
 where g.bd_removed_at is not null and not g.completed order by g.bd_removed_at desc;
end $$;

revoke execute on function public.bd_lines(uuid,jsonb,boolean) from public,anon,authenticated;
revoke execute on function public.bd_removed_games,public.bd_remove_game,public.bd_player,public.bd_publish,public.bd_correct,public.bd_commissioner,public.bd_approve from public,anon;
grant execute on function public.bd_removed_games,public.bd_remove_game,public.bd_player,public.bd_publish,public.bd_correct,public.bd_commissioner,public.bd_approve to authenticated;
-- Fail closed on inherited grants, unexpected default ACLs or exposed private tables.
do $$
declare r text; t text;
begin
 foreach r in array array['anon','authenticated'] loop
 if has_schema_privilege(r,'public','CREATE') then raise exception 'Unexpected schema creation rights for %',r; end if;
 foreach t in array array['players','games','player_stats','league_admins','bd_awards','bd_commissioners'] loop
 if has_any_column_privilege(r,'public.'||t,'INSERT,UPDATE,REFERENCES')
 or has_table_privilege(r,'public.'||t,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
 or (t in ('league_admins','bd_commissioners') and has_any_column_privilege(r,'public.'||t,'SELECT'))
 then raise exception 'Unexpected privileges for % on %',r,t; end if;
 end loop;
 if has_function_privilege(r,'public.bd_lines(uuid,jsonb,boolean)','EXECUTE')
 or (r='anon' and exists(select from pg_proc where pronamespace='public'::regnamespace
 and left(proname,3)='bd_' and has_function_privilege(r,oid,'EXECUTE')))
 then raise exception 'Unexpected RPC access for %',r; end if;
 end loop;
end $$;
notify pgrst, 'reload schema';
commit;
```
