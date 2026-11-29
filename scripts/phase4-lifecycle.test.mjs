import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const phase4Sql = readFileSync(new URL('../supabase/migrations/20261126000000_phase_4_random_matchmaking.sql', import.meta.url), 'utf8');
const phase41Sql = readFileSync(new URL('../supabase/migrations/20261126010000_phase_4_1_fix_matchmaking_rpc_ambiguity.sql', import.meta.url), 'utf8');
const phase42Sql = readFileSync(new URL('../supabase/migrations/20261126020000_phase_4_2_profiles_authenticated_grants.sql', import.meta.url), 'utf8');
const phase43Sql = readFileSync(new URL('../supabase/migrations/20261128000000_phase_4_3_matchmaking_grants_and_hardening.sql', import.meta.url), 'utf8');
const phase5Sql = readFileSync(new URL('../supabase/migrations/20261128010000_phase_5_realtime_messages.sql', import.meta.url), 'utf8');
const phase9Sql = readFileSync(new URL('../supabase/migrations/20261128050000_phase_9_some1_rebrand_and_nudge_cooldown.sql', import.meta.url), 'utf8');
const phase10Sql = readFileSync(new URL('../supabase/migrations/20261128060000_phase_10_settings_safety_and_push.sql', import.meta.url), 'utf8');
const phase11Sql = readFileSync(new URL('../supabase/migrations/20261128070000_phase_11_synchronized_draw_intro.sql', import.meta.url), 'utf8');
const phase12Sql = readFileSync(new URL('../supabase/migrations/20261128080000_phase_12_chat_media_voice_and_message_push.sql', import.meta.url), 'utf8');
const phase13Sql = readFileSync(new URL('../supabase/migrations/20261129000000_phase_13_admin_telemetry_and_push_fixes.sql', import.meta.url), 'utf8');
const phase14Sql = readFileSync(new URL('../supabase/migrations/20261129030000_phase_14_admin_chat_inspector.sql', import.meta.url), 'utf8');
const phase15Sql = readFileSync(new URL('../supabase/migrations/20261129040000_phase_15_admin_user_bans.sql', import.meta.url), 'utf8');
const drawingsTs = readFileSync(new URL('../src/lib/drawings.ts', import.meta.url), 'utf8');

test('matchmaking contract protects lifecycle and pairing invariants', () => {
  assert.match(phase4Sql, /q\.user_id<>uid/); // self-match prevention
  assert.match(phase4Sql, /has_block_between\(uid,q\.user_id\)/); // blocks
  assert.match(phase4Sql, /from public\.reports r/); // reports
  assert.match(phase4Sql, /user_id uuid not null unique/); // either match column
  assert.match(phase4Sql, /for update skip locked/); // concurrent candidate selection
  assert.match(phase4Sql, /exception when unique_violation/); // race retry
});

test('match lifecycle remains atomic and idempotent', () => {
  assert.match(phase4Sql, /create or replace function public\.end_random_match/);
  assert.match(phase4Sql, /delete from public\.active_match_participants/);
  assert.match(phase4Sql, /set status='cancelled' where user_id in \(a,b\) and status='matched'/);
  assert.match(phase4Sql, /create or replace function public\.leave_random_match/);
  assert.match(phase4Sql, /if state='active' then perform public\.end_random_match/);
  assert.match(phase4Sql, /return state/); // second leave is safe
});

test('lease expiry is conservative and releases both participants', () => {
  assert.match(phase4Sql, /interval '10 minutes'/);
  assert.match(phase4Sql, /lease_expires_at<=now\(\)/);
  assert.match(phase4Sql, /end_random_match\(mid,null,'expired'\)/);
});

test('phase 4.1 hotfix qualifies matches columns to prevent RETURNS TABLE ambiguity', () => {
  assert.match(phase41Sql, /select m\.id,m\.conversation_id,/);
  assert.match(phase41Sql, /from public\.matches m where m\.status='active'/);
  assert.doesNotMatch(phase41Sql, /select id,conversation_id,/);
});

test('phase 4.2 and 4.3 grant narrow authenticated read/update privileges and lock trigger functions', () => {
  assert.match(phase42Sql, /grant select, update on table public\.profiles to authenticated;/);
  assert.match(phase43Sql, /grant select on table public\.match_queue to authenticated;/);
  assert.match(phase43Sql, /grant select on table public\.matches to authenticated;/);
  assert.match(phase43Sql, /revoke all on function public\.handle_new_user\(\) from public, anon, authenticated;/);
  assert.match(phase43Sql, /return 'matched'::public\.match_queue_status;/);
  assert.match(phase43Sql, /return 'ended'::public\.match_status;/);
  assert.match(phase43Sql, /notify pgrst, 'reload schema';/);
});

test('phase 5 grants message access, adds messages to realtime, and guards ended matches', () => {
  assert.match(phase5Sql, /grant select, insert, update on table public\.messages to authenticated;/);
  assert.match(phase5Sql, /alter publication supabase_realtime add table public\.messages;/);
  assert.match(phase5Sql, /m\.status <> 'active'/);
});

test('phase 9 provisions someXXXXXX handles and enforces 1-hour nudge cooldown', () => {
  assert.match(phase9Sql, /'some' \|\| digits/);
  assert.match(phase9Sql, /interval '1 hour'/);
  assert.match(phase9Sql, /NUDGE_COOLDOWN_ACTIVE/);
  assert.match(phase9Sql, /revoke all on function public\.handle_new_user\(\) from public, anon, authenticated;/);
});

test('phase 10 adds user_settings, push dispatcher, safety RPCs, and 40+ drawing prompts', () => {
  assert.match(phase10Sql, /create table public\.user_settings/);
  assert.match(phase10Sql, /create table public\.push_tokens/);
  assert.match(phase10Sql, /create or replace function public\.block_user/);
  assert.match(phase10Sql, /create or replace function public\.unblock_user/);
  assert.match(phase10Sql, /create or replace function public\.list_blocked_users/);
  assert.match(phase10Sql, /create or replace function public\.submit_user_report/);
  assert.match(phase10Sql, /grant execute on function public\.block_user\(uuid, uuid\) to authenticated;/);

  const promptMatches = drawingsTs.match(/^\s*'[^']+\??\.?',$/gm) ?? [];
  assert.ok(promptMatches.length >= 40, `Expected at least 40 drawing prompts, found ${promptMatches.length}`);
});

test('phase 11 synchronizes dual-arrival intro_started_at on matches', () => {
  assert.match(phase11Sql, /add column if not exists intro_started_at timestamptz/);
  assert.match(phase11Sql, /create or replace function public\.sync_match_intro/);
  assert.match(phase11Sql, /for update/);
  assert.match(phase11Sql, /grant execute on function public\.sync_match_intro\(uuid\) to authenticated;/);
});

test('phase 12 provisions private chat-media bucket, member RLS, and message push trigger', () => {
  assert.match(phase12Sql, /insert into storage\.buckets/);
  assert.match(phase12Sql, /'chat-media'/);
  assert.match(phase12Sql, /create policy chat_media_select_members on storage\.objects/);
  assert.match(phase12Sql, /create policy chat_media_insert_sender on storage\.objects/);
  assert.match(phase12Sql, /create or replace function public\.on_message_push_notify/);
});

test('phase 13 adds telemetry, push diagnostics, friendship push trigger, and server-authenticated admin RPCs', () => {
  assert.match(phase13Sql, /create table if not exists public\.system_error_logs/);
  assert.match(phase13Sql, /create or replace function public\.log_client_error/);
  assert.match(phase13Sql, /create or replace function public\.register_push_token/);
  assert.match(phase13Sql, /create or replace function public\.on_friendship_push_notify/);
  assert.match(phase13Sql, /create table if not exists public\.admin_config/);
  assert.match(phase13Sql, /create table if not exists public\.admin_sessions/);
  assert.match(phase13Sql, /create or replace function public\.verify_admin_session/);
  assert.match(phase13Sql, /revoke all on function public\.verify_admin_session\(text\) from public, anon, authenticated;/);
  assert.match(phase13Sql, /create or replace function public\.admin_login/);
  assert.match(phase13Sql, /create or replace function public\.admin_get_overview/);
});

test('phase 14 adds admin conversation inspector, admin media storage policy, and queue diagnostics', () => {
  assert.match(phase14Sql, /create or replace function public\.is_active_admin/);
  assert.match(phase14Sql, /create policy chat_media_select_admin on storage\.objects/);
  assert.match(phase14Sql, /create or replace function public\.admin_get_conversation_details/);
  assert.match(phase14Sql, /create or replace function public\.admin_get_waiting_queue_diagnostics/);
});

test('phase 15 adds timed and permanent user_bans, admin ban RPCs, and server-side ban enforcement', () => {
  assert.match(phase15Sql, /create table if not exists public\.user_bans/);
  assert.match(phase15Sql, /create or replace function public\.is_user_banned/);
  assert.match(phase15Sql, /create or replace function public\.get_my_ban_status/);
  assert.match(phase15Sql, /create or replace function public\.admin_ban_user/);
  assert.match(phase15Sql, /create or replace function public\.admin_unban_user/);
  assert.match(phase15Sql, /if public\.is_user_banned\(uid\) then/);
});
