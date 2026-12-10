// Mock session: full lobby + Week 2 & 3 game loop with no server (VITE_MOCK=1 or ?mock).
import {
  AVATARS,
  AWARD_TITLES,
  DEFAULT_SETTINGS,
  PHASE_SECONDS,
  PHASES,
  mockPlayers,
  mockRoomView,
  type AccusationResultView,
  type BallotMatchView,
  type BallotStatusView,
  type IntentName,
  type IntentPayload,
  type Phase,
  type RoomView,
  type RumourShownView,
} from '@mayor-race/shared';
import type { CreateSettings, GameSession, Profile } from './types';

const MOCK_PROMPTS = [
  { id: 'Is peeing in the shower bad?', text: 'Is peeing in the shower bad?', votes: 1 },
  { id: 'Pineapple belongs on pizza', text: 'Pineapple belongs on pizza', votes: 1 },
  { id: 'Cats are better than dogs', text: 'Cats are better than dogs', votes: 2 },
];

const NEXT_PHASE: Partial<Record<Phase, Phase>> = {
  ROLE_REVEAL: 'ROUND_START',
  ROUND_START: 'PROMPT_VOTE',
  PROMPT_VOTE: 'PROMPT_RESULT',
  PROMPT_RESULT: 'SIDES_REVEALED',
  SIDES_REVEALED: 'SPEECH_1',
  SPEECH_1: 'SPEECH_2',
  SPEECH_2: 'DEBATE_CHAT',
  DEBATE_CHAT: 'BALLOT',
  BALLOT: 'ROUND_RESULT',
  ROUND_RESULT: 'MAYOR_ANNOUNCED',
  TIEBREAK: 'BALLOT',
  MAYOR_ANNOUNCED: 'SECRET_REVEAL',
  SECRET_REVEAL: 'AWARDS',
  AWARDS: 'NEXT_ELECTION',
};

export function mockSession(
  profile: Profile,
  settings?: Partial<CreateSettings>,
  code = 'ABCD',
  initialPhase?: Phase,
): GameSession {
  const stateCbs: ((v: RoomView) => void)[] = [];
  const ballotMatchCbs: ((m: BallotMatchView) => void)[] = [];
  const ballotStatusCbs: ((s: BallotStatusView) => void)[] = [];
  const accusationCbs: ((a: AccusationResultView) => void)[] = [];
  const rumourCbs: ((r: RumourShownView) => void)[] = [];
  const closeCbs: ((r: 'left' | 'kicked' | 'lost') => void)[] = [];

  const mergedSettings = { ...DEFAULT_SETTINGS, ...settings } as RoomView['settings'];
  let players = initialPhase && initialPhase !== 'LOBBY'
    ? mockPlayers(6, { candidates: true })
    : mockPlayers(1);

  players[0] = { ...players[0], name: profile.name, avatar: profile.avatar };

  const youId = 'p1';
  const candA = () => players.find((p) => p.candidateSlot === 'A') ?? players[0];
  const candB = () => players.find((p) => p.candidateSlot === 'B') ?? players[1];

  const makeViewForPhase = (phase: Phase, prev?: RoomView): RoomView => {
    const secs = PHASE_SECONDS[phase] ?? 15;
    const baseRound = prev?.round ?? {
      index: 0,
      totalRounds: mergedSettings.rounds,
      promptOptions: MOCK_PROMPTS,
      winningPrompt: { id: MOCK_PROMPTS[2].id, text: MOCK_PROMPTS[2].text, percent: 50 },
      sides: { [candA().id]: 'agree', [candB().id]: 'disagree' },
      roundWins: { [candA().id]: 0, [candB().id]: 1 },
      ballotsCast: 2,
      voterTotal: Math.max(1, players.length - 2),
      result: {
        winnerId: candB().id,
        votes: { [candA().id]: 3, [candB().id]: 4 },
        percents: { [candA().id]: 43, [candB().id]: 57 },
        loserPuckHeight: 3 / 4,
      },
    };

    const speakerId =
      phase === 'SPEECH_1' ? candA().id : phase === 'SPEECH_2' ? candB().id : undefined;

    const showReveal = phase === 'SECRET_REVEAL' || phase === 'AWARDS';

    return mockRoomView({
      code,
      phase,
      settings: mergedSettings,
      players,
      you: {
        playerId: youId,
        role: phase === 'LOBBY' ? null : (players[0].isCandidate ? 'candidate' : 'booing'),
        usesLeft: prev?.you.usesLeft ?? (players[0].isCandidate ? 0 : 3),
        hasVotedPrompt: prev?.you.hasVotedPrompt ?? false,
        hasCastBallot: prev?.you.hasCastBallot ?? false,
        abilityLost: prev?.you.abilityLost ?? false,
        usedThisRound: prev?.you.usedThisRound ?? false,
      },
      round: phase === 'LOBBY' ? undefined : {
        ...baseRound,
        speakerId,
        speechPenaltySeconds: prev?.round?.speechPenaltySeconds ?? 0,
        speechSkipCount: 0,
        speechSkipTotal: 2,
        debateSkipCount: 0,
        debateSkipTotal: players.length,
        result: phase === 'ROUND_RESULT' ? baseRound.result : undefined,
      },
      mayorId: ['MAYOR_ANNOUNCED', 'SECRET_REVEAL', 'AWARDS', 'NEXT_ELECTION'].includes(phase)
        ? candB().id
        : undefined,
      roundWins: phase === 'LOBBY' ? undefined : baseRound.roundWins,
      totalVotes: ['MAYOR_ANNOUNCED', 'SECRET_REVEAL', 'AWARDS', 'NEXT_ELECTION'].includes(phase)
        ? { [candA().id]: 5, [candB().id]: 7 }
        : undefined,
      reveal: showReveal
        ? {
            roles: {
              p1: players[0].isCandidate ? 'candidate' : 'booing',
              p2: candA().id === 'p2' ? 'candidate' : 'snitch',
              p3: candB().id === 'p3' ? 'candidate' : 'biased',
              p4: 'snitch',
              p5: 'biased',
              p6: 'townsperson',
            },
            favourites: { p5: candB().id },
            scores: { p1: 100, p2: 100, p3: 300, p4: 200, p5: 250, p6: 50 },
            awards: [
              { title: AWARD_TITLES[0], winnerId: candB().id },
              { title: AWARD_TITLES[4], winnerId: 'p1' },
              { title: AWARD_TITLES[8], winnerId: 'p5' },
            ],
          }
        : undefined,
      phaseEndsAt: secs ? Date.now() + secs * 1000 : null,
      chat: prev?.chat ?? [],
    });
  };

  let view = initialPhase && PHASES.includes(initialPhase)
    ? makeViewForPhase(initialPhase)
    : mockRoomView({ code, playerCount: 1, youId, settings: mergedSettings, players });

  const emit = () => stateCbs.forEach((f) => f({ ...view, serverNow: Date.now() }));

  let n = players.length;
  const timer = setInterval(() => {
    if (view.phase !== 'LOBBY' || n >= 6) return clearInterval(timer);
    const extra = mockRoomView({ playerCount: n + 1 }).players[n];
    const avatar = AVATARS.find((a) => !view.players.some((p) => p.avatar === a)) ?? extra.avatar;
    players = [...view.players, { ...extra, id: `p${n + 1}`, avatar, isHost: false }];
    view = { ...view, players };
    n++;
    emit();
  }, 1200);
  setTimeout(emit, 50);

  return {
    code,
    playerId: youId,
    send<K extends IntentName>(type: K, payload: IntentPayload<K>) {
      if (type === 'start_game') {
        clearInterval(timer);
        while (players.length < 6) {
          const idx = players.length;
          const extra = mockRoomView({ playerCount: idx + 1 }).players[idx];
          const avatar = AVATARS.find((a) => !players.some((p) => p.avatar === a)) ?? extra.avatar;
          players = [...players, { ...extra, id: `p${idx + 1}`, avatar, isHost: false }];
        }
        players = players.map((p, i) => ({
          ...p,
          isCandidate: i === 1 || i === 2,
          candidateSlot: i === 1 ? 'A' : i === 2 ? 'B' : undefined,
        }));
        view = makeViewForPhase('ROLE_REVEAL');
        emit();
      } else if (type === 'skip_phase' || type === 'finish_speech') {
        const next = NEXT_PHASE[view.phase];
        if (next) {
          view = makeViewForPhase(next, view);
          emit();
        }
      } else if (type === 'skip_debate') {
        const total = view.round?.debateSkipTotal ?? players.length;
        const nextCount = Math.min(total, (view.round?.debateSkipCount ?? 0) + 1);
        if (nextCount >= total) {
          view = makeViewForPhase('BALLOT', view);
        } else {
          view = {
            ...view,
            you: { ...view.you, hasVotedSkipDebate: true },
            round: view.round ? { ...view.round, debateSkipCount: nextCount } : undefined,
          };
        }
        emit();
      } else if (type === 'choose_ballot') {
        ballotStatusCbs.forEach((f) => f({ status: 'recorded' }));
        view = {
          ...view,
          you: { ...view.you, hasCastBallot: true },
          round: view.round ? { ...view.round, ballotsCast: (view.round.ballotsCast ?? 0) + 1 } : undefined,
        };
        emit();
      } else if (type === 'boo') {
        if (view.you.usesLeft > 0) {
          view = {
            ...view,
            you: { ...view.you, usesLeft: view.you.usesLeft - 1 },
            round: view.round
              ? { ...view.round, speechPenaltySeconds: (view.round.speechPenaltySeconds ?? 0) + 5 }
              : undefined,
          };
          emit();
        }
      } else if (type === 'spread_rumour') {
        const { targetId } = payload as IntentPayload<'spread_rumour'>;
        const endsAt = Date.now() + 10_000;
        const rumour: RumourShownView = {
          targetId,
          text: 'They once blamed a pigeon for something they did.',
          rebuttalEndsAt: endsAt,
        };
        rumourCbs.forEach((f) => f(rumour));
        view = {
          ...view,
          you: { ...view.you, usesLeft: Math.max(0, view.you.usesLeft - 1), usedThisRound: true },
          rumourRebuttalEndsAt: endsAt,
          activeRumour: rumour,
          chat: [
            ...view.chat,
            { id: `${Date.now()}`, fromId: '', text: rumour.text, kind: 'rumour', targetId, at: Date.now() },
          ],
        };
        emit();
      } else if (type === 'accuse') {
        const { targetId, claimed } = payload as IntentPayload<'accuse'>;
        const res: AccusationResultView = {
          accuserId: youId,
          targetId,
          claimed,
          correct: true,
          exposedRole: claimed,
        };
        accusationCbs.forEach((f) => f(res));
        view = {
          ...view,
          you: { ...view.you, usesLeft: 0, usedThisRound: true },
          exposedPlayerIds: [...(view.exposedPlayerIds ?? []), targetId],
        };
        emit();
      } else if (type === 'react') {
        const { kind, messageId } = payload as IntentPayload<'react'>;
        view = {
          ...view,
          chat: view.chat.map((m) =>
            m.id === messageId
              ? { ...m, reactions: { ...(m.reactions ?? {}), [kind]: ((m.reactions?.[kind] ?? 0) + 1) } }
              : m,
          ),
        };
        emit();
      } else if (type === 'volunteer') {
        const p = payload as IntentPayload<'volunteer'>;
        players = players.map((pl) => pl.id === youId ? { ...pl, volunteered: p.volunteer } : pl);
        view = { ...view, players };
        emit();
      } else if (type === 'vote_prompt') {
        const p = payload as IntentPayload<'vote_prompt'>;
        const opts = (view.round?.promptOptions ?? MOCK_PROMPTS).map((o) =>
          o.id === p.promptId ? { ...o, votes: (o.votes ?? 0) + 1 } : o,
        );
        view = {
          ...view,
          you: { ...view.you, hasVotedPrompt: true },
          round: view.round ? { ...view.round, promptOptions: opts } : undefined,
        };
        emit();
      } else if (type === 'cast_ballot') {
        const { name } = payload as IntentPayload<'cast_ballot'>;
        const q = name.trim().toLowerCase();
        const match = [candA(), candB()].find((c) => c.name.toLowerCase().includes(q));
        if (match) {
          ballotMatchCbs.forEach((f) => f({ status: 'matched', candidateId: match.id, candidateName: match.name }));
        } else {
          ballotMatchCbs.forEach((f) => f({ status: 'not_found' }));
        }
      } else if (type === 'confirm_ballot') {
        ballotStatusCbs.forEach((f) => f({ status: 'recorded' }));
        view = {
          ...view,
          you: { ...view.you, hasCastBallot: true },
          round: view.round ? { ...view.round, ballotsCast: (view.round.ballotsCast ?? 0) + 1 } : undefined,
        };
        emit();
      } else if (type === 'chat') {
        const { text } = payload as IntentPayload<'chat'>;
        view = {
          ...view,
          chat: [
            ...view.chat,
            { id: `${Date.now()}`, fromId: youId, text, kind: 'chat', at: Date.now() },
          ],
        };
        emit();
      } else if (type === 'rematch') {
        players = players.map((p) => ({ ...p, isCandidate: false, candidateSlot: undefined }));
        view = makeViewForPhase('LOBBY');
        emit();
      }
    },
    leave() {
      clearInterval(timer);
      closeCbs.forEach((f) => f('left'));
    },
    onState: (cb) => { stateCbs.push(cb); },
    onNotice: () => {},
    onTick: () => {},
    onBallotMatch: (cb) => { ballotMatchCbs.push(cb); },
    onBallotStatus: (cb) => { ballotStatusCbs.push(cb); },
    onAccusation: (cb) => { accusationCbs.push(cb); },
    onRumour: (cb) => { rumourCbs.push(cb); },
    onClose: (cb) => { closeCbs.push(cb); },
  };
}
