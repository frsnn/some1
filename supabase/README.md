# ANON Supabase foundation

This directory contains **review-only** SQL migrations for ANON's persistent social and messaging foundation. Nothing in this directory is pushed automatically, and the mobile application does not yet read or write these tables.

## Migration

`migrations/20261125000000_phase_2_social_foundation.sql` is an additive migration. It creates:

- `profiles`: one persistent public-facing anonymous identity for every `auth.users` record.
- `friendships`: directed requests with a canonical-pair uniqueness index, so A→B and B→A cannot coexist.
- `conversations` and `conversation_members`: the source of truth for membership in random and direct conversations.
- `messages`: immutable message payloads with owner-only soft deletion; schema support exists for text, image, and voice messages.
- `match_queue` and `matches`: storage and constraints required by a later transactional matchmaking RPC.
- `blocks`: a private, directed block record that stops new friend requests and message sends.
- `reports` and `moderation_events`: separate reporting and server-only moderation audit records.

The migration also creates a profile for every existing `auth.users` row, then adds an `auth.users` trigger for future anonymous users. It does not delete or alter existing data.

## Constraints and indexes

- All identities and primary keys use UUIDs.
- `friendships` has a unique expression index over `least(requester_id, addressee_id)` and `greatest(...)`; requests cannot be duplicated in either direction.
- `conversation_members` uses `(conversation_id, user_id)` as its primary key; a user cannot join the same conversation twice.
- `match_queue.user_id` is its primary key; there is one queue row per user.
- Partial unique indexes on `matches.user_one_id` and `matches.user_two_id` allow only one active match per user.
- `matches.conversation_id` is unique, guaranteeing one match record per match conversation.
- Message, friendship, membership, report, moderation, block, and queue indexes support the policy checks and expected access paths.
- Triggers prevent identity-field changes, illegal friendship state transitions, changing conversation membership, and editing messages. A message can only be soft-deleted by its sender.

## RLS policy model

RLS is enabled on every user-facing table. There are no `USING (true)` policies.

- `profiles`: The user reads their own profile plus accepted friends and people sharing a conversation, and updates only their own profile. This keeps anonymous profile data inside the social graph.
- `friendships`: Participants read/delete; the requester creates; the addressee alone accepts or rejects. This enforces the request lifecycle.
- `conversations`: Members read only. Creation is reserved for a future secure RPC.
- `conversation_members`: Members read; a user advances only their own read marker. Membership cannot be client-created or reassigned.
- `messages`: Members read; a member can insert only as the authenticated sender; a sender can only soft-delete. A restrictive policy checks blocks before sends.
- `match_queue` and `matches`: User/participant reads only. Queue and match writes are reserved for the future transaction RPC.
- `blocks`: The blocker alone reads, creates, or deletes their block. A blocked party never sees the record.
- `reports`: The reporter alone reads or creates their report. A reported user cannot read it.
- `moderation_events`: No ordinary-client policy exists, so RLS denies all ordinary client access.

The migration supplies narrowly scoped `SECURITY DEFINER` predicates for conversation membership, friendship, shared conversations, blocks, and message-send permission. They exist only to avoid recursive RLS evaluation. Each function has `search_path = ''`, uses fully qualified table references, has its default `PUBLIC` execution grant revoked, and is granted only to `authenticated`.

## Future matchmaking RPC

Do not let a client choose a match. A future `SECURITY DEFINER` RPC should:

1. Validate `auth.uid()` and lock that user's queue row with `FOR UPDATE`.
2. Select a compatible waiting candidate with `FOR UPDATE SKIP LOCKED`.
3. Exclude both directions of `blocks`, anyone with an active match, and recently matched pairs.
4. Create a random `conversations` row, both `conversation_members` rows, and one `matches` row in the same transaction.
5. Mark or delete both queue rows atomically and return only the new conversation metadata.

The partial unique match indexes remain the final concurrency backstop if two requests race.

## Future presence design

Use Supabase Realtime Presence for ephemeral online state rather than writing every reconnect to PostgreSQL. Each signed-in client should track a presence payload on a user-scoped or friend-scoped channel; the payload must be derived from the authenticated session and never accepted as an arbitrary user ID.

Update `profiles.last_seen` only on controlled transitions such as app backgrounding, sign-out, or a debounced heartbeat (for example, no more than once every few minutes). Allow the client to update only its own profile through RLS. Multi-device presence should treat a user as online while at least one tracked presence remains and offline only after all presences leave or expire.

## Safe application procedure

1. Review the SQL migration in a pull request and test it against a non-production Supabase project first.
2. In the Supabase Dashboard, confirm **Auth → Providers → Anonymous** remains enabled.
3. Apply the migration through the Supabase CLI or Dashboard SQL Editor in a planned maintenance window. Do not use a client publishable key to apply SQL.
4. Confirm RLS is enabled for every listed table and inspect the generated profile for a test anonymous user.
5. Before adding app queries, test every policy with two anonymous users: unrelated users, friends, shared-conversation users, and a blocked pair.

No service-role key belongs in the Expo app. Any moderation operation, direct-conversation creation, or matchmaking transaction should be deployed as a reviewed server-side function with the least privilege necessary.
