// Pure ballot tallying, tiebreak resolution, and scoring logic (Build Plan week 2, Game Plan section 5).

import {
  AWARD_TITLES,
  SCORE_POINTS,
  type ChatMessageView,
  type RoundResultView,
  type ServerPlayer,
  type ServerRound,
} from '@mayor-race/shared';
import type { Rng } from './assign.js';

/**
 * Tallies ballots for a single round into a RoundResultView.
 * Only ballots from eligible voters targeting one of the two candidates are counted.
 */
export function tallyBallots(
  candidateIds: readonly [string, string],
  ballots: Record<string, string>,
  eligibleVoterIds: readonly string[],
): RoundResultView {
  const [candA, candB] = candidateIds;
  const eligible = new Set(eligibleVoterIds);

  let countA = 0;
  let countB = 0;

  for (const [voterId, choice] of Object.entries(ballots)) {
    if (!eligible.has(voterId)) continue;
    if (choice === candA) countA += 1;
    else if (choice === candB) countB += 1;
  }

  const total = countA + countB;
  const percentA = total === 0 ? 0 : Math.round((countA / total) * 100);
  const percentB = total === 0 ? 0 : 100 - percentA;

  let winnerId: string | 'tie' = 'tie';
  if (countA > countB) winnerId = candA;
  else if (countB > countA) winnerId = candB;

  const high = Math.max(countA, countB);
  const low = Math.min(countA, countB);
  const loserPuckHeight = high === 0 ? 0 : low / high;

  return {
    winnerId,
    votes: { [candA]: countA, [candB]: countB },
    percents: { [candA]: percentA, [candB]: percentB },
    loserPuckHeight,
  };
}

/**
 * Determines the winning mayor at the end of the election.
 * Compares round wins first, then cumulative ballots across all played rounds, then falls back to rng.
 */
export function resolveMayorId(
  candidateIds: readonly [string, string],
  roundWins: Record<string, number>,
  rounds: readonly ServerRound[],
  rng: Rng = Math.random,
): string {
  const [candA, candB] = candidateIds;
  const winsA = roundWins[candA] ?? 0;
  const winsB = roundWins[candB] ?? 0;

  if (winsA > winsB) return candA;
  if (winsB > winsA) return candB;

  let totalVotesA = 0;
  let totalVotesB = 0;
  for (const round of rounds) {
    if (round.result) {
      totalVotesA += round.result.votes[candA] ?? 0;
      totalVotesB += round.result.votes[candB] ?? 0;
    } else {
      for (const choice of Object.values(round.ballots)) {
        if (choice === candA) totalVotesA += 1;
        else if (choice === candB) totalVotesB += 1;
      }
    }
  }

  if (totalVotesA > totalVotesB) return candA;
  if (totalVotesB > totalVotesA) return candB;

  return rng() < 0.5 ? candA : candB;
}

/**
 * Awards per-round points after ballots are tallied for a round.
 * Casual mode awards no points.
 */
export function applyRoundScoring(
  players: Map<string, ServerPlayer>,
  round: ServerRound,
  casualMode: boolean,
): void {
  if (casualMode) return;
  if (!round.winnerId) return;

  // Snitch accusation points apply regardless of whether the round itself tied.
  if (round.accusation && round.accusation.correct !== undefined) {
    const snitch = players.get(round.accusation.by);
    if (snitch && !snitch.spectator) {
      if (round.accusation.correct) {
        snitch.score += SCORE_POINTS.SNITCH_CORRECT;
      } else {
        snitch.score = Math.max(0, snitch.score - SCORE_POINTS.SNITCH_WRONG_PENALTY);
      }
    }
  }

  if (round.winnerId === 'tie') return;

  const winner = players.get(round.winnerId);
  if (winner && winner.role === 'candidate' && !winner.spectator) {
    winner.score += SCORE_POINTS.CANDIDATE_ROUND_WIN;
  }

  // Booing Guy scores once per distinct booed candidate who lost this round.
  const booTargetsByPlayer = new Map<string, Set<string>>();
  for (const boo of round.boos) {
    let targets = booTargetsByPlayer.get(boo.byId);
    if (!targets) {
      targets = new Set<string>();
      booTargetsByPlayer.set(boo.byId, targets);
    }
    targets.add(boo.targetId);
  }
  for (const [byId, targets] of booTargetsByPlayer) {
    const booer = players.get(byId);
    if (!booer || booer.spectator || booer.role !== 'booing' || booer.abilityLost) continue;
    for (const targetId of targets) {
      if (targetId !== round.winnerId) {
        booer.score += SCORE_POINTS.BOOING_TARGET_LOSES;
      }
    }
  }

  // Rumour Spreader scores once per distinct targeted candidate who lost this round.
  const rumourTargetsByPlayer = new Map<string, Set<string>>();
  for (const rumour of round.rumours) {
    let targets = rumourTargetsByPlayer.get(rumour.byId);
    if (!targets) {
      targets = new Set<string>();
      rumourTargetsByPlayer.set(rumour.byId, targets);
    }
    targets.add(rumour.targetId);
  }
  for (const [byId, targets] of rumourTargetsByPlayer) {
    const spreader = players.get(byId);
    if (!spreader || spreader.spectator || spreader.role !== 'rumour' || spreader.abilityLost) continue;
    for (const targetId of targets) {
      if (targetId !== round.winnerId) {
        spreader.score += SCORE_POINTS.RUMOUR_TARGET_LOSES;
      }
    }
  }
}

/**
 * Awards endgame points once the mayor has been decided.
 * Casual mode awards no points.
 */
export function applyEndgameScoring(
  players: Map<string, ServerPlayer>,
  rounds: readonly ServerRound[],
  mayorId: string,
  casualMode: boolean,
): void {
  if (casualMode) return;

  const mayor = players.get(mayorId);
  if (mayor && mayor.role === 'candidate' && !mayor.spectator) {
    mayor.score += SCORE_POINTS.MAYOR_WIN;
  }

  for (const player of players.values()) {
    if (player.spectator) continue;

    if (player.role === 'biased' && !player.abilityLost && player.favourite === mayorId) {
      player.score += SCORE_POINTS.BIASED_FAVOURITE_WINS;
    }

    if (player.role === 'townsperson') {
      for (const round of rounds) {
        if (round.ballots[player.id] === mayorId) {
          player.score += SCORE_POINTS.TOWNSPERSON_VOTE_WINNER;
        }
      }
    }
  }
}

export interface AwardEntry {
  title: string;
  winnerId: string;
}

/**
 * Computes end-of-game awards from the 12 AWARD_TITLES based on round history, roles, and chat.
 */
export function computeAwards(
  players: Map<string, ServerPlayer>,
  rounds: readonly ServerRound[],
  chatMessages: readonly ChatMessageView[],
  mayorId: string,
): AwardEntry[] {
  const awards: AwardEntry[] = [];
  const active = [...players.values()].filter((p) => !p.spectator);
  if (active.length === 0) return awards;

  const totalBallots = new Map<string, number>();
  const boosTaken = new Map<string, number>();
  const boosThrown = new Map<string, number>();
  const rumoursSent = new Map<string, number>();

  let bestMargin = 0;
  let landslideId: string | undefined;
  let closestMargin = Infinity;
  let photoFinishId: string | undefined;
  let snitchCorrectId: string | undefined;
  let snitchWrongId: string | undefined;

  for (const r of rounds) {
    for (const choice of Object.values(r.ballots)) {
      totalBallots.set(choice, (totalBallots.get(choice) ?? 0) + 1);
    }

    if (r.result && r.winnerId && r.winnerId !== 'tie') {
      const counts = Object.values(r.result.votes);
      if (counts.length === 2) {
        const margin = Math.abs(counts[0] - counts[1]);
        if (margin > bestMargin) {
          bestMargin = margin;
          landslideId = r.winnerId;
        }
        if (margin > 0 && margin < closestMargin) {
          closestMargin = margin;
          photoFinishId = r.winnerId;
        }
      }
    }

    for (const [cid, count] of Object.entries(r.boosOnSpeaker)) {
      boosTaken.set(cid, (boosTaken.get(cid) ?? 0) + count);
    }
    for (const b of r.boos) {
      boosThrown.set(b.byId, (boosThrown.get(b.byId) ?? 0) + 1);
    }
    for (const rm of r.rumours) {
      rumoursSent.set(rm.byId, (rumoursSent.get(rm.byId) ?? 0) + 1);
    }
    if (r.accusation?.correct === true) snitchCorrectId = r.accusation.by;
    if (r.accusation?.correct === false) snitchWrongId = r.accusation.by;
  }

  const maxEntry = (map: Map<string, number>) => {
    let bestId: string | undefined;
    let bestVal = 0;
    for (const [id, val] of map) {
      if (val > bestVal) {
        bestVal = val;
        bestId = id;
      }
    }
    return bestId;
  };

  // 1. Mayor of the People
  const popularId = maxEntry(totalBallots) ?? mayorId;
  awards.push({ title: AWARD_TITLES[0], winnerId: popularId });

  // 2. Landslide Legend
  if (landslideId && bestMargin >= 2) {
    awards.push({ title: AWARD_TITLES[1], winnerId: landslideId });
  }

  // 3. Photo Finish
  if (photoFinishId && closestMargin <= 1) {
    awards.push({ title: AWARD_TITLES[2], winnerId: photoFinishId });
  }

  // 4. Tomato Magnet & 5. Chief Heckler
  const magnetId = maxEntry(boosTaken);
  if (magnetId) awards.push({ title: AWARD_TITLES[3], winnerId: magnetId });
  const hecklerId = maxEntry(boosThrown);
  if (hecklerId) awards.push({ title: AWARD_TITLES[4], winnerId: hecklerId });

  // 6. Town Gossip
  const gossipId = maxEntry(rumoursSent);
  if (gossipId) awards.push({ title: AWARD_TITLES[5], winnerId: gossipId });

  // 7. Eagle-Eyed Snitch / 8. Wrong Number
  if (snitchCorrectId) awards.push({ title: AWARD_TITLES[6], winnerId: snitchCorrectId });
  else if (snitchWrongId) awards.push({ title: AWARD_TITLES[7], winnerId: snitchWrongId });

  // 9. Master of Disguise
  const disguised = active.find(
    (p) => p.role === 'biased' && !p.abilityLost && p.favourite === mayorId,
  );
  if (disguised) awards.push({ title: AWARD_TITLES[8], winnerId: disguised.id });

  // 10. Bandwagon Champion
  const mayorVotes = new Map<string, number>();
  for (const p of active) {
    if (p.role === 'candidate') continue;
    let count = 0;
    for (const r of rounds) {
      if (r.ballots[p.id] === mayorId) count += 1;
    }
    if (count > 0) mayorVotes.set(p.id, count);
  }
  const bandwagonId = maxEntry(mayorVotes);
  if (bandwagonId) awards.push({ title: AWARD_TITLES[9], winnerId: bandwagonId });

  // 11. Town Chatterbox
  const chatCounts = new Map<string, number>();
  for (const m of chatMessages) {
    if (m.kind !== 'rumour' && m.fromId) {
      chatCounts.set(m.fromId, (chatCounts.get(m.fromId) ?? 0) + 1);
    }
  }
  const chatterId = maxEntry(chatCounts);
  if (chatterId) awards.push({ title: AWARD_TITLES[10], winnerId: chatterId });

  // 12. Plot Twist (contrarian voter or exposed schemer)
  const exposed = active.find((p) => p.abilityLost);
  if (exposed) {
    awards.push({ title: AWARD_TITLES[11], winnerId: exposed.id });
  }

  return awards.slice(0, 6);
}
