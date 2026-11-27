-- ANON Phase 4: transactional random matching with participant leases.
-- A foreground chat renews its lease every two minutes. A match expires only
-- when either participant has missed ten minutes of server-time heartbeats.

create table public.active_match_participants (
  match_id uuid not null references public.matches(id) on delete cascade,
  user_id uuid not null unique references auth.users(id) on delete cascade,
  lease_expires_at timestamptz not null,
  primary key (match_id, user_id)
);
create index active_match_participants_lease_idx on public.active_match_participants (lease_expires_at);
alter table public.active_match_participants enable row level security;

do $$ begin
  if exists (select 1 from (select user_one_id user_id from public.matches where status='active' union all select user_two_id from public.matches where status='active') users group by user_id having count(*) > 1) then
    raise exception 'Cannot install active-match invariant: overlapping active matches exist';
  end if;
end $$;
insert into public.active_match_participants (match_id,user_id,lease_expires_at)
select matches.id, users.user_id, now() + interval '10 minutes'
from public.matches cross join lateral (values (matches.user_one_id),(matches.user_two_id)) users(user_id)
where matches.status='active';
alter table public.matches add column ended_by_user_id uuid references auth.users(id) on delete set null, add column ended_reason text check (ended_reason in ('left','expired') or ended_reason is null);

create or replace function public.end_random_match(p_match_id uuid,p_actor uuid,p_reason text) returns boolean language plpgsql security definer set search_path='' as $$
declare a uuid; b uuid;
begin
  if p_reason not in ('left','expired') or (p_reason='left' and p_actor is null) or (p_reason='expired' and p_actor is not null) then raise exception 'Invalid match end'; end if;
  select user_one_id,user_two_id into a,b from public.matches where id=p_match_id and status='active' for update;
  if a is null then return false; end if;
  update public.matches set status='ended',ended_at=now(),ended_by_user_id=p_actor,ended_reason=p_reason where id=p_match_id;
  delete from public.active_match_participants where match_id=p_match_id;
  update public.match_queue set status='cancelled' where user_id in (a,b) and status='matched';
  return true;
end $$;

create or replace function public.expire_stale_random_matches() returns void language plpgsql security definer set search_path='' as $$
declare mid uuid;
begin
  for mid in select m.id from public.matches m where m.status='active' and exists (select 1 from public.active_match_participants p where p.match_id=m.id and p.lease_expires_at<=now()) for update skip locked loop
    perform public.end_random_match(mid,null,'expired');
  end loop;
end $$;

create or replace function public.join_random_match(p_selected_interests text[] default '{}'::text[]) returns table(queue_status public.match_queue_status,match_id uuid,conversation_id uuid,partner_id uuid) language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); candidate uuid; mid uuid; cid uuid; partner uuid; interests text[]:=coalesce(p_selected_interests,'{}'::text[]);
begin
 if uid is null then raise exception 'Authentication is required'; end if;
 if cardinality(interests)>12 or exists(select 1 from unnest(interests) i where char_length(trim(i)) not between 1 and 32) then raise exception 'Selected interests are invalid'; end if;
 perform public.expire_stale_random_matches();
 update public.match_queue set status='cancelled' where status='waiting' and queued_at<now()-interval '15 minutes';
 select id,conversation_id,case when user_one_id=uid then user_two_id else user_one_id end into mid,cid,partner from public.matches where status='active' and uid in (user_one_id,user_two_id) order by created_at desc limit 1 for update;
 if found then return query select 'matched'::public.match_queue_status,mid,cid,partner; return; end if;
 insert into public.match_queue(user_id,status,selected_interests,queued_at) values(uid,'waiting',interests,now()) on conflict(user_id) do update set status='waiting',selected_interests=excluded.selected_interests,queued_at=excluded.queued_at where public.match_queue.status<>'matched';
 select id,conversation_id,case when user_one_id=uid then user_two_id else user_one_id end into mid,cid,partner from public.matches where status='active' and uid in (user_one_id,user_two_id) order by created_at desc limit 1 for update;
 if found then return query select 'matched'::public.match_queue_status,mid,cid,partner; return; end if;
 select q.user_id into candidate from public.match_queue q where q.status='waiting' and q.user_id<>uid and q.queued_at>=now()-interval '15 minutes' and not public.has_block_between(uid,q.user_id) and not exists(select 1 from public.reports r where (r.reporter_id=uid and r.reported_user_id=q.user_id) or (r.reporter_id=q.user_id and r.reported_user_id=uid)) and not exists(select 1 from public.matches m where m.status='active' and q.user_id in(m.user_one_id,m.user_two_id)) and not exists(select 1 from public.matches m where m.created_at>=now()-interval '24 hours' and ((m.user_one_id=uid and m.user_two_id=q.user_id) or (m.user_two_id=uid and m.user_one_id=q.user_id))) order by case when q.selected_interests && interests then 0 else 1 end,q.queued_at limit 1 for update skip locked;
 if candidate is null then return query select 'waiting'::public.match_queue_status,null::uuid,null::uuid,null::uuid; return; end if;
 insert into public.conversations(type) values('random') returning id into cid;
 insert into public.conversation_members(conversation_id,user_id) values(cid,uid),(cid,candidate);
 insert into public.matches(user_one_id,user_two_id,conversation_id,status) values(uid,candidate,cid,'active') returning id into mid;
 insert into public.active_match_participants(match_id,user_id,lease_expires_at) values(mid,uid,now()+interval '10 minutes'),(mid,candidate,now()+interval '10 minutes');
 update public.match_queue set status='matched' where user_id in(uid,candidate);
 return query select 'matched'::public.match_queue_status,mid,cid,candidate;
exception when unique_violation then raise exception 'Matchmaking request conflicted; please retry'; end $$;

create or replace function public.get_current_random_match() returns table(match_id uuid,conversation_id uuid,partner_id uuid) language plpgsql security definer set search_path='' as $$ begin if auth.uid() is null then raise exception 'Authentication is required'; end if; perform public.expire_stale_random_matches(); return query select m.id,m.conversation_id,case when m.user_one_id=auth.uid() then m.user_two_id else m.user_one_id end from public.matches m where m.status='active' and auth.uid() in(m.user_one_id,m.user_two_id) order by m.created_at desc limit 1; end $$;
create or replace function public.get_random_match_state(p_conversation_id uuid) returns table(match_id uuid,match_status public.match_status,ended_by_user_id uuid,ended_reason text) language plpgsql security definer set search_path='' as $$ begin if auth.uid() is null then raise exception 'Authentication is required'; end if; perform public.expire_stale_random_matches(); return query select m.id,m.status,m.ended_by_user_id,m.ended_reason from public.matches m where m.conversation_id=p_conversation_id and auth.uid() in(m.user_one_id,m.user_two_id); end $$;
create or replace function public.refresh_random_match_lease(p_conversation_id uuid) returns public.match_status language plpgsql security definer set search_path='' as $$ declare uid uuid:=auth.uid(); mid uuid; state public.match_status; begin if uid is null then raise exception 'Authentication is required'; end if; perform public.expire_stale_random_matches(); select id,status into mid,state from public.matches where conversation_id=p_conversation_id and uid in(user_one_id,user_two_id) for update; if mid is null then raise exception 'Match not found for authenticated user'; end if; if state='active' then update public.active_match_participants set lease_expires_at=now()+interval '10 minutes' where match_id=mid and user_id=uid; if not found then raise exception 'Active match lease is missing'; end if; end if; return state; end $$;
create or replace function public.cancel_random_match() returns public.match_queue_status language plpgsql security definer set search_path='' as $$ declare uid uuid:=auth.uid(); state public.match_queue_status; begin if uid is null then raise exception 'Authentication is required'; end if; perform public.expire_stale_random_matches(); update public.match_queue set status='cancelled' where user_id=uid and status='waiting' returning status into state; if state is not null then return state; end if; if exists(select 1 from public.matches where status='active' and uid in(user_one_id,user_two_id)) then return 'matched'; end if; return 'cancelled'; end $$;
create or replace function public.leave_random_match(p_conversation_id uuid) returns public.match_status language plpgsql security definer set search_path='' as $$ declare uid uuid:=auth.uid(); mid uuid; state public.match_status; begin if uid is null then raise exception 'Authentication is required'; end if; perform public.expire_stale_random_matches(); select id,status into mid,state from public.matches where conversation_id=p_conversation_id and uid in(user_one_id,user_two_id) for update; if mid is null then raise exception 'Match not found for authenticated user'; end if; if state='active' then perform public.end_random_match(mid,uid,'left'); return 'ended'; end if; return state; end $$;

do $$ begin if exists(select 1 from pg_publication where pubname='supabase_realtime') then if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='match_queue') then alter publication supabase_realtime add table public.match_queue; end if; if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='matches') then alter publication supabase_realtime add table public.matches; end if; end if; end $$;
revoke all on function public.end_random_match(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.expire_stale_random_matches() from public,anon,authenticated;
revoke all on function public.join_random_match(text[]) from public,anon;
revoke all on function public.get_current_random_match() from public,anon;
revoke all on function public.get_random_match_state(uuid) from public,anon;
revoke all on function public.refresh_random_match_lease(uuid) from public,anon;
revoke all on function public.cancel_random_match() from public,anon;
revoke all on function public.leave_random_match(uuid) from public,anon;
grant execute on function public.join_random_match(text[]) to authenticated;
grant execute on function public.get_current_random_match() to authenticated;
grant execute on function public.get_random_match_state(uuid) to authenticated;
grant execute on function public.refresh_random_match_lease(uuid) to authenticated;
grant execute on function public.cancel_random_match() to authenticated;
grant execute on function public.leave_random_match(uuid) to authenticated;
