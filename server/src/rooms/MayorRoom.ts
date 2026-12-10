
// The Colyseus room.
// Validate intent -> RoomModel -> machine -> filtered views.

import { Room, ServerError, matchMaker, type Client } from '@colyseus/core';

import {
  DEFAULT_SETTINGS,
  TIMERS_SECONDS,
  MIN_PLAYERS,
  intentSchemas,
  joinOptionsSchema,
  settingsSchema,
  type IntentName,
  type NoticeView,
  type Phase,
  type TimerTickView,
} from '@mayor-race/shared';

import {
  drawPromptOptions,
  tallyPrompt,
  allVoted,
  assignSides,
} from '../game/promptVote.js';

import { assignRoles } from '../game/assign.js';
import { matchCandidateName } from '../game/ballot.js';
import { createPhaseActor, type PhaseActor } from '../game/machine.js';
import { RoomError, RoomModel } from '../game/roomModel.js';
import { generateUniqueRoomCode } from '../game/roomCode.js';
import { buildRoomView } from '../game/views.js';

const KICKED_CODE = 4003;

const PROMPT_POOL = [
  'Pineapple belongs on pizza',
  'Peeing in the shower is acceptable',
  'Cats are better than dogs',
  'Breakfast is the best meal',
  'Money can buy happiness',
  'Summer is better than winter',
  'Video games are better than movies',
  'Socks should never be worn indoors',
  'Everyone should have a pet',
  'Mondays should be holidays',
];

const SAMPLE_RUMOURS = [
  'They secretly practise their victory speech in the mirror.',
  'They once blamed a pigeon for something they did.',
  'They have a suspiciously detailed plan to become mayor.',
  'They think the village rules do not apply to them.',
  'They have been bribing people with imaginary snacks.',
  'They once ran away from a duck and never recovered.',
  'They have been secretly planning their campaign for weeks.',
  'They think they are the most important person in the village.',
] as const;

export class MayorRoom extends Room {
  maxClients = 24;

  private model!: RoomModel;
  private actor!: PhaseActor;

  async onCreate(options: unknown) {
    const code = await generateUniqueRoomCode(async (c) => {
      try {
        return !!(await matchMaker.getRoomById(c));
      } catch {
        return false;
      }
    });

    this.roomId = code;
    this.setPrivate(true);

    const raw = (options as { settings?: unknown } | undefined)?.settings;
    const parsed = settingsSchema.partial().safeParse(raw ?? {});

    this.model = new RoomModel(
      code,
      parsed.success ? parsed.data : DEFAULT_SETTINGS,
    );

    this.actor = createPhaseActor();

    this.actor.subscribe((snap) => {
      if ((snap.value as unknown as string) === 'PAUSED') {
        this.model.phaseEndsAt = null;
        this.broadcastState();
        return;
      }

      const phase = snap.value as unknown as Phase;
      const phaseChanged = phase !== this.model.phase;
      const changed =
        phaseChanged ||
        snap.context.phaseEndsAt !== this.model.phaseEndsAt;

      this.model.phase = phase;
      this.model.phaseEndsAt = snap.context.phaseEndsAt;

      if (phaseChanged) {
        // Initialize a fresh round (archiving any prior completed round).
        if (phase === 'ROUND_START') {
          if (this.model.currentRound) {
            this.model.resetRound();
          }
          this.model.startRound();
        }

        // Draw prompts when voting begins.
        if (
          phase === 'PROMPT_VOTE' &&
          this.model.currentRound
        ) {
          const round = this.model.getCurrentRound();

          round.promptOptionIds = drawPromptOptions(
            PROMPT_POOL,
            this.model.usedPromptIds,
          );

          round.promptVotes = {};
        }

        // Finalize prompt voting.
        if (
          phase === 'PROMPT_RESULT' &&
          this.model.currentRound
        ) {
          this.finalizePromptVote();
        }

        // Randomly assign opposite sides to the candidates.
        if (
          phase === 'SIDES_REVEALED' &&
          this.model.currentRound &&
          this.model.candidateIds
        ) {
          const round = this.model.getCurrentRound();

          if (Object.keys(round.sides).length === 0) {
            round.sides = assignSides(
              this.model.candidateIds,
            );
          }
        }

        // Candidate A speaks first.
        if (
          phase === 'SPEECH_1' &&
          this.model.candidateIds
        ) {
          this.model.startSpeech(
            this.model.candidateIds[0],
          );
        }

        // Candidate B speaks second (skip immediately if B already opted to skip).
        if (
          phase === 'SPEECH_2' &&
          this.model.candidateIds
        ) {
          const secondSpeaker = this.model.candidateIds[1];
          this.model.startSpeech(secondSpeaker);
          if (this.model.speechSkips.has(secondSpeaker)) {
            queueMicrotask(() => {
              if (
                this.model.phase === 'SPEECH_2' &&
                this.model.speakerId === secondSpeaker &&
                this.model.speechSkips.has(secondSpeaker)
              ) {
                this.actor.send({ type: 'FINISH_SPEECH' });
              }
            });
          }
        }

        // Clear speech state when speeches end.
        if (phase === 'DEBATE_CHAT') {
          this.model.finishSpeech();
        }

        // Sudden-death tiebreak: archive the final round, start a tiebreak round with a fresh prompt and sides.
        if (phase === 'TIEBREAK') {
          this.model.finishSpeech();
          if (this.model.currentRound) {
            this.model.resetRound();
          }
          const tieRound = this.model.startRound({ tiebreak: true });
          const [tiePrompt] = drawPromptOptions(
            PROMPT_POOL,
            this.model.usedPromptIds,
          );
          if (tiePrompt) {
            tieRound.promptId = tiePrompt;
            if (!this.model.usedPromptIds.includes(tiePrompt)) {
              this.model.usedPromptIds.push(tiePrompt);
            }
          }
          if (this.model.candidateIds) {
            tieRound.sides = assignSides(this.model.candidateIds);
          }
        }

        // A new ballot phase starts with no unconfirmed selections.
        // Pending selections are private and must never carry between ballots.
        if (phase === 'BALLOT') {
          this.model.clearPendingBallots();
        }

        // Tally ballots and update roundWins / scoring when entering ROUND_RESULT.
        if (phase === 'ROUND_RESULT') {
          this.model.finishSpeech();
          const finalized = this.model.finalizeCurrentRound();
          if (finalized) {
            const isFinalScheduledRound =
              this.model.currentRoundIndex + 1 >= this.model.totalRounds;
            this.actor.send({
              type: 'SET_TIE',
              tied:
                isFinalScheduledRound &&
                !snap.context.tieBreak &&
                finalized.isElectionTied,
            });
            this.broadcast('round_result', finalized.result);
          }
        }

        // Resolve mayor and endgame scoring when entering MAYOR_ANNOUNCED.
        if (phase === 'MAYOR_ANNOUNCED') {
          this.model.finishSpeech();
          const election = this.model.finalizeElection();
          if (election) {
            this.broadcast('game_result', election);
          }
        }

        if (phase === 'LOBBY') {
          this.model.finishSpeech();
          this.model.resumeFromPause();
        }
      }

      if (changed) {
        this.broadcastState();
      }
    });

    this.actor.start();

    for (const name of Object.keys(intentSchemas) as IntentName[]) {
      this.onMessage(name, (client, payload) =>
        this.handleIntent(client, name, payload),
      );
    }

    this.onMessage('*', () => {});

    this.clock.setInterval(() => this.tick(), 1000);
  }

  onAuth(_client: Client, options: unknown) {
    const parsed = joinOptionsSchema.safeParse(options);

    if (!parsed.success) {
      throw new ServerError(4002, 'INVALID_OPTIONS');
    }

    if (this.model?.isFull) {
      throw new ServerError(4001, 'ROOM_FULL');
    }

    return true;
  }

  onJoin(client: Client, options: unknown) {
    const { name, avatar } = joinOptionsSchema.parse(options);

    try {
      this.model.join(client.sessionId, { name, avatar });
    } catch (e) {
      if (e instanceof RoomError) {
        throw new ServerError(4001, e.code);
      }

      throw e;
    }

    this.broadcastState();
  }

  onDrop(client: Client) {
    const player = this.model.players.get(client.sessionId);
    if (!this.model.inLobby && player && !player.spectator) {
      this.model.setConnected(client.sessionId, false);
      // Allow 30 seconds to reconnect using Colyseus reconnectionToken.
      this.allowReconnection(
        client,
        TIMERS_SECONDS.CANDIDATE_DISCONNECT_GRACE,
      ).catch(() => {});

      if (player.role === 'candidate' && !this.model.paused) {
        this.model.pauseForCandidate(client.sessionId, Date.now());
        this.actor.send({ type: 'PAUSE' });
        return;
      }

      this.broadcastState();
    }
  }

  onReconnect(client: Client) {
    this.model.setConnected(client.sessionId, true);

    if (this.model.paused && this.model.pausedPlayerId === client.sessionId) {
      this.model.resumeFromPause();
      this.actor.send({ type: 'RESUME' });
      return;
    }

    this.broadcastState();
  }

  onLeave(client: Client) {
    if (this.model.paused && this.model.pausedPlayerId === client.sessionId) {
      const wasSpeaker =
        (this.model.phase === 'SPEECH_1' || this.model.phase === 'SPEECH_2') &&
        this.model.speakerId === client.sessionId;
      this.model.resumeFromPause();
      this.actor.send({ type: 'RESUME' });
      if (wasSpeaker) {
        this.actor.send({ type: 'FINISH_SPEECH' });
      }
    }

    this.removePlayer(client.sessionId, 'player_left');
  }

  onDispose() {
    this.actor?.stop();
  }

  // --------------------------------------------------
  // INTENTS
  // --------------------------------------------------

  private handleIntent(
    client: Client,
    name: IntentName,
    payload: unknown,
  ) {
    const parsed = intentSchemas[name].safeParse(payload ?? {});

    if (!parsed.success) return;

    const data = parsed.data as any;
    const id = client.sessionId;
    const m = this.model;

    switch (name) {
      case 'ready':
        m.setReady(id, data.ready);
        break;

      case 'set_name':
        m.setName(id, data.name);
        break;

      case 'set_avatar':
        m.setAvatar(id, data.avatar);
        break;

      case 'volunteer':
        if (!m.setVolunteer(id, data.volunteer)) return;
        break;

      case 'leave':
        client.leave();
        return;

      case 'change_settings':
        m.changeSettings(id, data);
        break;

      case 'kick': {
        const removed = m.kick(id, data.playerId);

        if (removed) {
          const target = this.clients.getById(removed);

          this.sendNotice(target, {
            kind: 'kicked',
            playerId: removed,
          });

          target?.leave(KICKED_CODE);
        }

        break;
      }

      // --------------------------------
      // PROMPT VOTING
      // --------------------------------

      case 'vote_prompt': {
        if (m.phase !== 'PROMPT_VOTE') return;

        const round = m.currentRound;
        const player = m.players.get(id);

        if (!round || !player) return;

        if (
          player.role === 'candidate' ||
          player.spectator ||
          !player.connected
        ) {
          return;
        }

        if (round.promptVotes[id] !== undefined) return;

        if (!round.promptOptionIds.includes(data.promptId)) return;

        round.promptVotes[id] = data.promptId;

        const eligible = m.seated
          .filter(
            (p) =>
              p.role !== 'candidate' &&
              p.connected,
          )
          .map((p) => p.id);

        if (allVoted(round.promptVotes, eligible)) {
          this.actor.send({
            type: 'PROMPT_VOTING_COMPLETE',
          });

          return;
        }

        this.broadcastState();
        return;
      }

      // --------------------------------
      // BALLOT: MATCH A NAME TO A CANDIDATE
      // --------------------------------

      case 'cast_ballot': {
        if (!m.isEligibleBallotVoter(id)) return;

        const round = m.currentRound;
        const candidateIds = m.candidateIds;

        if (!round || !candidateIds) return;

        if (round.ballots[id] !== undefined) {
          client.send('ballot_status', { status: 'already_voted' });
          return;
        }

        const candidates = candidateIds.map((candidateId) => {
          const player = m.players.get(candidateId);
          return player ? { id: player.id, name: player.name } : null;
        });

        if (candidates.some((candidate) => candidate === null)) return;

        const result = matchCandidateName(
          data.name,
          candidates as { id: string; name: string }[],
        );

        if (result.status !== 'matched') {
          client.send('ballot_match', { status: result.status });
          return;
        }

        if (!m.setPendingBallot(id, result.candidate.id)) return;

        // Only the voter receives the matched candidate's identity.
        client.send('ballot_match', {
          status: 'matched',
          candidateId: result.candidate.id,
          candidateName: result.candidate.name,
        });
        return;
      }

      // --------------------------------
      // BALLOT: CONFIRM THE MATCHED CANDIDATE
      // --------------------------------

      case 'confirm_ballot': {
        if (!m.isEligibleBallotVoter(id)) return;

        const pendingCandidateId = m.getPendingBallot(id);

        // Confirmation must match the candidate shown to this voter.
        if (!pendingCandidateId || pendingCandidateId !== data.candidateId) {
          client.send('ballot_status', { status: 'invalid_confirmation' });
          return;
        }

        const recorded = m.recordBallot(id, data.candidateId);

        if (!recorded) {
          client.send('ballot_status', { status: 'rejected' });
          return;
        }

        client.send('ballot_status', { status: 'recorded' });

        const eligible = m.seated
          .filter((p) => p.role !== 'candidate' && p.connected)
          .map((p) => p.id);

        if (allVoted(m.getCurrentRound().ballots, eligible)) {
          this.actor.send({ type: 'BALLOT_COMPLETE' });
          return;
        }

        this.broadcastState();
        return;
      }

      // --------------------------------
      // BALLOT: DIRECT CANDIDATE CHOICE
      // --------------------------------

      case 'choose_ballot': {
        if (!m.isEligibleBallotVoter(id)) return;

        if (!m.isBallotChoiceAllowed(id, data.candidateId)) {
          client.send('ballot_status', { status: 'biased_forced' });
          return;
        }

        if (!m.castDirectBallot(id, data.candidateId)) {
          client.send('ballot_status', { status: 'rejected' });
          return;
        }

        client.send('ballot_status', { status: 'recorded' });

        const eligible = m.seated
          .filter((p) => p.role !== 'candidate' && p.connected)
          .map((p) => p.id);

        if (allVoted(m.getCurrentRound().ballots, eligible)) {
          this.actor.send({ type: 'BALLOT_COMPLETE' });
          return;
        }

        this.broadcastState();
        return;
      }

      // --------------------------------
      // CHAT
      // --------------------------------

      case 'chat': {
        if (!m.recordChat(id, data.text)) return;
        this.broadcastState();
        return;
      }

      case 'react': {
        if (!m.recordReaction(id, data.kind, data.messageId)) return;
        this.broadcastState();
        return;
      }

      // --------------------------------
      // RUMOUR SPREADER
      // --------------------------------

      case 'spread_rumour': {
        const index = Math.floor(Math.random() * SAMPLE_RUMOURS.length);
        const rumourText = SAMPLE_RUMOURS[index];
        const cardId = `sample-${index + 1}`;

        if (!m.recordRumour(id, data.targetId, cardId, rumourText)) {
          return;
        }

        if (m.activeRumour) {
          this.broadcast('rumour_shown', m.activeRumour);
        }
        this.broadcastState();
        return;
      }

      // --------------------------------
      // SNITCH ACCUSATION
      // --------------------------------

      case 'accuse': {
        const res = m.recordAccusation(id, data.targetId, data.claimed);
        if (!res) return;

        this.broadcast('accusation_result', res);
        this.broadcastState();
        return;
      }

      // --------------------------------
      // BOOING GUY
      // --------------------------------

      case 'boo': {
        // Booing is intentionally limited to the two candidate speech phases.
        if (m.phase !== 'SPEECH_1' && m.phase !== 'SPEECH_2') return;

        if (!m.recordBoo(id)) return;

        // Re-enter the speech state with a shorter remaining timer.
        this.actor.send({
          type: 'BOO',
          seconds: TIMERS_SECONDS.BOO_PENALTY,
        });

        this.broadcastState();
        return;
      }

      // --------------------------------
      // SPEECH MANAGEMENT (both candidates can skip)
      // --------------------------------

      case 'finish_speech': {
        const res = m.recordSpeechSkip(id);
        if (!res.ok) return;

        if (m.phase === 'TIEBREAK') {
          if (res.allCandidatesSkipped) {
            this.actor.send({ type: 'TIEBREAK_COMPLETE' });
          } else {
            this.broadcastState();
          }
          return;
        }

        if (res.isActiveSpeaker) {
          this.actor.send({ type: 'FINISH_SPEECH' });
          return;
        }

        this.broadcastState();
        return;
      }

      // --------------------------------
      // DISCUSSION SKIP VOTE (unanimous)
      // --------------------------------

      case 'skip_debate': {
        const res = m.recordDebateSkip(id);
        if (!res.ok) return;

        if (res.allSkipped) {
          this.actor.send({ type: 'DEBATE_COMPLETE' });
        } else {
          this.broadcastState();
        }
        return;
      }

      // --------------------------------
      // GAME START
      // --------------------------------

      case 'start_game': {
        if (!m.canStart(id)) return;

        m.prepareStart();

        const candidateIds = assignRoles(
          [...m.players.values()],
          {
            candidateMode: m.settings.candidateMode,
            rolesEnabled: m.settings.rolesEnabled,
            volunteers: [...m.volunteers],
          },
        );

        m.startGame(candidateIds);

        this.actor.send({
          type: 'START',
          totalRounds: m.settings.rounds,
          speechSeconds: m.settings.speechSeconds,
        });

        return;
      }

      case 'skip_phase':
        // Discussion time can only be skipped by unanimous skip_debate vote.
        if (m.phase === 'DEBATE_CHAT') return;
        if (m.players.get(id)?.isHost) {
          this.actor.send({ type: 'SKIP' });
        }
        return;

      case 'rematch':
        if (
          m.phase === 'NEXT_ELECTION' &&
          m.players.get(id)?.isHost
        ) {
          this.actor.send({ type: 'REMATCH' });
          m.resetToLobby();
        }
        break;

      default:
        return;
    }

    this.broadcastState();
  }

  // --------------------------------------------------
  // HELPERS
  // --------------------------------------------------

  private finalizePromptVote() {
    const round = this.model.currentRound;

    if (!round || round.promptId) return;

    const eligible = this.model.seated
      .filter(
        (p) =>
          p.role !== 'candidate' &&
          p.connected,
      )
      .map((p) => p.id);

    const result = tallyPrompt(
      round.promptOptionIds,
      round.promptVotes,
      eligible,
    );

    round.promptId = result.winnerId;

    if (!this.model.usedPromptIds.includes(result.winnerId)) {
      this.model.usedPromptIds.push(result.winnerId);
    }

    console.log('Prompt voting completed:', {
      winner: result.winnerId,
      counts: result.counts,
      totalVotes: result.totalVotes,
      percentage: result.percent,
    });
  }

  private removePlayer(
    id: string,
    kind: NoticeView['kind'],
  ) {
    const res = this.model.leave(id);

    if (!res.name) return;

    this.broadcastNotice({
      kind,
      playerId: id,
      name: res.name,
    });

    if (res.newHostId) {
      this.broadcastNotice({
        kind: 'host_changed',
        playerId: res.newHostId,
      });
    }

    if (
      !this.model.inLobby &&
      this.model.connectedSeatedCount < MIN_PLAYERS
    ) {
      this.broadcastNotice({ kind: 'game_aborted' });

      this.actor.send({ type: 'ABORT' });

      this.model.resetToLobby();
    } else if (this.model.phase === 'DEBATE_CHAT' && this.model.allDebateSkipped()) {
      this.actor.send({ type: 'DEBATE_COMPLETE' });
      return;
    } else if (this.model.phase === 'TIEBREAK' && this.model.allCandidatesSkippedSpeech()) {
      this.actor.send({ type: 'TIEBREAK_COMPLETE' });
      return;
    }

    this.broadcastState();
  }

  private broadcastState() {
    const now = Date.now();

    for (const c of this.clients) {
      c.send(
        'state_changed',
        buildRoomView(this.model, c.sessionId, now),
      );
    }
  }

  private broadcastNotice(n: NoticeView) {
    this.broadcast('notice', n);
  }

  private sendNotice(
    c: Client | undefined,
    n: NoticeView,
  ) {
    c?.send('notice', n);
  }

  private tick() {
    const now = Date.now();
    const endsAt = this.model.phaseEndsAt;

    // The rebuttal timer is independent of the main phase timer.
    if (this.model.expireRumourRebuttal(now)) {
      this.broadcastState();
    }

    if (endsAt === null) return;

    const payload: TimerTickView = {
      phase: this.model.phase,
      endsAt,
      serverNow: now,
    };

    this.broadcast('timer_tick', payload);
  }
}
