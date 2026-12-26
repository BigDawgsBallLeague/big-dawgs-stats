-- Isolated disposable database ONLY. Reconstruct the audited 24 columns,
-- 14 constraints, 7 indexes and 6 policies. Auth identities are synthetic.
create role anon;
create role authenticated;
create role service_role bypassrls;
create role supabase_admin;
create schema auth;
create table auth.users(id uuid primary key);
insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
create table public.league_admins(user_id uuid primary key references auth.users(id) on delete cascade);
insert into league_admins values('00000000-0000-0000-0000-000000000001');
create function public.is_league_admin() returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.league_admins where user_id=auth.uid());
$$;
revoke all on function public.is_league_admin() from public,anon;
grant execute on function public.is_league_admin() to authenticated;
create table players(id uuid primary key default gen_random_uuid(),name text unique not null,
 jersey_number integer unique not null,active boolean not null default true);
create table games(id uuid primary key default gen_random_uuid(),game_date date not null default current_date,
 game_number integer not null,completed boolean not null default false,created_at timestamptz default now(),
 duration_minutes integer not null default 12,unique(game_date,game_number));
create table player_stats(game_id uuid references games(id) on delete cascade,player_id uuid references players(id),
 team text not null check(team in ('Black','White')),
 one_pm integer not null default 0,one_pa integer not null default 0,
 two_pm integer not null default 0,two_pa integer not null default 0,
 rebounds integer not null default 0,assists integer not null default 0,steals integer not null default 0,
 blocks integer not null default 0,turnovers integer not null default 0,
 -- CSV reports GENERATED ALWAYS but omits the expression. Use league rules.
 points integer generated always as (one_pm + 2*two_pm) stored,
 primary key(game_id,player_id),check(one_pm>=0 and one_pa>=one_pm),
 check(two_pm>=0 and two_pa>=two_pm),
 check(rebounds>=0 and assists>=0 and steals>=0 and blocks>=0 and turnovers>=0));
alter table games enable row level security;
alter table player_stats enable row level security;
alter table players enable row level security;
alter table league_admins enable row level security;
create policy "Admin manage games" on games for all to authenticated using(is_league_admin()) with check(is_league_admin());
create policy "Admin manage stats" on player_stats for all to authenticated using(is_league_admin()) with check(is_league_admin());
create policy "Admin manage players" on players for all to authenticated using(is_league_admin()) with check(is_league_admin());
create policy "Public game viewing" on games for select to anon,authenticated using(completed);
create policy "Public stats viewing" on player_stats for select to anon,authenticated using(exists(select from games g where g.id=player_stats.game_id and g.completed));
create policy "Public player viewing" on players for select to anon,authenticated using(true);
grant select,truncate,trigger,references,maintain on games,player_stats,players to anon;
grant all on games,player_stats,players to authenticated;
grant truncate,trigger,references,maintain on games,player_stats,players,league_admins to service_role;
alter default privileges for role postgres in schema public grant all on tables to postgres;
alter default privileges for role postgres in schema public grant truncate,trigger,references,maintain on tables to anon,authenticated,service_role;
alter default privileges for role postgres in schema public grant all on sequences to postgres;
alter default privileges for role postgres in schema public grant execute on functions to postgres;
alter default privileges for role supabase_admin in schema public grant all on tables to postgres,anon,authenticated,service_role;
alter default privileges for role supabase_admin in schema public grant all on sequences to postgres,anon,authenticated,service_role;
alter default privileges for role supabase_admin in schema public grant execute on functions to postgres,anon,authenticated,service_role;
insert into players(id,name,jersey_number)
 select ('10000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid,'Fixture '||i,i from generate_series(1,10)i;
insert into games(game_date,game_number,completed) values('2025-01-05',1,true),('2025-01-05',2,false);
insert into player_stats(game_id,player_id,team,two_pm,two_pa)
 select g.id,p.id,case when p.jersey_number<=5 then 'Black' else 'White' end,1,2 from games g cross join players p;
