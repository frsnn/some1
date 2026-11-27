-- Phase 4.1 hotfix: qualify matches columns that shadow RETURNS TABLE fields.
-- The original Phase 4 migration is already deployed and is intentionally not
-- modified. This replaces only the affected server-owned RPC.
create or replace function public.join_random_match(p_selected_interests text[] default '{}'::text[]) returns table(queue_status public.match_queue_status,match_id uuid,conversation_id uuid,partner_id uuid) language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); candidate uuid; mid uuid; cid uuid; partner uuid; interests text[]:=coalesce(p_selected_interests,'{}'::text[]);
begin
 if uid is null then raise exception 'Authentication is required'; end if;
 if cardinality(interests)>12 or exists(select 1 from unnest(interests) i where char_length(trim(i)) not between 1 and 32) then raise exception 'Selected interests are invalid'; end if;
 perform public.expire_stale_random_matches();
 update public.match_queue set status='cancelled' where status='waiting' and queued_at<now()-interval '15 minutes';
 select m.id,m.conversation_id,case when m.user_one_id=uid then m.user_two_id else m.user_one_id end into mid,cid,partner from public.matches m where m.status='active' and uid in (m.user_one_id,m.user_two_id) order by m.created_at desc limit 1 for update;
 if found then return query select 'matched'::public.match_queue_status,mid,cid,partner; return; end if;
 insert into public.match_queue(user_id,status,selected_interests,queued_at) values(uid,'waiting',interests,now()) on conflict(user_id) do update set status='waiting',selected_interests=excluded.selected_interests,queued_at=excluded.queued_at where public.match_queue.status<>'matched';
 select m.id,m.conversation_id,case when m.user_one_id=uid then m.user_two_id else m.user_one_id end into mid,cid,partner from public.matches m where m.status='active' and uid in (m.user_one_id,m.user_two_id) order by m.created_at desc limit 1 for update;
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
