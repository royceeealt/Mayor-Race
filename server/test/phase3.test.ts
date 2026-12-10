import { describe, expect, it } from 'vitest';
import { AVATARS, AWARD_TITLES } from '@mayor-race/shared';
import { RoomModel } from '../src/game/roomModel.js';
import { buildRoomView } from '../src/game/views.js';

function makeFullGame() {
  const m = new RoomModel('ABCD', { maxPlayers: 12, rounds: 3, casualMode: false });
  for (let i = 0; i < 8; i++) {
    m.join(`p${i}`, { name: `Player${i}`, avatar: AVATARS[i] });
  }
  m.players.get('p0')!.role = 'candidate';
  m.players.get('p0')!.candidateSlot = 'A';
  m.players.get('p1')!.role = 'candidate';
  m.players.get('p1')!.candidateSlot = 'B';
  m.players.get('p2')!.role = 'booing';
  m.players.get('p2')!.usesLeft = 3;
  m.players.get('p3')!.role = 'rumour';
  m.players.get('p3')!.usesLeft = 2;
  m.players.get('p4')!.role = 'snitch';
  m.players.get('p4')!.usesLeft = 1;
  m.players.get('p5')!.role = 'biased';
  m.players.get('p5')!.favourite = 'p0';
  m.players.get('p6')!.role = 'townsperson';
  m.players.get('p7')!.role = 'townsperson';

  m.startGame(['p0', 'p1']);
  m.startRound();
  return m;
}

describe('Phase 3 roles, reactions, awards, and payload secrecy', () => {
  it('enforces Snitch accusations and strips exposed schemers of abilities and points', () => {
    const m = makeFullGame();
    m.players.get('p5')!.score = 150;
    m.phase = 'DEBATE_CHAT';

    // Cannot accuse a candidate or self.
    expect(m.recordAccusation('p4', 'p0', 'biased')).toBeNull();
    expect(m.recordAccusation('p4', 'p4', 'biased')).toBeNull();

    // Correct accusation exposes Biased Guy and zeroes their score.
    const res = m.recordAccusation('p4', 'p5', 'biased');
    expect(res).toEqual({
      accuserId: 'p4',
      targetId: 'p5',
      claimed: 'biased',
      correct: true,
      exposedRole: 'biased',
    });
    expect(m.players.get('p5')!.abilityLost).toBe(true);
    expect(m.players.get('p5')!.score).toBe(0);
    expect(m.exposedPlayerIds.has('p5')).toBe(true);

    // Snitch has only 1 accusation per game.
    expect(m.players.get('p4')!.usesLeft).toBe(0);
    expect(m.recordAccusation('p4', 'p3', 'rumour')).toBeNull();
  });

  it('enforces Biased Guy forced ballot unless exposed', () => {
    const m = makeFullGame();
    m.phase = 'BALLOT';

    // Biased Guy (p5) backs p0, so voting for p1 is blocked.
    expect(m.isBallotChoiceAllowed('p5', 'p1')).toBe(false);
    expect(m.setPendingBallot('p5', 'p1')).toBe(false);
    expect(m.castDirectBallot('p5', 'p1')).toBe(false);

    // Voting for p0 succeeds.
    expect(m.isBallotChoiceAllowed('p5', 'p0')).toBe(true);
    expect(m.castDirectBallot('p5', 'p0')).toBe(true);
  });

  it('handles Booing Guy limits and Rumour Spreader rebuttal window', () => {
    const m = makeFullGame();
    m.phase = 'SPEECH_1';
    m.startSpeech('p0');

    expect(m.recordBoo('p2')).toBe(true);
    expect(m.recordBoo('p2')).toBe(true);
    expect(m.recordBoo('p2')).toBe(true);
    expect(m.recordBoo('p2')).toBe(false); // max 3 total
    expect(m.speechPenaltySeconds).toBe(15);

    // Rumour Spreader targets p0 during speech; allows p0 to rebut via chat.
    expect(m.recordRumour('p3', 'p0', 'r1', 'They bribed the ducks.')).toBe(true);
    expect(m.recordRumour('p3', 'p1', 'r2', 'Second in same round')).toBe(false); // 1 per round
    expect(m.activeRumour?.targetId).toBe('p0');

    // Targeted candidate p0 can rebut during SPEECH_1, while p1 cannot chat yet.
    expect(m.recordChat('p0', 'The ducks were volunteers!')).toBe(true);
    expect(m.recordChat('p1', 'Hey!')).toBe(false);

    // Expiring the rebuttal clears activeRumour.
    expect(m.expireRumourRebuttal(Date.now() + 20_000)).toBe(true);
    expect(m.activeRumour).toBeNull();
  });

  it('records and toggles chat reactions without leaking reactor identities', () => {
    const m = makeFullGame();
    m.phase = 'DEBATE_CHAT';
    expect(m.recordChat('p6', 'Vote p0!')).toBe(true);
    const msgId = m.chatMessages[0].id;

    expect(m.recordReaction('p7', 'tomato', msgId)).toBe(true);
    expect(m.recordReaction('p2', 'tomato', msgId)).toBe(true);
    expect(m.recordReaction('p4', 'star', msgId)).toBe(true);
    // Toggling removes p7's tomato.
    expect(m.recordReaction('p7', 'tomato', msgId)).toBe(true);

    const view = buildRoomView(m, 'p6', Date.now());
    expect(view.chat[0].reactions).toEqual({ tomato: 1, star: 1 });
    expect(JSON.stringify(view.chat[0])).not.toContain('p7');
  });

  it('computes awards and leaks zero secrets in network payloads before SECRET_REVEAL', () => {
    const m = makeFullGame();
    m.phase = 'SPEECH_1';
    m.startSpeech('p0');
    m.recordBoo('p2');
    m.recordRumour('p3', 'p1', 'r1', 'Suspicious snack stash.');
    m.phase = 'DEBATE_CHAT';
    m.recordChat('p6', 'Great speech!');
    m.phase = 'BALLOT';
    m.castDirectBallot('p2', 'p0');
    m.castDirectBallot('p3', 'p0');
    m.castDirectBallot('p4', 'p0');
    m.castDirectBallot('p5', 'p0');
    m.castDirectBallot('p6', 'p0');
    m.castDirectBallot('p7', 'p1');

    // Audit every player's RoomView during BALLOT for secret leaks.
    for (const viewerId of ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7']) {
      const view = buildRoomView(m, viewerId, Date.now());
      const json = JSON.stringify(view);

      // No rumour sender attribution or ballots map in any view.
      expect(json).not.toContain('"byId"');
      expect(json).not.toContain('"ballots"');
      expect(view.reveal).toBeUndefined();

      if (viewerId !== 'p5') {
        expect(view.you.favourite).toBeUndefined();
        expect(json).not.toContain('favourite');
      }
      if (viewerId !== 'p2') expect(json).not.toContain('"role":"booing"');
      if (viewerId !== 'p3') expect(json).not.toContain('"role":"rumour"');
      if (viewerId !== 'p4') expect(json).not.toContain('"role":"snitch"');
      if (viewerId !== 'p5') expect(json).not.toContain('"role":"biased"');
      expect(view.chat.find((c) => c.kind === 'rumour')?.fromId).toBe('');
    }

    m.phase = 'ROUND_RESULT';
    m.finalizeCurrentRound();
    m.phase = 'MAYOR_ANNOUNCED';
    const election = m.finalizeElection();
    expect(election?.mayorId).toBe('p0');

    // Awards only appear from SECRET_REVEAL / AWARDS onwards.
    expect(buildRoomView(m, 'p6', Date.now()).reveal).toBeUndefined();

    m.phase = 'AWARDS';
    const awardsView = buildRoomView(m, 'p6', Date.now());
    expect(awardsView.reveal?.awards?.length).toBeGreaterThan(0);
    for (const a of awardsView.reveal?.awards ?? []) {
      expect(AWARD_TITLES as readonly string[]).toContain(a.title);
    }
  });
});
