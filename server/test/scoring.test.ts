import { describe, expect, it } from 'vitest';
import { AVATARS, SCORE_POINTS, type ServerRound } from '@mayor-race/shared';
import { RoomModel } from '../src/game/roomModel.js';
import {
  applyEndgameScoring,
  applyRoundScoring,
  resolveMayorId,
  tallyBallots,
} from '../src/game/scoring.js';
import { buildRoomView } from '../src/game/views.js';

function makeRoom(count = 8, casualMode = false) {
  const m = new RoomModel('ABCD', { casualMode, maxPlayers: 12, rounds: 3 });
  for (let i = 0; i < count; i++) {
    m.join(`p${i}`, { name: `P${i}`, avatar: AVATARS[i] });
  }
  return m;
}

describe('tallyBallots', () => {
  it('tallies votes, percents, winnerId, and loserPuckHeight', () => {
    const res = tallyBallots(
      ['c1', 'c2'],
      { v1: 'c1', v2: 'c1', v3: 'c1', v4: 'c2' },
      ['v1', 'v2', 'v3', 'v4'],
    );
    expect(res).toEqual({
      winnerId: 'c1',
      votes: { c1: 3, c2: 1 },
      percents: { c1: 75, c2: 25 },
      loserPuckHeight: 1 / 3,
    });
  });

  it('returns tie and loserPuckHeight 1 on even votes', () => {
    const res = tallyBallots(
      ['c1', 'c2'],
      { v1: 'c1', v2: 'c2' },
      ['v1', 'v2'],
    );
    expect(res.winnerId).toBe('tie');
    expect(res.percents).toEqual({ c1: 50, c2: 50 });
    expect(res.loserPuckHeight).toBe(1);
  });

  it('handles zero votes safely without NaN', () => {
    const res = tallyBallots(['c1', 'c2'], {}, ['v1', 'v2']);
    expect(res).toEqual({
      winnerId: 'tie',
      votes: { c1: 0, c2: 0 },
      percents: { c1: 0, c2: 0 },
      loserPuckHeight: 0,
    });
  });

  it('ignores ineligible voters and invalid candidate ids', () => {
    const res = tallyBallots(
      ['c1', 'c2'],
      { v1: 'c2', stranger: 'c1', c1: 'c1', v2: 'nobody' },
      ['v1', 'v2'],
    );
    expect(res.winnerId).toBe('c2');
    expect(res.votes).toEqual({ c1: 0, c2: 1 });
  });
});

describe('resolveMayorId', () => {
  it('picks the candidate with more round wins', () => {
    expect(resolveMayorId(['c1', 'c2'], { c1: 2, c2: 1 }, [])).toBe('c1');
    expect(resolveMayorId(['c1', 'c2'], { c1: 1, c2: 2 }, [])).toBe('c2');
  });

  it('breaks round-win ties using cumulative ballots across rounds', () => {
    const rounds: ServerRound[] = [
      {
        index: 0,
        promptOptionIds: [],
        promptVotes: {},
        sides: {},
        ballots: { a: 'c1', b: 'c1', c: 'c1', d: 'c2' },
        boosUsed: 0,
        boosOnSpeaker: {},
        boos: [],
        rumours: [],
        winnerId: 'c1',
      },
      {
        index: 1,
        promptOptionIds: [],
        promptVotes: {},
        sides: {},
        ballots: { a: 'c2', b: 'c2', c: 'c1' },
        boosUsed: 0,
        boosOnSpeaker: {},
        boos: [],
        rumours: [],
        winnerId: 'c2',
      },
    ];
    // Both have 1 round win, but c1 has 4 total ballots vs c2's 3.
    expect(resolveMayorId(['c1', 'c2'], { c1: 1, c2: 1 }, rounds)).toBe('c1');
  });

  it('falls back to rng when both round wins and total ballots are tied', () => {
    expect(resolveMayorId(['c1', 'c2'], { c1: 1, c2: 1 }, [], () => 0.1)).toBe('c1');
    expect(resolveMayorId(['c1', 'c2'], { c1: 1, c2: 1 }, [], () => 0.9)).toBe('c2');
  });
});

describe('scoring', () => {
  it('awards points for candidates, special roles, and townspeople', () => {
    const m = makeRoom(8, false);
    m.players.get('p0')!.role = 'candidate';
    m.players.get('p1')!.role = 'candidate';
    m.players.get('p2')!.role = 'booing';
    m.players.get('p3')!.role = 'rumour';
    m.players.get('p4')!.role = 'snitch';
    m.players.get('p5')!.role = 'biased';
    m.players.get('p5')!.favourite = 'p0';
    m.players.get('p6')!.role = 'townsperson';
    m.players.get('p7')!.role = 'townsperson';

    const round: ServerRound = {
      index: 0,
      promptOptionIds: [],
      promptVotes: {},
      sides: { p0: 'agree', p1: 'disagree' },
      ballots: { p2: 'p0', p3: 'p0', p4: 'p0', p5: 'p0', p6: 'p0', p7: 'p1' },
      boosUsed: 2,
      boosOnSpeaker: { p1: 2 },
      boos: [
        { byId: 'p2', targetId: 'p1' },
        { byId: 'p2', targetId: 'p1' }, // same speaker twice -> only counted once
      ],
      rumours: [{ byId: 'p3', targetId: 'p1', cardId: 'r1' }],
      accusation: { by: 'p4', target: 'p5', claimed: 'biased', correct: true },
      winnerId: 'p0',
    };

    applyRoundScoring(m.players, round, false);
    applyEndgameScoring(m.players, [round], 'p0', false);

    expect(m.players.get('p0')!.score).toBe(
      SCORE_POINTS.CANDIDATE_ROUND_WIN + SCORE_POINTS.MAYOR_WIN,
    );
    expect(m.players.get('p1')!.score).toBe(0);
    expect(m.players.get('p2')!.score).toBe(SCORE_POINTS.BOOING_TARGET_LOSES);
    expect(m.players.get('p3')!.score).toBe(SCORE_POINTS.RUMOUR_TARGET_LOSES);
    expect(m.players.get('p4')!.score).toBe(SCORE_POINTS.SNITCH_CORRECT);
    expect(m.players.get('p5')!.score).toBe(SCORE_POINTS.BIASED_FAVOURITE_WINS);
    expect(m.players.get('p6')!.score).toBe(SCORE_POINTS.TOWNSPERSON_VOTE_WINNER);
    expect(m.players.get('p7')!.score).toBe(0);
  });

  it('denies Biased Guy bonus when exposed and deducts Snitch points when wrong', () => {
    const m = makeRoom(6, false);
    m.players.get('p0')!.role = 'candidate';
    m.players.get('p1')!.role = 'candidate';
    m.players.get('p2')!.role = 'biased';
    m.players.get('p2')!.favourite = 'p0';
    m.players.get('p2')!.abilityLost = true;
    m.players.get('p3')!.role = 'snitch';
    m.players.get('p3')!.score = 250;

    const round: ServerRound = {
      index: 0,
      promptOptionIds: [],
      promptVotes: {},
      sides: {},
      ballots: {},
      boosUsed: 0,
      boosOnSpeaker: {},
      boos: [],
      rumours: [],
      accusation: { by: 'p3', target: 'p4', claimed: 'rumour', correct: false },
      winnerId: 'p0',
    };

    applyRoundScoring(m.players, round, false);
    applyEndgameScoring(m.players, [round], 'p0', false);

    expect(m.players.get('p2')!.score).toBe(0);
    expect(m.players.get('p3')!.score).toBe(250 - SCORE_POINTS.SNITCH_WRONG_PENALTY);
  });

  it('awards no points in casualMode', () => {
    const m = makeRoom(4, true);
    m.players.get('p0')!.role = 'candidate';
    m.players.get('p1')!.role = 'candidate';
    m.players.get('p2')!.role = 'townsperson';

    const round: ServerRound = {
      index: 0,
      promptOptionIds: [],
      promptVotes: {},
      sides: {},
      ballots: { p2: 'p0', p3: 'p0' },
      boosUsed: 0,
      boosOnSpeaker: {},
      boos: [],
      rumours: [],
      winnerId: 'p0',
    };

    applyRoundScoring(m.players, round, true);
    applyEndgameScoring(m.players, [round], 'p0', true);

    for (const p of m.players.values()) {
      expect(p.score).toBe(0);
    }
  });
});

describe('RoomModel round finalization, tiebreak, and volunteers', () => {
  it('finalizes round result, hides ballots in RoundView, and resolves mayor', () => {
    const m = makeRoom(5, false);
    m.players.get('p0')!.role = 'candidate';
    m.players.get('p0')!.candidateSlot = 'A';
    m.players.get('p1')!.role = 'candidate';
    m.players.get('p1')!.candidateSlot = 'B';
    m.startGame(['p0', 'p1']);
    m.startRound();

    m.phase = 'BALLOT';
    m.setPendingBallot('p2', 'p0');
    m.recordBallot('p2', 'p0');
    m.setPendingBallot('p3', 'p0');
    m.recordBallot('p3', 'p0');
    m.setPendingBallot('p4', 'p1');
    m.recordBallot('p4', 'p1');

    m.phase = 'ROUND_RESULT';
    const fin = m.finalizeCurrentRound();
    expect(fin?.result.winnerId).toBe('p0');
    expect(fin?.isElectionTied).toBe(false);
    expect(m.roundWins).toEqual({ p0: 1, p1: 0 });

    const view = buildRoomView(m, 'p2', 0);
    expect(view.round?.result).toEqual(fin?.result);
    expect(JSON.stringify(view)).not.toContain('"p2":"p0"');

    const election = m.finalizeElection();
    expect(election?.mayorId).toBe('p0');
    expect(m.roundHistory).toHaveLength(1);
    expect(m.currentRound).toBeNull();

    m.phase = 'MAYOR_ANNOUNCED';
    const mayorView = buildRoomView(m, 'p2', 0);
    expect(mayorView.roundWins).toEqual({ p0: 1, p1: 0 });
    expect(mayorView.totalVotes).toEqual({ p0: 2, p1: 1 });
  });

  it('tracks volunteers only in lobby when candidateMode is chosen', () => {
    const m = makeRoom(4, false);
    expect(m.setVolunteer('p1', true)).toBe(false); // candidateMode is 'random'

    m.changeSettings('p0', { candidateMode: 'chosen' });
    expect(m.setVolunteer('p1', true)).toBe(true);
    expect(m.setVolunteer('p2', true)).toBe(true);
    expect([...m.volunteers]).toEqual(['p1', 'p2']);

    const lobbyView = buildRoomView(m, 'p0', 0);
    expect(lobbyView.players.find((p) => p.id === 'p1')?.volunteered).toBe(true);
    expect(lobbyView.players.find((p) => p.id === 'p3')?.volunteered).toBe(false);

    // Switching back to random clears volunteers.
    m.changeSettings('p0', { candidateMode: 'random' });
    expect(m.volunteers.size).toBe(0);
  });

  it('allows both candidates to skip speaking time and supports direct ballot choice', () => {
    const m = makeRoom(4, false);
    m.players.get('p0')!.role = 'candidate';
    m.players.get('p1')!.role = 'candidate';
    m.startGame(['p0', 'p1']);
    m.startRound();

    m.phase = 'SPEECH_1';
    m.startSpeech('p0');
    // Non-speaking candidate p1 skips first; only 1/2 skipped.
    expect(m.recordSpeechSkip('p1')).toEqual({
      ok: true,
      isActiveSpeaker: false,
      allCandidatesSkipped: false,
    });
    // Non-candidates cannot skip speech.
    expect(m.recordSpeechSkip('p2').ok).toBe(false);
    // Active speaker p0 skips; both candidates have now skipped.
    expect(m.recordSpeechSkip('p0')).toEqual({
      ok: true,
      isActiveSpeaker: true,
      allCandidatesSkipped: true,
    });

    m.phase = 'BALLOT';
    expect(m.castDirectBallot('p2', 'p1')).toBe(true);
    expect(m.castDirectBallot('p2', 'p0')).toBe(false); // cannot vote twice
    expect(m.castDirectBallot('p0', 'p1')).toBe(false); // candidates cannot vote
    expect(m.getCurrentRound().ballots).toEqual({ p2: 'p1' });
  });

  it('requires everyone connected and seated to skip discussion time', () => {
    const m = makeRoom(4, false);
    m.players.get('p0')!.role = 'candidate';
    m.players.get('p1')!.role = 'candidate';
    m.startGame(['p0', 'p1']);
    m.startRound();
    m.phase = 'DEBATE_CHAT';
    m.join('spec', { name: 'Spec', avatar: 'crab' });

    expect(m.recordDebateSkip('spec').ok).toBe(false); // spectators don't vote
    expect(m.recordDebateSkip('p0')).toEqual({ ok: true, allSkipped: false });
    expect(m.recordDebateSkip('p1')).toEqual({ ok: true, allSkipped: false });
    expect(m.recordDebateSkip('p2')).toEqual({ ok: true, allSkipped: false });

    const midView = buildRoomView(m, 'p3', 0);
    expect(midView.round?.debateSkipCount).toBe(3);
    expect(midView.round?.debateSkipTotal).toBe(4);
    expect(midView.you.hasVotedSkipDebate).toBe(false);

    expect(m.recordDebateSkip('p3')).toEqual({ ok: true, allSkipped: true });
  });
});
