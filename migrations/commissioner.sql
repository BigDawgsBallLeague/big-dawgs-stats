-- Separate owner action after migration. Replace only the quoted placeholder.
begin;
do $$
declare selected_uid uuid := 'REPLACE-WITH-EXISTING-ADMIN-UUID';
begin
 if not exists(select from public.league_admins where user_id=selected_uid)
 then raise exception 'UID is not an existing league administrator'; end if;
 insert into public.bd_commissioners(user_id) values(selected_uid) on conflict do nothing;
end $$;
select user_id from public.bd_commissioners;
commit;
