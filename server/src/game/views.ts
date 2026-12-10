
// The secrecy filter (CLAUDE.md 6.3).
// The ONLY place a RoomModel becomes something a client can see.
// Roles and favourites remain private until SECRET_REVEAL.
// Individual ballots and individual prompt votes are never exposed.

import {
  PHASES,
  type Phase,
  type RoomView,
  type PublicPlayerView,
  type SelfView,
  type RoundView,
  type PromptOptionView,
} from '@mayor-race/shared';

import type { RoomModel } from './roomModel.js';

const idx = (p: Phase) => PHASES.indexOf(p);

const ROLE_VISIBLE_FROM = idx('ROLE_REVEAL');
const SECRET_REVEAL_FROM = idx('SECRET_REVEAL');
const PROMPT_RESULT_FROM = idx('PROMPT_RESULT');
const SIDES_VISIBLE_FROM = idx('SIDES_REVEALED');

export function buildRoomView(
  model: RoomModel,
  viewerId: string,
  now: number,
): RoomView {
  const phaseIdx = idx(model.phase);
  const viewer = model.players.get(viewerId);
  const round = model.currentRound;

  // Public player information.
  const players: PublicPlayerView[] = [
    ...model.players.values(),
  ].map((p) => ({
    id: p.id,
    name: p.name,
    avatar: p.avatar,
    connected: p.connected,
    isHost: p.isHost,
    ready: p.ready,
    isCandidate: p.role === 'candidate',
    candidateSlot: p.candidateSlot,
    ...(model.inLobby && model.settings.candidateMode === 'chosen'
      ? { volunteered: model.volunteers.has(p.id) }
      : {}),
    spectator: p.spectator,
  }));

  // Eligible prompt voters.
  const eligibleVoters = model.seated.filter(
    (p) => p.role !== 'candidate' && p.connected,
  );

  const eligibleBallotVoters = eligibleVoters;

  // Player-specific information.
  const rolesVisible =
    phaseIdx >= ROLE_VISIBLE_FROM &&
    model.phase !== 'NEXT_ELECTION';

  const you: SelfView = {
    playerId: viewerId,

    role:
      viewer && rolesVisible && !viewer.spectator
        ? viewer.role
        : null,

    usesLeft:
      viewer && rolesVisible
        ? viewer.usesLeft
        : 0,

    favourite:
      viewer &&
      rolesVisible &&
      viewer.role === 'biased'
        ? viewer.favourite
        : undefined,

    hasVotedPrompt:
      !!viewer &&
      !!round &&
      round.promptVotes[viewerId] !== undefined,

    hasCastBallot:
      !!viewer &&
      !!round &&
      round.ballots[viewerId] !== undefined,

    hasSkippedSpeech:
      !!viewer && model.speechSkips.has(viewerId),

    hasVotedSkipDebate:
      !!viewer && model.debateSkips.has(viewerId),

    abilityLost:
      viewer && rolesVisible ? viewer.abilityLost : undefined,

    usedThisRound:
      viewer && rolesVisible ? viewer.usesThisRound > 0 : undefined,
  };

  // Build round information.
  let roundView: RoundView | undefined;

  if (round) {
    // Aggregate prompt votes without exposing voter identities.
    const promptCounts: Record<string, number> = {};

    for (const optionId of round.promptOptionIds) {
      promptCounts[optionId] = 0;
    }

    let totalPromptVotes = 0;

    for (const [voterId, promptId] of Object.entries(
      round.promptVotes,
    )) {
      if (
        eligibleVoters.some((p) => p.id === voterId) &&
        round.promptOptionIds.includes(promptId)
      ) {
        promptCounts[promptId]++;
        totalPromptVotes++;
      }
    }

    // Prompt cards are visible during voting and results.
    const showPromptOptions =
      model.phase === 'PROMPT_VOTE' ||
      phaseIdx >= PROMPT_RESULT_FROM;

    const promptOptions: PromptOptionView[] =
      showPromptOptions
        ? round.promptOptionIds.map((id) => ({
            id,
            text: id,
            votes:
              model.phase === 'PROMPT_VOTE' ||
              model.phase === 'PROMPT_RESULT'
                ? promptCounts[id] ?? 0
                : undefined,
          }))
        : [];

    // Winning prompt is revealed after voting.
    let winningPrompt: RoundView['winningPrompt'];

    if (
      phaseIdx >= PROMPT_RESULT_FROM &&
      round.promptId
    ) {
      const winningVotes = promptCounts[round.promptId] ?? 0;

      const percent =
        totalPromptVotes === 0
          ? 0
          : Math.round(
              (winningVotes / totalPromptVotes) * 100,
            );

      winningPrompt = {
        id: round.promptId,
        text: round.promptId,
        percent,
      };
    }

    // Candidate sides are revealed from SIDES_REVEALED onwards.
    const sides =
      phaseIdx >= SIDES_VISIBLE_FROM
        ? { ...round.sides }
        : undefined;

    // Only expose the current speaker during speech phases.
    const isSpeechPhase =
      model.phase === 'SPEECH_1' ||
      model.phase === 'SPEECH_2';

    const speakerId =
      isSpeechPhase
        ? model.speakerId ?? undefined
        : undefined;

    const speechPenaltySeconds =
      isSpeechPhase && model.speakerId
        ? model.speechPenaltySeconds
        : undefined;

    // Count ballots without exposing individual ballots.
    const ballotsCast = Object.keys(round.ballots).filter(
      (voterId) =>
        eligibleBallotVoters.some((p) => p.id === voterId),
    ).length;

    const roundWins = model.candidateIds
      ? Object.fromEntries(
          model.candidateIds.map((id) => [
            id,
            model.roundWins[id] ?? 0,
          ]),
        )
      : {};

    const connectedCandidates = model.candidateIds
      ? model.candidateIds.filter((cid) => model.players.get(cid)?.connected)
      : [];
    const speechSkipCount = connectedCandidates.filter((cid) =>
      model.speechSkips.has(cid),
    ).length;

    const connectedSeated = model.seated.filter((p) => p.connected);
    const debateSkipCount = connectedSeated.filter((p) =>
      model.debateSkips.has(p.id),
    ).length;

    roundView = {
      index: round.index,
      totalRounds: model.totalRounds,

      promptOptions:
        showPromptOptions
          ? promptOptions
          : undefined,

      winningPrompt,

      sides,

      speakerId,

      speechPenaltySeconds,

      speechSkipCount,
      speechSkipTotal: connectedCandidates.length,

      debateSkipCount,
      debateSkipTotal: connectedSeated.length,

      roundWins,

      ballotsCast,

      voterTotal: eligibleBallotVoters.length,

      result:
        model.phase === 'ROUND_RESULT'
          ? round.result
          : undefined,
    };
  }

  // Main filtered room view.
  const view: RoomView = {
    code: model.code,
    phase: model.phase,
    settings: { ...model.settings },
    players,
    you,
    round: roundView,
    chat: model.chatMessages.map((message) => {
      const reactions = model.getReactionCounts(message.id);
      return {
        id: message.id,
        fromId: message.fromId,
        text: message.text,
        kind: message.kind,
        targetId: message.targetId,
        sideTag: message.sideTag,
        ...(reactions ? { reactions } : {}),
        at: message.at,
      };
    }),

    rumourRebuttalEndsAt: model.rumourRebuttalEndsAt,

    activeRumour:
      model.activeRumour &&
      model.rumourRebuttalEndsAt !== null &&
      now < model.rumourRebuttalEndsAt
        ? { ...model.activeRumour }
        : null,

    exposedPlayerIds:
      model.exposedPlayerIds.size > 0
        ? [...model.exposedPlayerIds]
        : undefined,

    mayorId:
      phaseIdx >= idx('MAYOR_ANNOUNCED')
        ? model.mayorId
        : undefined,

    roundWins: model.candidateIds
      ? Object.fromEntries(
          model.candidateIds.map((id) => [id, model.roundWins[id] ?? 0]),
        )
      : undefined,

    totalVotes:
      phaseIdx >= idx('MAYOR_ANNOUNCED') && model.candidateIds
        ? Object.fromEntries(
            model.candidateIds.map((cid) => {
              let sum = 0;
              for (const r of model.roundHistory) {
                if (r.result) {
                  sum += r.result.votes[cid] ?? 0;
                } else {
                  for (const choice of Object.values(r.ballots)) {
                    if (choice === cid) sum += 1;
                  }
                }
              }
              if (model.currentRound?.result) {
                sum += model.currentRound.result.votes[cid] ?? 0;
              }
              return [cid, sum];
            }),
          )
        : undefined,

    phaseEndsAt: model.phaseEndsAt,
    serverNow: now,
    paused: model.paused,
    ...(model.paused && model.pausedPlayerId
      ? { pausedPlayerId: model.pausedPlayerId, pauseEndsAt: model.pauseEndsAt }
      : {}),
  };

  // Reveal secrets only during SECRET_REVEAL and AWARDS.
  if (
    phaseIdx >= SECRET_REVEAL_FROM &&
    model.phase !== 'NEXT_ELECTION'
  ) {
    const all = [...model.players.values()].filter(
      (p) => !p.spectator,
    );

    view.reveal = {
      roles: Object.fromEntries(
        all.map((p) => [p.id, p.role]),
      ),

      favourites: Object.fromEntries(
        all
          .filter((p) => p.favourite)
          .map((p) => [p.id, p.favourite as string]),
      ),

      scores: Object.fromEntries(
        all.map((p) => [p.id, p.score]),
      ),

      awards:
        model.awards.length > 0
          ? model.awards.map((a) => ({ ...a }))
          : undefined,
    };
  }

  return view;
}
