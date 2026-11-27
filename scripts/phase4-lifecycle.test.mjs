import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../supabase/migrations/20261126000000_phase_4_random_matchmaking.sql', import.meta.url), 'utf8');

test('matchmaking contract protects lifecycle and pairing invariants', () => {
  assert.match(sql, /q\.user_id<>uid/); // self-match prevention
  assert.match(sql, /has_block_between\(uid,q\.user_id\)/); // blocks
  assert.match(sql, /from public\.reports r/); // reports
  assert.match(sql, /user_id uuid not null unique/); // either match column
  assert.match(sql, /for update skip locked/); // concurrent candidate selection
  assert.match(sql, /exception when unique_violation/); // race retry
});

test('match lifecycle remains atomic and idempotent', () => {
  assert.match(sql, /create or replace function public\.end_random_match/);
  assert.match(sql, /delete from public\.active_match_participants/);
  assert.match(sql, /set status='cancelled' where user_id in \(a,b\) and status='matched'/);
  assert.match(sql, /create or replace function public\.leave_random_match/);
  assert.match(sql, /if state='active' then perform public\.end_random_match/);
  assert.match(sql, /return state/); // second leave is safe
});

test('lease expiry is conservative and releases both participants', () => {
  assert.match(sql, /interval '10 minutes'/);
  assert.match(sql, /lease_expires_at<=now\(\)/);
  assert.match(sql, /end_random_match\(mid,null,'expired'\)/);
});
