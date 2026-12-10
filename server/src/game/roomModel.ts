
// Pure game model for one room (no Colyseus, no timers).
// The room class wires it to sockets.
// Everything here is the full truth (ServerPlayer holds secrets).
// Never serialise it: use views.ts.

import {
  AVATARS,
  DEFAULT_SETTINGS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  RECOMMENDED_MIN_PLAYERS,
  defaultRounds,
  ABILITY_LIMITS,
  ABILITY_PHASES,
  TIMERS_SECONDS,
  type AccusationResultView,
  type Avatar,
  type ChatMessageView,
  type Phase,
  type ReactionKind,
  type RoundResultView,
  type RumourShownView,
  type ServerPlayer,
  type ServerRound,
  type Settings,
} from '@mayor-race/shared';
import type { Rng } from './assign.js';
import {
  applyEndgameScoring,
  applyRoundScoring,
  computeAwards,
  resolveMayorId,
  tallyBallots,
  type AwardEntry,
} from './scoring.js';

export class RoomError extends Error {
  constructor(public code: 'ROOM_FULL' | 'INVALID_OPTIONS') {
    super(code);
  }
}

export interface JoinResult {
  player: ServerPlayer;
  spectator: boolean;
}

export interface LeaveResult {
  removed: boolean;
  name: string;
  newHostId?: string;
}

/** "Priya", "Priya 2", "Priya 3"... */
export function uniqueName(
  wanted: string,
  taken: string[],
  max = 16,
): string {
  const lower = new Set(taken.map((n) => n.toLowerCase()));
  const base = wanted.trim().slice(0, max);

  if (!lower.has(base.toLowerCase())) return base;

  for (let i = 2; i < 100; i++) {
    const suffix = ` ${i}`;
    const candidate =
      base.slice(0, max - suffix.length).trimEnd() + suffix;

    if (!lower.has(candidate.toLowerCase())) return candidate;
  }

  return base;
}

export class RoomModel {
  phase: Phase = 'LOBBY';
  phaseEndsAt: number | null = null;
  settings: Settings;

  players = new Map<string, ServerPlayer>();

  // --------------------------------
  // GAME STATE
  // --------------------------------

  mayorId?: string;

  candidateIds: [string, string] | null = null;

  currentRound: ServerRound | null = null;

  roundHistory: ServerRound[] = [];

  currentRoundIndex = 0;

  totalRounds = 3;

  roundWins: Record<string, number> = {};

  usedPromptIds: string[] = [];

  // --------------------------------
  // SPEECH STATE
  // --------------------------------

  /** Candidate currently giving their speech. */
  speakerId: string | null = null;

  /** Total seconds removed from the current speaker's speech. */
  speechPenaltySeconds = 0;

  // --------------------------------
  // CHAT AND RUMOUR STATE
  // --------------------------------

  /** Public chat feed. Never put private role/ability data in these messages. */
  chatMessages: ChatMessageView[] = [];

  /** Server-owned deadline for the targeted candidate's rumour rebuttal. */
  rumourRebuttalEndsAt: number | null = null;

  /** Public active rumour banner while its rebuttal window is open. */
  activeRumour: RumourShownView | null = null;

  /** Publicly exposed players caught by the Snitch. */
  exposedPlayerIds = new Set<string>();

  /** End-of-game awards computed when the mayor is announced. */
  awards: AwardEntry[] = [];

  /** Pause state when a candidate disconnects mid-game. */
  paused = false;
  pausedPlayerId?: string;
  pauseEndsAt: number | null = null;

  private chatMessageSequence = 0;

  /** Server-side reaction tracking: messageId -> kind -> Set<playerId>. */
  private messageReactions = new Map<string, Record<ReactionKind, Set<string>>>();

  /** Unconfirmed ballot selections; server-only and never included in a view. */
  private pendingBallots = new Map<string, string>();

  /** Seated players who volunteered to run when candidateMode is 'chosen'. */
  volunteers = new Set<string>();

  /** Candidates who voted/clicked to skip speaking time in the current round. */
  speechSkips = new Set<string>();

  /** Connected seated players who voted to skip the current DEBATE_CHAT phase. */
  debateSkips = new Set<string>();

  private roundsTouched = false;

  constructor(
    public readonly code: string,
    settings: Partial<Settings> = {},
  ) {
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...settings,
    } as Settings;

    this.settings.maxPlayers = clamp(
      this.settings.maxPlayers,
      MIN_PLAYERS,
      MAX_PLAYERS,
    );

    this.roundsTouched = settings.rounds !== undefined;
  }

  // --------------------------------
  // GETTERS
  // --------------------------------

  get seated(): ServerPlayer[] {
    return [...this.players.values()].filter(
      (p) => !p.spectator,
    );
  }

  get host(): ServerPlayer | undefined {
    return [...this.players.values()].find(
      (p) => p.isHost,
    );
  }

  get inLobby() {
    return this.phase === 'LOBBY';
  }

  get isFull() {
    return (
      this.inLobby &&
      this.seated.length >= this.settings.maxPlayers
    );
  }

  get connectedSeatedCount() {
    return this.seated.filter((p) => p.connected).length;
  }

  // --------------------------------
  // ROUND MANAGEMENT
  // --------------------------------

  /** Creates an empty round with all required server-side fields. */
  private createEmptyRound(index: number): ServerRound {
    return {
      index,
      promptOptionIds: [],
      promptVotes: {},
      sides: {},
      ballots: {},
      boosUsed: 0,
      boosOnSpeaker: {},
      boos: [],
      rumours: [],
    };
  }

  /** Initializes a new game after candidates have been assigned. */
  startGame(candidateIds: [string, string]): void {
    if (!this.inLobby) {
      throw new Error('Game has already started');
    }

    if (this.seated.length < MIN_PLAYERS) {
      throw new Error('Not enough players');
    }

    const [candidateA, candidateB] = candidateIds;

    if (
      candidateA === candidateB ||
      !this.players.has(candidateA) ||
      !this.players.has(candidateB)
    ) {
      throw new Error('Invalid candidate IDs');
    }

    const playerA = this.players.get(candidateA)!;
    const playerB = this.players.get(candidateB)!;

    if (playerA.spectator || playerB.spectator) {
      throw new Error('Candidates must be seated players');
    }

    this.candidateIds = [candidateA, candidateB];

    this.totalRounds = this.settings.rounds;
    this.currentRoundIndex = 0;
    this.currentRound = null;
    this.roundHistory = [];
    this.usedPromptIds = [];
    this.clearPendingBallots();
    this.volunteers.clear();
    this.speechSkips.clear();
    this.debateSkips.clear();
    this.exposedPlayerIds.clear();
    this.awards = [];
    this.paused = false;
    this.pausedPlayerId = undefined;
    this.pauseEndsAt = null;
    this.chatMessages = [];
    this.messageReactions.clear();
    this.rumourRebuttalEndsAt = null;
    this.activeRumour = null;
    this.chatMessageSequence = 0;

    this.speakerId = null;
    this.speechPenaltySeconds = 0;

    this.roundWins = {
      [candidateA]: 0,
      [candidateB]: 0,
    };

    this.mayorId = undefined;
  }

  /** Starts the next round (or a sudden-death tiebreak round). */
  startRound(opts?: { tiebreak?: boolean }): ServerRound {
    if (!this.candidateIds) {
      throw new Error('Candidates have not been assigned');
    }

    if (this.currentRound) {
      throw new Error('A round is already active');
    }

    if (!opts?.tiebreak && this.currentRoundIndex >= this.totalRounds) {
      throw new Error('All rounds have been completed');
    }

    // Clear any unconfirmed selections from a previous ballot.
    this.clearPendingBallots();
    this.speechSkips.clear();
    this.debateSkips.clear();
    this.rumourRebuttalEndsAt = null;
    this.activeRumour = null;

    // Reset per-round ability usage counters.
    for (const player of this.players.values()) {
      player.usesThisRound = 0;
    }

    this.speakerId = null;
    this.speechPenaltySeconds = 0;

    this.currentRound = this.createEmptyRound(
      this.currentRoundIndex,
    );

    return this.currentRound;
  }

  /** Safely retrieves the active round. */
  getCurrentRound(): ServerRound {
    if (!this.currentRound) {
      throw new Error('No active round');
    }

    return this.currentRound;
  }

  // --------------------------------
  // SPEECH MANAGEMENT
  // --------------------------------

  /**
   * Sets the candidate who is currently speaking.
   * Only assigned candidates can become speakers.
   */
  startSpeech(speakerId: string): boolean {
    const round = this.currentRound;

    if (!round || !this.candidateIds) {
      return false;
    }

    if (!this.candidateIds.includes(speakerId)) {
      return false;
    }

    const speaker = this.players.get(speakerId);

    if (!speaker || speaker.spectator) {
      return false;
    }

    this.speakerId = speakerId;
    this.speechPenaltySeconds = 0;

    return true;
  }

  /**
   * Records additional speech penalty seconds.
   * The caller must validate the tomato action and penalty limit.
   */
  addSpeechPenalty(seconds: number): boolean {
    if (
      !this.speakerId ||
      !Number.isFinite(seconds) ||
      seconds <= 0
    ) {
      return false;
    }

    this.speechPenaltySeconds += seconds;

    return true;
  }

  /**
   * Records one Booing Guy tomato during an active candidate speech.
   * Returns false if the action is not legal.
   */
  recordBoo(booerId: string): boolean {
    const round = this.currentRound;
    const booer = this.players.get(booerId);
    const speaker = this.speakerId
      ? this.players.get(this.speakerId)
      : undefined;

    if (
      (this.phase !== 'SPEECH_1' && this.phase !== 'SPEECH_2') ||
      !round ||
      !booer ||
      !booer.connected ||
      booer.spectator ||
      booer.role !== 'booing' ||
      booer.abilityLost ||
      booer.usesLeft <= 0 ||
      !this.speakerId ||
      !speaker ||
      !speaker.connected ||
      speaker.role !== 'candidate' ||
      booerId === this.speakerId ||
      round.boosUsed >= ABILITY_LIMITS.booing.total
    ) {
      return false;
    }

    booer.usesLeft -= 1;
    booer.usesThisRound += 1;
    round.boosUsed += 1;
    round.boosOnSpeaker[this.speakerId] =
      (round.boosOnSpeaker[this.speakerId] ?? 0) + 1;
    round.boos.push({ byId: booerId, targetId: this.speakerId });

    return this.addSpeechPenalty(5);
  }

  /** Clears the current speaker and their speech penalty. */
  finishSpeech(): void {
    this.speakerId = null;
    this.speechPenaltySeconds = 0;
  }

  /**
   * Records a candidate's request to skip speaking time.
   * Both candidates can skip during SPEECH_1, SPEECH_2, or TIEBREAK.
   */
  recordSpeechSkip(playerId: string): {
    ok: boolean;
    isActiveSpeaker: boolean;
    allCandidatesSkipped: boolean;
  } {
    const player = this.players.get(playerId);
    if (
      (this.phase !== 'SPEECH_1' &&
        this.phase !== 'SPEECH_2' &&
        this.phase !== 'TIEBREAK') ||
      !player ||
      player.spectator ||
      !player.connected ||
      player.role !== 'candidate'
    ) {
      return { ok: false, isActiveSpeaker: false, allCandidatesSkipped: false };
    }

    this.speechSkips.add(playerId);
    const isActiveSpeaker =
      (this.phase === 'SPEECH_1' || this.phase === 'SPEECH_2') &&
      this.speakerId === playerId;

    return {
      ok: true,
      isActiveSpeaker,
      allCandidatesSkipped: this.allCandidatesSkippedSpeech(),
    };
  }

  allCandidatesSkippedSpeech(): boolean {
    if (!this.candidateIds) return false;
    const connected = this.candidateIds.filter(
      (cid) => this.players.get(cid)?.connected,
    );
    return (
      connected.length > 0 &&
      connected.every((cid) => this.speechSkips.has(cid))
    );
  }

  /**
   * Records a seated player's vote to skip DEBATE_CHAT.
   * Discussion only skips early once every connected seated player has voted skip.
   */
  recordDebateSkip(playerId: string): { ok: boolean; allSkipped: boolean } {
    const player = this.players.get(playerId);
    if (
      this.phase !== 'DEBATE_CHAT' ||
      !player ||
      player.spectator ||
      !player.connected
    ) {
      return { ok: false, allSkipped: false };
    }

    this.debateSkips.add(playerId);
    return { ok: true, allSkipped: this.allDebateSkipped() };
  }

  allDebateSkipped(): boolean {
    const eligible = this.seated.filter((p) => p.connected);
    return (
      eligible.length > 0 &&
      eligible.every((p) => this.debateSkips.has(p.id))
    );
  }

  // --------------------------------
  // CHAT AND RUMOUR MANAGEMENT
  // --------------------------------

  private nextChatId(): string {
    this.chatMessageSequence += 1;
    return `${Date.now()}-${this.chatMessageSequence}`;
  }

  /** Records a normal chat message or a targeted candidate's rebuttal. */
  recordChat(playerId: string, text: string): boolean {
    const player = this.players.get(playerId);
    const cleanText = text.trim();

    if (
      !player ||
      !player.connected ||
      player.spectator ||
      cleanText.length === 0 ||
      cleanText.length > 200
    ) {
      return false;
    }

    const isDebateChat = this.phase === 'DEBATE_CHAT';
    const isActiveSpeaker =
      (this.phase === 'SPEECH_1' || this.phase === 'SPEECH_2') &&
      this.speakerId === playerId;
    const isTiebreakCandidate =
      this.phase === 'TIEBREAK' && player.role === 'candidate';
    const isActiveRumourTarget =
      this.rumourRebuttalEndsAt !== null &&
      Date.now() < this.rumourRebuttalEndsAt &&
      !!this.currentRound?.rumours.some(
        (rumour) => rumour.targetId === playerId,
      );

    if (
      !isDebateChat &&
      !isActiveSpeaker &&
      !isTiebreakCandidate &&
      !isActiveRumourTarget
    ) {
      return false;
    }

    this.chatMessages.push({
      id: this.nextChatId(),
      fromId: playerId,
      text: cleanText,
      kind: 'chat',
      sideTag: this.currentRound?.sides[playerId],
      at: Date.now(),
    });

    if (this.chatMessages.length > 100) {
      this.chatMessages.shift();
    }

    return true;
  }

  /**
   * Records a rumour privately and publishes an anonymous chat bubble.
   * The sender ID is stored only in ServerRound.rumours.byId.
   */
  recordRumour(
    spreaderId: string,
    targetId: string,
    cardId: string,
    text: string,
  ): boolean {
    const round = this.currentRound;
    const spreader = this.players.get(spreaderId);
    const target = this.players.get(targetId);

    if (
      !round ||
      !spreader ||
      !target ||
      !spreader.connected ||
      !target.connected ||
      spreader.spectator ||
      target.spectator ||
      spreader.role !== 'rumour' ||
      spreader.abilityLost ||
      spreader.usesLeft <= 0 ||
      spreader.usesThisRound >= ABILITY_LIMITS.rumour.perRound ||
      !ABILITY_PHASES.includes(this.phase) ||
      !this.candidateIds?.includes(targetId) ||
      spreaderId === targetId ||
      round.rumours.length >= ABILITY_LIMITS.rumour.perRound
    ) {
      return false;
    }

    const cleanText = text.trim();
    if (!cleanText) return false;

    // This is server-only data. Never copy byId into ChatMessageView.
    round.rumours.push({
      targetId,
      byId: spreaderId,
      cardId,
    });

    spreader.usesLeft -= 1;
    spreader.usesThisRound += 1;

    const rebuttalEndsAt = Date.now() + TIMERS_SECONDS.RUMOUR_REBUTTAL * 1000;
    this.rumourRebuttalEndsAt = rebuttalEndsAt;
    this.activeRumour = {
      targetId,
      text: cleanText,
      rebuttalEndsAt,
    };

    this.chatMessages.push({
      id: this.nextChatId(),
      fromId: '',
      text: cleanText,
      kind: 'rumour',
      targetId,
      at: Date.now(),
    });

    if (this.chatMessages.length > 100) {
      const removed = this.chatMessages.shift();
      if (removed) this.messageReactions.delete(removed.id);
    }

    return true;
  }

  /** Clears an expired rebuttal deadline; returns true when it expired. */
  expireRumourRebuttal(now = Date.now()): boolean {
    if (
      this.rumourRebuttalEndsAt === null ||
      now < this.rumourRebuttalEndsAt
    ) {
      return false;
    }

    this.rumourRebuttalEndsAt = null;
    this.activeRumour = null;
    return true;
  }

  /** Records or toggles a reaction on a chat message. */
  recordReaction(
    playerId: string,
    kind: ReactionKind,
    messageId?: string,
  ): boolean {
    const player = this.players.get(playerId);
    if (
      !player ||
      !player.connected ||
      player.spectator ||
      this.chatMessages.length === 0
    ) {
      return false;
    }

    const targetMsg = messageId
      ? this.chatMessages.find((m) => m.id === messageId)
      : this.chatMessages[this.chatMessages.length - 1];

    if (!targetMsg) return false;

    let map = this.messageReactions.get(targetMsg.id);
    if (!map) {
      map = {
        tomato: new Set<string>(),
        star: new Set<string>(),
        question: new Set<string>(),
      };
      this.messageReactions.set(targetMsg.id, map);
    }

    const set = map[kind];
    if (set.has(playerId)) {
      set.delete(playerId);
    } else {
      set.add(playerId);
    }

    return true;
  }

  getReactionCounts(messageId: string): Partial<Record<ReactionKind, number>> | undefined {
    const map = this.messageReactions.get(messageId);
    if (!map) return undefined;
    const out: Partial<Record<ReactionKind, number>> = {};
    if (map.tomato.size > 0) out.tomato = map.tomato.size;
    if (map.star.size > 0) out.star = map.star.size;
    if (map.question.size > 0) out.question = map.question.size;
    return Object.keys(out).length > 0 ? out : undefined;
  }

  /**
   * Snitch accusation: 1 per game during ABILITY_PHASES.
   * If correct, target is exposed and loses their ability and points.
   */
  recordAccusation(
    accuserId: string,
    targetId: string,
    claimed: 'biased' | 'rumour',
  ): AccusationResultView | null {
    const round = this.currentRound;
    const accuser = this.players.get(accuserId);
    const target = this.players.get(targetId);

    if (
      !round ||
      !ABILITY_PHASES.includes(this.phase) ||
      !accuser ||
      !target ||
      !accuser.connected ||
      accuser.spectator ||
      target.spectator ||
      accuser.role !== 'snitch' ||
      accuser.abilityLost ||
      accuser.usesLeft <= 0 ||
      accuser.usesThisRound >= ABILITY_LIMITS.snitch.perRound ||
      accuserId === targetId ||
      target.role === 'candidate' ||
      round.accusation !== undefined
    ) {
      return null;
    }

    accuser.usesLeft -= 1;
    accuser.usesThisRound += 1;

    const correct = target.role === claimed && !target.abilityLost;
    round.accusation = {
      by: accuserId,
      target: targetId,
      claimed,
      correct,
    };

    if (correct) {
      target.abilityLost = true;
      target.usesLeft = 0;
      target.score = 0;
      this.exposedPlayerIds.add(targetId);
    }

    return {
      accuserId,
      targetId,
      claimed,
      correct,
      exposedRole: correct ? claimed : undefined,
    };
  }

  // --------------------------------
  // CONNECTION & PAUSE MANAGEMENT
  // --------------------------------

  setConnected(id: string, connected: boolean): void {
    const p = this.players.get(id);
    if (p) {
      p.connected = connected;
    }
  }

  pauseForCandidate(candidateId: string, now = Date.now()): void {
    this.paused = true;
    this.pausedPlayerId = candidateId;
    this.pauseEndsAt = now + TIMERS_SECONDS.CANDIDATE_DISCONNECT_GRACE * 1000;
  }

  resumeFromPause(): void {
    this.paused = false;
    this.pausedPlayerId = undefined;
    this.pauseEndsAt = null;
  }

  // --------------------------------
  // BALLOT MANAGEMENT
  // --------------------------------

  /** True only for a connected, seated non-candidate during BALLOT. */
  isEligibleBallotVoter(voterId: string): boolean {
    const player = this.players.get(voterId);

    return (
      this.phase === 'BALLOT' &&
      !!this.currentRound &&
      !!this.candidateIds &&
      !!player &&
      player.connected &&
      !player.spectator &&
      player.role !== 'candidate'
    );
  }

  /**
   * Checks Biased Guy forced-ballot rule:
   * an unexposed Biased Guy must always vote for their secret favourite.
   */
  isBallotChoiceAllowed(voterId: string, candidateId: string): boolean {
    const voter = this.players.get(voterId);
    if (!voter || !this.candidateIds?.includes(candidateId)) return false;
    if (voter.role === 'biased' && !voter.abilityLost && voter.favourite) {
      return candidateId === voter.favourite;
    }
    return true;
  }

  /** Stores a private, unconfirmed candidate selection for this voter. */
  setPendingBallot(voterId: string, candidateId: string): boolean {
    if (!this.isEligibleBallotVoter(voterId)) return false;
    if (!this.isBallotChoiceAllowed(voterId, candidateId)) return false;

    const round = this.currentRound!;
    if (round.ballots[voterId] !== undefined) return false;

    this.pendingBallots.set(voterId, candidateId);
    return true;
  }

  getPendingBallot(voterId: string): string | undefined {
    return this.pendingBallots.get(voterId);
  }

  clearPendingBallot(voterId: string): void {
    this.pendingBallots.delete(voterId);
  }

  clearPendingBallots(): void {
    this.pendingBallots.clear();
  }

  /** Records a ballot directly from a two-candidate choice UI. */
  castDirectBallot(voterId: string, candidateId: string): boolean {
    if (!this.isEligibleBallotVoter(voterId)) return false;
    if (!this.isBallotChoiceAllowed(voterId, candidateId)) return false;

    const round = this.currentRound!;
    if (round.ballots[voterId] !== undefined) return false;

    this.pendingBallots.delete(voterId);
    round.ballots[voterId] = candidateId;
    return true;
  }

  /** Records a ballot only when it matches the voter's pending selection. */
  recordBallot(voterId: string, candidateId: string): boolean {
    if (!this.isEligibleBallotVoter(voterId)) return false;
    if (!this.isBallotChoiceAllowed(voterId, candidateId)) return false;

    const round = this.currentRound!;
    if (round.ballots[voterId] !== undefined) return false;
    if (this.pendingBallots.get(voterId) !== candidateId) return false;

    round.ballots[voterId] = candidateId;
    this.pendingBallots.delete(voterId);
    return true;
  }

  // --------------------------------
  // ROUND COMPLETION & SCORING
  // --------------------------------

  /**
   * Tallies ballots for the active round, updates roundWins, and awards round-level points.
   * Idempotent if the current round was already finalized.
   */
  finalizeCurrentRound(): {
    result: RoundResultView;
    isElectionTied: boolean;
  } | null {
    if (!this.currentRound || !this.candidateIds) {
      return null;
    }

    const [candA, candB] = this.candidateIds;

    if (!this.currentRound.result) {
      const eligibleVoterIds = [...this.players.values()]
        .filter((p) => !p.spectator && p.role !== 'candidate')
        .map((p) => p.id);

      const result = tallyBallots(
        this.candidateIds,
        this.currentRound.ballots,
        eligibleVoterIds,
      );

      this.currentRound.result = result;
      this.currentRound.winnerId = result.winnerId;

      if (result.winnerId !== 'tie') {
        this.roundWins[result.winnerId] =
          (this.roundWins[result.winnerId] ?? 0) + 1;
      }

      applyRoundScoring(
        this.players,
        this.currentRound,
        this.settings.casualMode,
      );
    }

    const winsA = this.roundWins[candA] ?? 0;
    const winsB = this.roundWins[candB] ?? 0;

    return {
      result: this.currentRound.result,
      isElectionTied: winsA === winsB,
    };
  }

  /**
   * Archives any active round, resolves the final mayor, and applies endgame scoring.
   * Idempotent once mayorId has been resolved.
   */
  finalizeElection(rng: Rng = Math.random): {
    mayorId: string;
    roundWins: Record<string, number>;
  } | null {
    if (this.currentRound) {
      this.resetRound();
    }

    if (!this.candidateIds) {
      return null;
    }

    if (!this.mayorId) {
      this.mayorId = resolveMayorId(
        this.candidateIds,
        this.roundWins,
        this.roundHistory,
        rng,
      );

      applyEndgameScoring(
        this.players,
        this.roundHistory,
        this.mayorId,
        this.settings.casualMode,
      );

      this.awards = computeAwards(
        this.players,
        this.roundHistory,
        this.chatMessages,
        this.mayorId,
      );
    }

    return {
      mayorId: this.mayorId,
      roundWins: { ...this.roundWins },
    };
  }

  /**
   * Saves the completed round and advances the round index.
   * Call only after the round result has been calculated.
   */
  resetRound(): void {
    if (!this.currentRound) {
      throw new Error('No active round to complete');
    }

    this.roundHistory.push(
      structuredClone(this.currentRound),
    );

    this.currentRoundIndex += 1;
    this.currentRound = null;

    this.finishSpeech();
  }

  // --------------------------------
  // PLAYER MANAGEMENT
  // --------------------------------

  join(
    id: string,
    opts: { name: string; avatar: Avatar },
  ): JoinResult {
    if (this.isFull) {
      throw new RoomError('ROOM_FULL');
    }

    const spectator = !this.inLobby;

    const name = uniqueName(
      opts.name,
      [...this.players.values()].map((p) => p.name),
    );

    const avatar = this.freeAvatar(opts.avatar);

    const player: ServerPlayer = {
      id,
      name,
      avatar,
      connected: true,
      isHost: false,
      ready: false,
      role: 'townsperson',
      usesLeft: 0,
      usesThisRound: 0,
      abilityLost: false,
      score: 0,
      spectator,
    };

    this.players.set(id, player);

    if (!spectator && !this.host) {
      player.isHost = true;
    }

    return { player, spectator };
  }

  leave(id: string): LeaveResult {
    const p = this.players.get(id);

    if (!p) {
      return { removed: false, name: '' };
    }

    this.clearPendingBallot(id);
    this.volunteers.delete(id);
    this.debateSkips.delete(id);

    let removed = false;

    if (this.inLobby || p.spectator) {
      this.players.delete(id);
      removed = true;
    } else {
      p.connected = false;
    }

    const wasHost = p.isHost;

    if (wasHost) {
      p.isHost = false;
    }

    const result: LeaveResult = {
      removed,
      name: p.name,
    };

    if (wasHost) {
      const next = this.seated.find(
        (q) => q.connected && q.id !== id,
      );

      if (next) {
        next.isHost = true;
        result.newHostId = next.id;
      }
    }

    return result;
  }

  setReady(id: string, ready: boolean) {
    const p = this.players.get(id);

    if (p && this.inLobby && !p.spectator) {
      p.ready = ready;
    }
  }

  setName(id: string, name: string) {
    const p = this.players.get(id);

    if (!p || !this.inLobby) return;

    const others = [...this.players.values()]
      .filter((q) => q.id !== id)
      .map((q) => q.name);

    p.name = uniqueName(name, others);
  }

  setAvatar(id: string, avatar: Avatar): boolean {
    const p = this.players.get(id);

    if (!p || !this.inLobby) return false;

    const takenByOther = [...this.players.values()].some(
      (q) =>
        q.id !== id &&
        !q.spectator &&
        q.avatar === avatar,
    );

    if (takenByOther) return false;

    p.avatar = avatar;

    return true;
  }

  kick(
    byId: string,
    targetId: string,
  ): string | undefined {
    if (
      !this.inLobby ||
      byId === targetId ||
      !this.players.get(byId)?.isHost
    ) {
      return undefined;
    }

    if (!this.players.has(targetId)) {
      return undefined;
    }

    this.clearPendingBallot(targetId);
    this.volunteers.delete(targetId);
    this.players.delete(targetId);

    return targetId;
  }

  setVolunteer(id: string, volunteer: boolean): boolean {
    const p = this.players.get(id);

    if (
      !p ||
      !this.inLobby ||
      p.spectator ||
      !p.connected ||
      this.settings.candidateMode !== 'chosen'
    ) {
      return false;
    }

    if (volunteer) {
      this.volunteers.add(id);
    } else {
      this.volunteers.delete(id);
    }

    return true;
  }

  // --------------------------------
  // SETTINGS
  // --------------------------------

  changeSettings(
    byId: string,
    patch: Partial<Settings>,
  ): boolean {
    if (
      !this.inLobby ||
      !this.players.get(byId)?.isHost
    ) {
      return false;
    }

    const next = {
      ...this.settings,
      ...patch,
    };

    next.maxPlayers = clamp(
      next.maxPlayers,
      Math.max(MIN_PLAYERS, this.seated.length),
      MAX_PLAYERS,
    );

    if (patch.rounds !== undefined) {
      this.roundsTouched = true;
    }

    if (next.candidateMode !== 'chosen') {
      this.volunteers.clear();
    }

    this.settings = next;

    return true;
  }

  canStart(byId: string): boolean {
    return (
      this.inLobby &&
      !!this.players.get(byId)?.isHost &&
      this.seated.length >= MIN_PLAYERS
    );
  }

  /** Locks settings before the game starts. */
  prepareStart() {
    const n = this.seated.length;

    if (!this.roundsTouched) {
      this.settings.rounds = defaultRounds(n);
    }

    if (n < RECOMMENDED_MIN_PLAYERS) {
      this.settings.casualMode = true;
    }

    for (const p of this.players.values()) {
      p.ready = false;
    }
  }

  // --------------------------------
  // REMATCH / RESET
  // --------------------------------

  /** Returns the room to the lobby with fresh game state. */
  resetToLobby() {
    this.phase = 'LOBBY';
    this.phaseEndsAt = null;
    this.mayorId = undefined;

    // Reset all game-level state.
    this.candidateIds = null;
    this.currentRound = null;
    this.roundHistory = [];
    this.currentRoundIndex = 0;
    this.totalRounds = this.settings.rounds;
    this.roundWins = {};
    this.usedPromptIds = [];
    this.clearPendingBallots();
    this.volunteers.clear();
    this.speechSkips.clear();
    this.debateSkips.clear();
    this.exposedPlayerIds.clear();
    this.awards = [];
    this.paused = false;
    this.pausedPlayerId = undefined;
    this.pauseEndsAt = null;
    this.chatMessages = [];
    this.messageReactions.clear();
    this.rumourRebuttalEndsAt = null;
    this.activeRumour = null;
    this.chatMessageSequence = 0;

    // Reset speech state.
    this.speakerId = null;
    this.speechPenaltySeconds = 0;

    // Reset player state.
    for (const [id, p] of this.players) {
      if (!p.connected) {
        this.players.delete(id);
        continue;
      }

      Object.assign(p, {
        role: 'townsperson',
        candidateSlot: undefined,
        usesLeft: 0,
        usesThisRound: 0,
        abilityLost: false,
        favourite: undefined,
        score: 0,
        ready: false,
      });
    }

    // Allow spectators to become players if space is available.
    for (const p of this.players.values()) {
      if (
        p.spectator &&
        this.seated.length < this.settings.maxPlayers
      ) {
        p.spectator = false;
      }
    }

    // Restore a host if necessary.
    if (!this.host) {
      const next = this.seated[0];

      if (next) {
        next.isHost = true;
      }
    }
  }

  // --------------------------------
  // PRIVATE HELPERS
  // --------------------------------

  private freeAvatar(wanted: Avatar): Avatar {
    const used = new Set(
      [...this.players.values()]
        .filter((p) => !p.spectator)
        .map((p) => p.avatar),
    );

    if (!used.has(wanted)) {
      return wanted;
    }

    return AVATARS.find((a) => !used.has(a)) ?? wanted;
  }
}

const clamp = (n: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, n));
