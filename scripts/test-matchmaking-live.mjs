import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

function loadEnvLocal() {
  const raw = readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
  const env = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    env[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return env;
}

const env = loadEnvLocal();
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.EXPO_PUBLIC_SUPABASE_KEY ?? env.EXPO_PUBLIC_SUPABASE_KEY;

assert.ok(supabaseUrl && supabaseKey, 'Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_KEY');

function createAnonClient() {
  return createClient(supabaseUrl, supabaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function waitForEvent(subscribeFn, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Timed out waiting for Realtime event after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    subscribeFn(
      (payload) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(payload);
        }
      },
      (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      },
    );
  });
}

function firstRow(data) {
  return Array.isArray(data) ? data[0] : data;
}

async function run() {
  const clientA = createAnonClient();
  const clientB = createAnonClient();
  const channels = [];

  try {
    console.log('1. Signing in two independent anonymous users...');
    const [signInA, signInB] = await Promise.all([
      clientA.auth.signInAnonymously(),
      clientB.auth.signInAnonymously(),
    ]);
    assert.ifError(signInA.error);
    assert.ifError(signInB.error);
    const userA = signInA.data.user;
    const userB = signInB.data.user;
    assert.ok(userA?.id && userB?.id && userA.id !== userB.id, 'Expected two distinct anonymous users');
    if (signInA.data.session?.access_token) {
      await clientA.realtime.setAuth(signInA.data.session.access_token);
    }
    if (signInB.data.session?.access_token) {
      await clientB.realtime.setAuth(signInB.data.session.access_token);
    }
    console.log(`   User A: ${userA.id}`);
    console.log(`   User B: ${userB.id}`);

    console.log('2. Verifying auto-provisioned profiles & narrow RLS...');
    const [profA, profB, crossRead] = await Promise.all([
      clientA.from('profiles').select('id, nickname').eq('id', userA.id).single(),
      clientB.from('profiles').select('id, nickname').eq('id', userB.id).single(),
      clientA.from('profiles').select('id, nickname').eq('id', userB.id).maybeSingle(),
    ]);
    assert.ifError(profA.error);
    assert.ifError(profB.error);
    assert.ifError(crossRead.error);
    assert.ok(profA.data.nickname, 'User A profile nickname should exist');
    assert.ok(profB.data.nickname, 'User B profile nickname should exist');
    assert.match(profA.data.nickname, /^some\d{6}$/, 'User A nickname must follow someXXXXXX format');
    assert.match(profB.data.nickname, /^some\d{6}$/, 'User B nickname must follow someXXXXXX format');
    assert.equal(crossRead.data, null, 'Unrelated users must not read each other profiles before matching');
    console.log(`   Profiles OK: A="${profA.data.nickname}", B="${profB.data.nickname}", cross-read blocked.`);

    console.log('3. Testing queue join -> own queue read -> cancel...');
    const join1 = await clientA.rpc('join_random_match', { p_selected_interests: ['Müzik', 'Gece sohbeti'] });
    assert.ifError(join1.error);
    const join1Row = firstRow(join1.data);
    assert.equal(join1Row.queue_status, 'waiting', 'First user in empty queue should wait');

    const ownQueue = await clientA.from('match_queue').select('status').maybeSingle();
    assert.ifError(ownQueue.error);
    assert.equal(ownQueue.data?.status, 'waiting', 'User A should read own waiting queue status');

    const crossQueue = await clientB.from('match_queue').select('user_id, status').eq('user_id', userA.id).maybeSingle();
    assert.ifError(crossQueue.error);
    assert.equal(crossQueue.data, null, 'User B must not see User A queue row');

    const cancel1 = await clientA.rpc('cancel_random_match');
    assert.ifError(cancel1.error);
    assert.equal(cancel1.data, 'cancelled', 'Cancel should return cancelled');
    console.log('   Join, own-read, RLS isolation, and cancel OK.');

    console.log('4. Subscribing User A to match_queue Realtime and matching with User B...');
    let resolveSubA;
    const subAReady = new Promise((res) => { resolveSubA = res; });

    const queueMatchedPromise = waitForEvent((onEvent, onError) => {
      const ch = clientA
        .channel(`test-match-queue:${userA.id}`)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'match_queue', filter: `user_id=eq.${userA.id}` },
          (payload) => {
            if (payload.new?.status === 'matched') onEvent(payload.new);
          },
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') resolveSubA();
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            onError(new Error(`match_queue channel failed: ${status}`));
          }
        });
      channels.push({ client: clientA, ch });
    });

    await subAReady;

    const joinA2 = await clientA.rpc('join_random_match', { p_selected_interests: ['Müzik', 'Kitaplar'] });
    assert.ifError(joinA2.error);
    assert.equal(firstRow(joinA2.data).queue_status, 'waiting');

    const joinB = await clientB.rpc('join_random_match', { p_selected_interests: ['Müzik'] });
    assert.ifError(joinB.error);
    const matchB = firstRow(joinB.data);
    assert.equal(matchB.queue_status, 'matched', 'User B should match immediately with User A');
    assert.equal(matchB.partner_id, userA.id, 'User B partner should be User A');
    assert.ok(matchB.match_id && matchB.conversation_id, 'Match ID and Conversation ID required');

    const realtimeQueueRow = await queueMatchedPromise;
    assert.equal(realtimeQueueRow.status, 'matched', 'User A should receive Realtime match_queue UPDATE');
    console.log(`   Matched! conversationId=${matchB.conversation_id}, Realtime queue event delivered.`);

    console.log('5. Verifying get_current_random_match, shared-conversation profile read, and lease refresh...');
    const [currA, currB, partnerProfileA, partnerProfileB, leaseA] = await Promise.all([
      clientA.rpc('get_current_random_match'),
      clientB.rpc('get_current_random_match'),
      clientA.from('profiles').select('nickname').eq('id', userB.id).maybeSingle(),
      clientB.from('profiles').select('nickname').eq('id', userA.id).maybeSingle(),
      clientA.rpc('refresh_random_match_lease', { p_conversation_id: matchB.conversation_id }),
    ]);
    assert.ifError(currA.error);
    assert.ifError(currB.error);
    assert.ifError(partnerProfileA.error);
    assert.ifError(partnerProfileB.error);
    assert.ifError(leaseA.error);

    assert.equal(firstRow(currA.data).conversation_id, matchB.conversation_id);
    assert.equal(firstRow(currA.data).partner_id, userB.id);
    assert.equal(firstRow(currB.data).conversation_id, matchB.conversation_id);
    assert.equal(firstRow(currB.data).partner_id, userA.id);
    assert.equal(partnerProfileA.data?.nickname, profB.data.nickname, 'User A should read matched partner nickname');
    assert.equal(partnerProfileB.data?.nickname, profA.data.nickname, 'User B should read matched partner nickname');
    assert.equal(leaseA.data, 'active', 'Lease refresh should return active');
    console.log('   Active match recovery, partner nicknames, and lease refresh OK.');

    console.log('5a. Testing synchronized dual-arrival gate (sync_match_intro) + drawing intro...');
    const syncAFirst = await clientA.rpc('sync_match_intro', { p_conversation_id: matchB.conversation_id });
    assert.ifError(syncAFirst.error);
    const syncA1Row = firstRow(syncAFirst.data);
    assert.equal(syncA1Row.both_present, false, 'First participant alone must NOT start the intro timer yet');
    assert.equal(syncA1Row.intro_started_at, null, 'intro_started_at must remain null until both users arrive');

    const syncBSecond = await clientB.rpc('sync_match_intro', { p_conversation_id: matchB.conversation_id });
    assert.ifError(syncBSecond.error);
    const syncB2Row = firstRow(syncBSecond.data);
    assert.equal(syncB2Row.both_present, true, 'Second participant arrival must unlock intro simultaneously');
    assert.ok(syncB2Row.intro_started_at, 'intro_started_at must be stamped when second user arrives');

    const syncASecond = await clientA.rpc('sync_match_intro', { p_conversation_id: matchB.conversation_id });
    assert.ifError(syncASecond.error);
    const syncA2Row = firstRow(syncASecond.data);
    assert.equal(
      syncA2Row.intro_started_at,
      syncB2Row.intro_started_at,
      'Both participants must share the exact same authoritative intro_started_at timestamp',
    );
    console.log(`   Dual-arrival sync OK: shared intro_started_at=${syncB2Row.intro_started_at}`);

    let resolveDrawSubB;
    const drawSubBReady = new Promise((res) => { resolveDrawSubB = res; });
    const drawReadyReceivedByB = waitForEvent((onEvent, onError) => {
      const ch = clientB
        .channel(`test-drawings:${matchB.conversation_id}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'match_drawings', filter: `conversation_id=eq.${matchB.conversation_id}` },
          (payload) => {
            if (payload.new?.is_ready) onEvent(payload.new);
          },
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') resolveDrawSubB();
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            onError(new Error(`match_drawings channel failed: ${status}`));
          }
        });
      channels.push({ client: clientB, ch });
    });
    await drawSubBReady;

    const drawingA = await clientA
      .from('match_drawings')
      .upsert(
        {
          conversation_id: matchB.conversation_id,
          user_id: userA.id,
          prompt: 'Seni en iyi anlatan tek bir nesne ne olurdu?',
          drawing_data: {
            bg: '#FFFCF8',
            strokes: [{ tool: 'pen', color: '#8C3048', width: 16, opacity: 1, points: [{ x: 100, y: 100 }, { x: 400, y: 400 }] }],
          },
          is_ready: true,
          submitted_at: new Date().toISOString(),
        },
        { onConflict: 'conversation_id,user_id' },
      )
      .select('id, is_ready')
      .single();
    assert.ifError(drawingA.error);
    assert.equal(drawingA.data.is_ready, true);

    const realtimeDrawReady = await drawReadyReceivedByB;
    assert.equal(realtimeDrawReady.id, drawingA.data.id, 'User B should see User A ready state via Realtime');

    const drawMsgA = await clientA
      .from('messages')
      .insert({
        conversation_id: matchB.conversation_id,
        sender_id: userA.id,
        message_type: 'image',
        content: 'Seni en iyi anlatan tek bir nesne ne olurdu?',
        media_path: `drawing:${drawingA.data.id}`,
      })
      .select('id, media_path')
      .single();
    assert.ifError(drawMsgA.error);
    assert.equal(drawMsgA.data.media_path, `drawing:${drawingA.data.id}`);
    console.log('   Drawing ready Realtime sync and drawing chat message OK.');

    console.log('5b. Testing live 2-user messaging (DB persistence + Realtime delivery)...');
    let resolveMsgSubB;
    const msgSubBReady = new Promise((res) => { resolveMsgSubB = res; });

    const messageReceivedByB = waitForEvent((onEvent, onError) => {
      const ch = clientB
        .channel(`test-messages:${matchB.conversation_id}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${matchB.conversation_id}` },
          (payload) => {
            if (payload.new?.id && payload.new?.message_type === 'text') onEvent(payload.new);
          },
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') resolveMsgSubB();
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            onError(new Error(`messages channel failed: ${status}`));
          }
        });
      channels.push({ client: clientB, ch });
    });

    await msgSubBReady;

    const sentA = await clientA
      .from('messages')
      .insert({
        conversation_id: matchB.conversation_id,
        sender_id: userA.id,
        message_type: 'text',
        content: 'Merhaba, sesim geliyor mu?',
      })
      .select('id, conversation_id, sender_id, content')
      .single();
    assert.ifError(sentA.error);
    assert.equal(sentA.data.content, 'Merhaba, sesim geliyor mu?');

    const realtimeMsg = await messageReceivedByB;
    assert.equal(realtimeMsg.id, sentA.data.id, 'User B should receive User A message via Realtime');
    assert.equal(realtimeMsg.content, 'Merhaba, sesim geliyor mu?');

    const fetchedByB = await clientB
      .from('messages')
      .select('id, sender_id, content')
      .eq('conversation_id', matchB.conversation_id)
      .order('created_at', { ascending: true });
    assert.ifError(fetchedByB.error);
    assert.ok(fetchedByB.data.some((row) => row.id === sentA.data.id), 'User B should read persisted message from public.messages');
    console.log('   Message persisted to public.messages and delivered to partner via Realtime.');

    console.log('5b-media. Testing private chat-media Storage upload (photo + voice) & signed URL access...');
    const imgPath = `${matchB.conversation_id}/${userA.id}/test-${Date.now()}.png`;
    const tinyPngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const imgUpload = await clientA.storage
      .from('chat-media')
      .upload(imgPath, tinyPngBytes.buffer, { contentType: 'image/png', upsert: false });
    assert.ifError(imgUpload.error);

    const signedByPartner = await clientB.storage.from('chat-media').createSignedUrl(imgPath, 300);
    assert.ifError(signedByPartner.error);
    assert.ok(signedByPartner.data?.signedUrl, 'Conversation partner must be able to create signed URL');

    const imgMsg = await clientA
      .from('messages')
      .insert({
        conversation_id: matchB.conversation_id,
        sender_id: userA.id,
        message_type: 'image',
        content: 'Fotoğraf',
        media_path: `storage:${imgPath}`,
      })
      .select('id, message_type, media_path')
      .single();
    assert.ifError(imgMsg.error);
    assert.equal(imgMsg.data.media_type ?? imgMsg.data.message_type, 'image');

    const voicePath = `${matchB.conversation_id}/${userB.id}/voice-${Date.now()}.m4a`;
    const dummyVoiceBytes = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]);
    const voiceUpload = await clientB.storage
      .from('chat-media')
      .upload(voicePath, dummyVoiceBytes.buffer, { contentType: 'audio/mp4', upsert: false });
    assert.ifError(voiceUpload.error);

    const voiceMsg = await clientB
      .from('messages')
      .insert({
        conversation_id: matchB.conversation_id,
        sender_id: userB.id,
        message_type: 'voice',
        content: '0:04',
        media_path: `storage:${voicePath}`,
      })
      .select('id, message_type, content, media_path')
      .single();
    assert.ifError(voiceMsg.error);
    assert.equal(voiceMsg.data.message_type, 'voice');
    assert.equal(voiceMsg.data.media_path, `storage:${voicePath}`);
    console.log('   Image & voice Storage upload, partner signed URL, and message persistence OK.');

    console.log('5c. Testing friend request, private alias isolation, and Realtime nudge...');
    const reqA = await clientA
      .from('friendships')
      .insert({ requester_id: userA.id, addressee_id: userB.id })
      .select('id, status')
      .single();
    assert.ifError(reqA.error);
    assert.equal(reqA.data.status, 'pending');

    const accB = await clientB
      .from('friendships')
      .update({ status: 'accepted' })
      .eq('id', reqA.data.id)
      .select('id, status')
      .single();
    assert.ifError(accB.error);
    assert.equal(accB.data.status, 'accepted');

    const aliasA = await clientA
      .from('friend_aliases')
      .upsert({ owner_id: userA.id, friend_id: userB.id, custom_name: 'Gece Dostum' })
      .select('custom_name')
      .single();
    assert.ifError(aliasA.error);
    assert.equal(aliasA.data.custom_name, 'Gece Dostum');

    const aliasCrossRead = await clientB
      .from('friend_aliases')
      .select('custom_name')
      .eq('owner_id', userA.id)
      .maybeSingle();
    assert.ifError(aliasCrossRead.error);
    assert.equal(aliasCrossRead.data, null, 'Friend alias must remain private to its owner');

    let resolveNudgeSubB;
    const nudgeSubBReady = new Promise((res) => { resolveNudgeSubB = res; });
    const nudgeReceivedByB = waitForEvent((onEvent, onError) => {
      const ch = clientB
        .channel(`test-nudges:${userB.id}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'nudges', filter: `recipient_id=eq.${userB.id}` },
          (payload) => {
            if (payload.new?.id) onEvent(payload.new);
          },
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') resolveNudgeSubB();
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            onError(new Error(`nudges channel failed: ${status}`));
          }
        });
      channels.push({ client: clientB, ch });
    });
    await nudgeSubBReady;

    const nudgeA = await clientA
      .from('nudges')
      .insert({ sender_id: userA.id, recipient_id: userB.id })
      .select('id, sender_id, recipient_id')
      .single();
    assert.ifError(nudgeA.error);

    const realtimeNudge = await nudgeReceivedByB;
    assert.equal(realtimeNudge.id, nudgeA.data.id, 'User B should receive nudge via Realtime');

    const secondNudgeWithinHour = await clientA
      .from('nudges')
      .insert({ sender_id: userA.id, recipient_id: userB.id });
    assert.ok(secondNudgeWithinHour.error, 'Second nudge to the same friend within 1 hour must be rejected');
    assert.match(secondNudgeWithinHour.error.message, /NUDGE_COOLDOWN_ACTIVE/);
    console.log('   Friendship accept, private alias RLS, Realtime nudge, and 1h nudge cooldown OK.');

    console.log('5d. Testing direct friend chat invite (Realtime + persistent conversation reuse)...');
    let resolveInviteSubB;
    const inviteSubBReady = new Promise((res) => { resolveInviteSubB = res; });
    const inviteReceivedByB = waitForEvent((onEvent, onError) => {
      const ch = clientB
        .channel(`test-chat-invites:${userB.id}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'chat_invites', filter: `recipient_id=eq.${userB.id}` },
          (payload) => {
            if (payload.new?.id) onEvent(payload.new);
          },
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') resolveInviteSubB();
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            onError(new Error(`chat_invites channel failed: ${status}`));
          }
        });
      channels.push({ client: clientB, ch });
    });
    await inviteSubBReady;

    const inv1 = await clientA.rpc('start_friend_chat_invite', { p_friend_id: userB.id });
    assert.ifError(inv1.error);
    const inv1Row = firstRow(inv1.data);
    assert.ok(inv1Row.invite_id && inv1Row.conversation_id);

    const realtimeInvite = await inviteReceivedByB;
    assert.equal(realtimeInvite.id, inv1Row.invite_id, 'User B should receive chat invite via Realtime');
    assert.equal(realtimeInvite.conversation_id, inv1Row.conversation_id);

    const directMsg = await clientA
      .from('messages')
      .insert({
        conversation_id: inv1Row.conversation_id,
        sender_id: userA.id,
        message_type: 'text',
        content: 'Arkadaş sohbeti kalıcı mesaj testi',
      })
      .select('id')
      .single();
    assert.ifError(directMsg.error);

    const inv2 = await clientB.rpc('start_friend_chat_invite', { p_friend_id: userA.id });
    assert.ifError(inv2.error);
    const inv2Row = firstRow(inv2.data);
    assert.equal(
      inv2Row.conversation_id,
      inv1Row.conversation_id,
      'Subsequent direct chat invites between the same friends must reuse the same persistent conversation',
    );

    const directHistory = await clientB
      .from('messages')
      .select('id, content')
      .eq('conversation_id', inv2Row.conversation_id);
    assert.ifError(directHistory.error);
    assert.equal(directHistory.data.length, 1);
    assert.equal(directHistory.data[0].content, 'Arkadaş sohbeti kalıcı mesaj testi');
    console.log('   Direct chat invite Realtime delivery & persistent history reuse OK.');

    console.log('6. Subscribing User B to matches Realtime and testing leave_random_match + idempotency...');
    let resolveSubB;
    const subBReady = new Promise((res) => { resolveSubB = res; });

    const matchEndedPromise = waitForEvent((onEvent, onError) => {
      const ch = clientB
        .channel(`test-match:${matchB.conversation_id}`)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'matches', filter: `conversation_id=eq.${matchB.conversation_id}` },
          (payload) => {
            if (payload.new?.status === 'ended') onEvent(payload.new);
          },
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') resolveSubB();
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            onError(new Error(`matches channel failed: ${status}`));
          }
        });
      channels.push({ client: clientB, ch });
    });

    await subBReady;

    const leaveA1 = await clientA.rpc('leave_random_match', { p_conversation_id: matchB.conversation_id });
    assert.ifError(leaveA1.error);
    assert.equal(leaveA1.data, 'ended');

    const realtimeMatchRow = await matchEndedPromise;
    assert.equal(realtimeMatchRow.status, 'ended');
    assert.equal(realtimeMatchRow.ended_reason, 'left');
    assert.equal(realtimeMatchRow.ended_by_user_id, userA.id);

    const leaveA2 = await clientA.rpc('leave_random_match', { p_conversation_id: matchB.conversation_id });
    assert.ifError(leaveA2.error);
    assert.equal(leaveA2.data, 'ended', 'Second leave should be idempotent');

    const stateB = await clientB.rpc('get_random_match_state', { p_conversation_id: matchB.conversation_id });
    assert.ifError(stateB.error);
    const stateRow = firstRow(stateB.data);
    assert.equal(stateRow.match_status, 'ended');
    assert.equal(stateRow.ended_reason, 'left');
    assert.equal(stateRow.ended_by_user_id, userA.id);

    const postLeaveSend = await clientB.from('messages').insert({
      conversation_id: matchB.conversation_id,
      sender_id: userB.id,
      message_type: 'text',
      content: 'Ayrıldıktan sonra gönderilmemeli',
    });
    assert.ok(postLeaveSend.error, 'Sending messages into an ended random match must be rejected by RLS');
    console.log('   Leave, Realtime matches UPDATE, idempotency, post-leave send block, and get_random_match_state OK.');

    console.log('7. Verifying 24h recent-pair avoidance and leaving clean queue state...');
    const rejoinA = await clientA.rpc('join_random_match', { p_selected_interests: ['Müzik'] });
    assert.ifError(rejoinA.error);
    assert.equal(firstRow(rejoinA.data).queue_status, 'waiting');

    const rejoinB = await clientB.rpc('join_random_match', { p_selected_interests: ['Müzik'] });
    assert.ifError(rejoinB.error);
    assert.equal(firstRow(rejoinB.data).queue_status, 'waiting', 'Recently matched pair must not re-match within 24h');

    await Promise.all([
      clientA.rpc('cancel_random_match'),
      clientB.rpc('cancel_random_match'),
    ]);
    console.log('   Recent-pair avoidance OK, both test queues cancelled cleanly.');

    console.log('8. Testing Phase 10 user_settings, reporting, blocking, blocked list, and unblocking...');
    const settingsRead = await clientA
      .from('user_settings')
      .select('show_active_status, match_notifications, safety_notifications')
      .eq('user_id', userA.id)
      .single();
    assert.ifError(settingsRead.error);
    assert.equal(settingsRead.data.show_active_status, true);
    assert.equal(settingsRead.data.match_notifications, true);
    assert.equal(settingsRead.data.safety_notifications, true);

    const settingsUpdate = await clientA
      .from('user_settings')
      .update({ match_notifications: false })
      .eq('user_id', userA.id)
      .select('match_notifications')
      .single();
    assert.ifError(settingsUpdate.error);
    assert.equal(settingsUpdate.data.match_notifications, false);

    const recentContacts = await clientA.rpc('list_recent_contacts');
    assert.ifError(recentContacts.error);
    assert.ok(
      recentContacts.data.some((row) => row.contact_id === userB.id),
      'Recent contacts should include partner User B',
    );

    const reportRes = await clientA.rpc('submit_user_report', {
      p_reported_user_id: userB.id,
      p_conversation_id: matchB.conversation_id,
      p_reason: 'Uygunsuz çizim veya mesaj',
      p_description: 'Canlı güvenlik testi açıklaması',
    });
    assert.ifError(reportRes.error);
    assert.ok(reportRes.data, 'submit_user_report should return report UUID');

    const ownReports = await clientA
      .from('reports')
      .select('id, reason, description, status')
      .eq('reporter_id', userA.id);
    assert.ifError(ownReports.error);
    assert.equal(ownReports.data.length, 1);
    assert.equal(ownReports.data[0].reason, 'Uygunsuz çizim veya mesaj');
    assert.equal(ownReports.data[0].status, 'open');

    const blockRes = await clientA.rpc('block_user', {
      p_target_user_id: userB.id,
      p_conversation_id: matchB.conversation_id,
    });
    assert.ifError(blockRes.error);

    const blockedList = await clientA.rpc('list_blocked_users');
    assert.ifError(blockedList.error);
    assert.equal(blockedList.data.length, 1);
    assert.equal(blockedList.data[0].blocked_id, userB.id);
    assert.equal(blockedList.data[0].nickname, profB.data.nickname);

    const friendshipAfterBlock = await clientA
      .from('friendships')
      .select('id')
      .or(`and(requester_id.eq.${userA.id},addressee_id.eq.${userB.id}),and(requester_id.eq.${userB.id},addressee_id.eq.${userA.id})`)
      .maybeSingle();
    assert.ifError(friendshipAfterBlock.error);
    assert.equal(friendshipAfterBlock.data, null, 'Blocking must remove existing friendship');

    const unblockRes = await clientA.rpc('unblock_user', { p_blocked_user_id: userB.id });
    assert.ifError(unblockRes.error);

    const blockedAfterUnblock = await clientA.rpc('list_blocked_users');
    assert.ifError(blockedAfterUnblock.error);
    assert.equal(blockedAfterUnblock.data.length, 0, 'Unblocking must clear user from blocked list');
    console.log('   user_settings, submit_user_report, block_user, list_blocked_users, and unblock_user OK.');

    console.log('9. Testing Phase 15 ban status RPC & unauthorized admin_ban_user protection...');
    const myBan = await clientA.rpc('get_my_ban_status');
    assert.ifError(myBan.error);
    const myBanRow = firstRow(myBan.data);
    assert.equal(myBanRow.is_banned, false, 'Fresh user must not be banned');

    const unauthBan = await clientA.rpc('admin_ban_user', {
      p_admin_token: 'invalid-token',
      p_target_user_id: userB.id,
      p_duration_hours: 24,
      p_reason: 'Yetkisiz deneme',
    });
    assert.ok(unauthBan.error, 'Non-admin token must not be allowed to ban users');
    assert.match(unauthBan.error.message, /ADMIN_UNAUTHORIZED/);
    console.log('   get_my_ban_status and admin_ban_user authorization guard OK.');

    console.log('\nALL LIVE 2-USER MATCHMAKING & SAFETY CHECKS PASSED.');
  } finally {
    for (const { client, ch } of channels) {
      await client.removeChannel(ch);
    }
    await Promise.all([
      clientA.auth.signOut().catch(() => undefined),
      clientB.auth.signOut().catch(() => undefined),
    ]);
  }
}

run()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error('\nLIVE MATCHMAKING TEST FAILED:', error);
    process.exit(1);
  });
