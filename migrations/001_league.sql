-- Run once after reviewing README and taking a backup. All changes roll back on error.
begin;
alter table public.players add column bd_photo text;
create table public.bd_commissioners(user_id uuid primary key references auth.users(id));
alter table public.bd_commissioners enable row level security;
revoke all on public.bd_commissioners from anon, authenticated;
create table public.bd_awards(
 period text not null, title text not null, player_id text not null,
 reason text not null, approved_at timestamptz not null default now(),
 primary key(period,title));
alter table public.bd_awards enable row level security;
revoke all on public.bd_awards from anon, authenticated;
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
end $$;

create function public.bd_publish(gid uuid,played date,number_in_day integer,lines jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or public.is_league_admin() is not true then raise exception 'Admin required'; end if;
 if played is null or number_in_day is null or number_in_day<1 then raise exception 'Invalid game'; end if;
 perform pg_advisory_xact_lock(271227,number_in_day);
 if exists(select from public.games where id=gid or (game_date=played and game_number=number_in_day))
 then raise exception 'Game already exists. Refresh and verify before discarding draft.'; end if;
 insert into public.games(id,game_date,game_number,completed) values(gid,played,number_in_day,false);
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

revoke execute on function public.bd_lines(uuid,jsonb,boolean) from public,anon,authenticated;
revoke execute on function public.bd_player,public.bd_publish,public.bd_correct,public.bd_commissioner,public.bd_approve from public,anon;
grant execute on function public.bd_player,public.bd_publish,public.bd_correct,public.bd_commissioner,public.bd_approve to authenticated;
commit;
