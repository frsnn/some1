# ANON Supabase foundation

This directory contains the SQL migrations for ANON's persistent social, messaging, and random matchmaking backend.

## Migrations

Apply migrations in chronological order:

1. `migrations/20261125000000_phase_2_social_foundation.sql` — additive schema foundation:
   - `profiles`: one persistent public-facing anonymous identity for every `auth.users` record, provisioned via `auth.users` trigger (`handle_new_user`) and backfilled for existing users.
   - `friendships`: directed requests with a canonical-pair uniqueness index, so A→B and B→A cannot coexist.
   - `conversations` and `conversation_members`: source of truth for membership in random and direct conversations.
   - `messages`: immutable message payloads with owner-only soft deletion; schema support exists for text, image, and voice messages.
   - `match_queue` and `matches`: storage and constraints for random matchmaking.
   - `blocks`: private, directed block record that stops new friend requests, message sends, and matchmaking pairs.
   - `reports` and `moderation_events`: separate reporting and server-only moderation audit records.
2. `migrations/20261126000000_phase_4_random_matchmaking.sql` — transactional matchmaking lifecycle:
   - `active_match_participants`: single-active-match invariant with 10-minute server-time heartbeat leases.
   - `matches.ended_by_user_id` and `matches.ended_reason` (`left` | `expired`).
   - `SECURITY DEFINER` RPCs: `join_random_match`, `get_current_random_match`, `get_random_match_state`, `refresh_random_match_lease`, `cancel_random_match`, `leave_random_match`, plus internal helpers `end_random_match` and `expire_stale_random_matches`.
   - Adds `public.match_queue` and `public.matches` to `supabase_realtime`.
3. `migrations/20261126010000_phase_4_1_fix_matchmaking_rpc_ambiguity.sql` — hotfix qualifying `matches` columns (`m.id`, `m.conversation_id`) in `join_random_match` so they do not shadow `RETURNS TABLE` output names.
4. `migrations/20261126020000_phase_4_2_profiles_authenticated_grants.sql` — grants `SELECT, UPDATE` on `public.profiles` to `authenticated` while keeping RLS enabled.
5. `migrations/20261128000000_phase_4_3_matchmaking_grants_and_hardening.sql` — grants `SELECT` on `public.match_queue` and `public.matches` to `authenticated` (required for queue reconciliation and Realtime `postgres_changes` under RLS), fixes enum-cast lint warnings in `cancel_random_match` and `leave_random_match`, revokes direct execute privileges on internal trigger functions (`handle_new_user`, etc.), and reloads the PostgREST schema cache.
6. `migrations/20261128010000_phase_5_realtime_messages.sql` — grants `SELECT` on `public.conversations`, `SELECT, UPDATE` on `public.conversation_members`, and `SELECT, INSERT, UPDATE` on `public.messages` to `authenticated`, adds `public.messages` to `supabase_realtime`, and updates `can_send_message` to block inserts into ended/cancelled random matches.
7. `migrations/20261128020000_phase_6_friends_nicknames_and_nudges.sql` — grants authenticated privileges on `public.friendships`, creates owner-private `public.friend_aliases` and accepted-friend `public.nudges` with RLS, and adds `friendships` and `nudges` to `supabase_realtime`.
8. `migrations/20261128030000_phase_7_direct_chat_invites.sql` — adds `public.chat_invites` (in `supabase_realtime`) and the `start_friend_chat_invite` RPC to reuse one persistent `direct` conversation per friend pair so message history is preserved.
9. `migrations/20261128040000_phase_8_match_drawings.sql` — adds `public.match_drawings` (in `supabase_realtime`) with conversation-member RLS to store synchronized intro drawings and live ready status before chat.
10. `migrations/20261128050000_phase_9_some1_rebrand_and_nudge_cooldown.sql` — updates `handle_new_user` and existing default profiles to `someXXXXXX` handles, and enforces a 1-hour per-friend cooldown on `public.nudges`.
11. `migrations/20261128060000_phase_10_settings_safety_and_push.sql` — adds persistent `public.user_settings`, `public.push_tokens` + `pg_net` Expo Push triggers (`nudges`, `chat_invites`, `matches`), and `SECURITY DEFINER` moderation RPCs (`block_user`, `unblock_user`, `list_blocked_users`, `submit_user_report`, `list_recent_contacts`).
12. `migrations/20261128070000_phase_11_synchronized_draw_intro.sql` — adds `user_one_intro_at`, `user_two_intro_at`, and `intro_started_at` on `public.matches` plus `sync_match_intro` RPC so both matched users reveal the icebreaker prompt, count down 45s, and enter chat simultaneously.
13. `migrations/20261128080000_phase_12_chat_media_voice_and_message_push.sql` — provisions the private `chat-media` Supabase Storage bucket with conversation-member RLS policies for photos and voice messages, plus `on_message_push_notify` trigger on `public.messages`.
14. `migrations/20261129000000_phase_13_admin_telemetry_and_push_fixes.sql` — adds `public.system_error_logs` (`log_client_error`), `public.push_dispatch_logs` linked to `net._http_response`, `register_push_token` device deduplication, `on_friendship_push_notify` trigger, and server-authenticated hidden Admin Console RPCs (`admin_login`, `admin_get_overview`, `admin_update_report`, `admin_resolve_error_log`, `admin_send_test_push`, `admin_change_passcode`).
15. `migrations/20261129030000_phase_14_admin_chat_inspector.sql` — adds `admin_get_conversation_details` (messages, drawings, reports), `is_active_admin` Storage policy for viewing reported chat media/voice in Admin Console, and `admin_get_waiting_queue_diagnostics`.
16. `migrations/20261129040000_phase_15_admin_user_bans.sql` — adds `public.user_bans` (in `supabase_realtime`), `is_user_banned`, `get_my_ban_status`, `admin_ban_user`, `admin_unban_user`, and server-side ban enforcement across matchmaking, messaging, friendships, nudges, and direct invites.

## Constraints and indexes

- All identities and primary keys use UUIDs.
- `friendships` has a unique expression index over `least(requester_id, addressee_id)` and `greatest(...)`; requests cannot be duplicated in either direction.
- `conversation_members` uses `(conversation_id, user_id)` as its primary key; a user cannot join the same conversation twice.
- `match_queue.user_id` is its primary key; there is one queue row per user.
- Partial unique indexes on `matches.user_one_id` and `matches.user_two_id` plus `active_match_participants(user_id)` allow only one active match per user.
- `matches.conversation_id` is unique, guaranteeing one match record per match conversation.
- Triggers prevent identity-field changes, illegal friendship state transitions, changing conversation membership, and editing messages. A message can only be soft-deleted by its sender.

## RLS policy and grant model

RLS is enabled on every user-facing table. There are no `USING (true)` policies. Base table privileges are granted narrowly as each feature is connected to the client:

- `profiles`: `authenticated` has `SELECT, UPDATE`. Users read their own profile plus accepted friends and people sharing a conversation (excluding blocked pairs), and update only their own profile.
- `match_queue` and `matches`: `authenticated` has `SELECT` only (own queue row / own matches) to support reconciliation and Realtime subscriptions. All writes are owned by `SECURITY DEFINER` matchmaking RPCs.
- `active_match_participants`: server-only; no client grants or policies.
- `conversations`, `conversation_members`, `messages`, `friendships`, `blocks`, `reports`: RLS policies are in place; base table grants and Realtime publications (e.g. `public.messages`) should be added when their respective client flows are wired.
- `moderation_events`: no ordinary-client policy or grant exists, so RLS denies all ordinary client access.

Narrowly scoped `SECURITY DEFINER` predicates (`is_conversation_member`, `are_accepted_friends`, `have_shared_conversation`, `has_block_between`, `can_send_message`) avoid recursive RLS evaluation. Each function uses `search_path = ''`, fully qualified table references, and restricts execution to `authenticated`.

## Matchmaking RPC behavior

All matchmaking mutations execute transactionally on the server:

1. Validate `auth.uid()` and input interest bounds (at most 12 items, 1–32 trimmed chars).
2. Expire stale active matches (10-minute missed heartbeat lease) and stale waiting queue rows (15 minutes).
3. Recover an existing active match if the caller already has one.
4. Select a compatible waiting candidate with `FOR UPDATE SKIP LOCKED`, prioritizing shared interests (`&&`), while excluding self-matches, bidirectional blocks, reports in either direction, users with active matches, and pairs matched within the last 24 hours.
5. Atomically create a `random` conversation, both `conversation_members` rows, one `matches` row, both `active_match_participants` lease rows, and update both `match_queue` rows to `matched`.

## Future presence design

Use Supabase Realtime Presence for ephemeral online state rather than writing every reconnect to PostgreSQL. Update `profiles.last_seen` only on controlled transitions such as app backgrounding, sign-out, or a debounced heartbeat.

## Verification procedure

1. Confirm **Auth → Providers → Anonymous** is enabled in the Supabase Dashboard.
2. Push migrations in order (`npx supabase db push --remote`) and run `npx supabase db lint --remote`.
3. Run the SQL contract tests: `node --test scripts/phase4-lifecycle.test.mjs`.
4. Run the live two-anonymous-user matchmaking verification against a non-production project: `node scripts/test-matchmaking-live.mjs`.

No service-role key belongs in the Expo app.
