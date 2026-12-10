
// XState round machine.
// The SERVER owns every timer.
// Clients render countdowns using phaseEndsAt.

import { assign, createActor, setup } from 'xstate';
import {
  PHASES,
  PHASE_SECONDS,
  SKIPPABLE_PHASES,
  type Phase,
} from '@mayor-race/shared';

export interface MachineContext {
  phaseEndsAt: number | null;
  round: number;
  totalRounds: number;
  speechSeconds: number;
  speechPenaltySeconds: number;
  tieBreak: boolean;
  tied: boolean;
  pausedFrom: Phase | null;
  pausedRemainingMs: number | null;
}

export type MachineEvent =
  | { type: 'START'; totalRounds: number; speechSeconds: number }
  | { type: 'SKIP' }
  | { type: 'TIE' }
  | { type: 'SET_TIE'; tied: boolean }
  | { type: 'REMATCH' }
  | { type: 'ABORT' }
  | { type: 'PAUSE' }
  | { type: 'RESUME' }
  | { type: 'PROMPT_VOTING_COMPLETE' }
  | { type: 'DEBATE_COMPLETE' }
  | { type: 'TIEBREAK_COMPLETE' }
  | { type: 'BALLOT_COMPLETE' }
  | { type: 'FINISH_SPEECH' }
  | { type: 'BOO'; seconds: number };

export function phaseSeconds(
  phase: Phase,
  speechSeconds: number,
): number | null {
  if (phase === 'SPEECH_1' || phase === 'SPEECH_2') {
    return speechSeconds;
  }

  return PHASE_SECONDS[phase];
}

const delays = Object.fromEntries(
  PHASES.map((p) => [
    `${p}_TIMER`,
    ({ context }: { context: MachineContext }) => {
      if (context.pausedFrom === p && context.pausedRemainingMs !== null) {
        return context.pausedRemainingMs;
      }
      const baseSeconds = phaseSeconds(p, context.speechSeconds) ?? 0;
      const penalty = p === 'SPEECH_1' || p === 'SPEECH_2'
        ? context.speechPenaltySeconds
        : 0;
      return Math.max(0, baseSeconds - penalty) * 1000;
    },
  ]),
) as Record<string, (a: { context: MachineContext }) => number>;

/** Phase order. ROUND_RESULT handles next round, tiebreak or mayor. */
const NEXT: Partial<Record<Phase, string>> = {
  ASSIGN_ROLES: 'ROLE_REVEAL',
  ROLE_REVEAL: 'ROUND_START',
  ROUND_START: 'PROMPT_VOTE',
  PROMPT_VOTE: 'PROMPT_RESULT',
  PROMPT_RESULT: 'SIDES_REVEALED',
  SIDES_REVEALED: 'SPEECH_1',
  SPEECH_1: 'SPEECH_2',
  SPEECH_2: 'DEBATE_CHAT',
  DEBATE_CHAT: 'BALLOT',
  BALLOT: 'ROUND_RESULT',
  TIEBREAK: 'BALLOT',
  MAYOR_ANNOUNCED: 'SECRET_REVEAL',
  SECRET_REVEAL: 'AWARDS',
  AWARDS: 'NEXT_ELECTION',
};

function buildStates() {
  const states: Record<string, any> = {};

  for (const phase of PHASES) {
    const state: Record<string, any> = {};
    const secs = PHASE_SECONDS[phase];
    const isSpeech =
      phase === 'SPEECH_1' || phase === 'SPEECH_2';
    const next = NEXT[phase];

    if (phase !== 'LOBBY') {
      state.entry = assign({
        phaseEndsAt: ({ context }: { context: MachineContext }) => {
          if (context.pausedFrom === phase && context.pausedRemainingMs !== null) {
            return context.pausedRemainingMs === 0
              ? null
              : Date.now() + context.pausedRemainingMs;
          }
          const s = phaseSeconds(phase, context.speechSeconds);
          const penalty = isSpeech ? context.speechPenaltySeconds : 0;
          const remaining = s === null ? null : Math.max(0, s - penalty);

          return remaining === null || remaining === 0
            ? null
            : Date.now() + remaining * 1000;
        },
        ...(phase === 'ROUND_START' ? { tied: false } : {}),
      });
      state.exit = assign({
        pausedFrom: null,
        pausedRemainingMs: null,
      });
    }

    if (phase === 'LOBBY') {
      state.entry = assign({
        phaseEndsAt: null,
        round: 0,
        speechPenaltySeconds: 0,
        tieBreak: false,
        tied: false,
        pausedFrom: null,
        pausedRemainingMs: null,
      });

      state.on = {
        START: {
          target: 'ASSIGN_ROLES',
          actions: assign({
            totalRounds: ({ event }) =>
              (event as any).totalRounds,
            speechSeconds: ({ event }) =>
              (event as any).speechSeconds,
          }),
        },
      };
    } else if (phase === 'ASSIGN_ROLES') {
      state.always = {
        target: 'ROLE_REVEAL',
      };
    } else if (phase === 'ROUND_RESULT') {
      const branches = [
        {
          guard: 'goToMayor',
          target: 'MAYOR_ANNOUNCED',
        },
        {
          guard: 'hasMoreRounds',
          target: 'ROUND_START',
          actions: assign({
            round: ({ context }: any) => context.round + 1,
          }),
        },
        {
          guard: 'shouldTiebreak',
          target: 'TIEBREAK',
          actions: assign({
            tieBreak: true,
          }),
        },
        {
          target: 'MAYOR_ANNOUNCED',
        },
      ];

      state.after = {
        ROUND_RESULT_TIMER: branches,
      };

      state.on = {
        SKIP: branches,
        SET_TIE: {
          actions: assign({
            tied: ({ event }) => (event as any).tied,
          }),
        },
        TIE: {
          guard: 'canTiebreak',
          target: 'TIEBREAK',
          actions: assign({
            tieBreak: true,
          }),
        },
      };
    } else if (phase === 'NEXT_ELECTION') {
      state.on = {
        REMATCH: 'LOBBY',
      };
    } else if (next && secs !== null && secs !== undefined) {
      // Normal server-owned timer.
      state.after = {
        [`${phase}_TIMER`]: {
          target: next,
          ...(next === 'SPEECH_1' || next === 'SPEECH_2'
            ? { actions: assign({ speechPenaltySeconds: 0 }) }
            : {}),
        },
      };

      if (SKIPPABLE_PHASES.includes(phase) && !isSpeech) {
        state.on = {
          SKIP: next,
        };
      }

      // Speeches can finish early.
      if (isSpeech) {
        const advanceSpeech = {
          target: next,
          ...(next === 'SPEECH_1' || next === 'SPEECH_2'
            ? { actions: assign({ speechPenaltySeconds: 0 }) }
            : {}),
        };
        state.on = {
          SKIP: advanceSpeech,
          FINISH_SPEECH: advanceSpeech,
          BOO: {
            target: phase,
            reenter: true,
            actions: assign({
              speechPenaltySeconds: ({ context, event }) =>
                Math.min(context.speechSeconds, context.speechPenaltySeconds + (event as any).seconds),
            }),
          },
        };
      }

      // Prompt voting can finish before its timer expires.
      if (phase === 'PROMPT_VOTE') {
        state.on = {
          ...(state.on ?? {}),
          PROMPT_VOTING_COMPLETE: {
            target: 'PROMPT_RESULT',
          },
        };
      }

      // Discussion can finish early if everyone votes to skip.
      if (phase === 'DEBATE_CHAT') {
        state.on = {
          ...(state.on ?? {}),
          DEBATE_COMPLETE: {
            target: 'BALLOT',
          },
        };
      }

      // Tiebreak speech can finish early if both candidates skip.
      if (phase === 'TIEBREAK') {
        state.on = {
          ...(state.on ?? {}),
          TIEBREAK_COMPLETE: {
            target: 'BALLOT',
          },
        };
      }

      // Ballot can finish before its timer expires once all eligible voters confirm.
      if (phase === 'BALLOT') {
        state.on = {
          ...(state.on ?? {}),
          BALLOT_COMPLETE: {
            target: 'ROUND_RESULT',
          },
        };
      }
    }

    if (phase !== 'LOBBY' && phase !== 'ASSIGN_ROLES' && phase !== 'NEXT_ELECTION') {
      state.on = {
        ...(state.on ?? {}),
        PAUSE: {
          target: 'PAUSED',
          actions: assign({
            pausedFrom: () => phase,
            pausedRemainingMs: ({ context }: { context: MachineContext }) =>
              context.phaseEndsAt === null
                ? null
                : Math.max(0, context.phaseEndsAt - Date.now()),
          }),
        },
      };
    }

    states[phase] = state;
  }

  states.PAUSED = {
    entry: assign({
      phaseEndsAt: null,
    }),
    on: {
      RESUME: PHASES.filter(
        (p) => p !== 'LOBBY' && p !== 'ASSIGN_ROLES' && p !== 'NEXT_ELECTION',
      ).map((p) => ({
        guard: ({ context }: { context: MachineContext }) => context.pausedFrom === p,
        target: p,
      })),
    },
  };

  return states;
}

export const phaseMachine = setup({
  types: {
    context: {} as MachineContext,
    events: {} as MachineEvent,
  },

  delays: delays as any,

  guards: {
    goToMayor: ({ context }) => context.tieBreak,

    hasMoreRounds: ({ context }) =>
      context.round + 1 < context.totalRounds,

    canTiebreak: ({ context }) =>
      !context.tieBreak &&
      context.round + 1 >= context.totalRounds,

    shouldTiebreak: ({ context }) =>
      !context.tieBreak &&
      context.tied &&
      context.round + 1 >= context.totalRounds,
  },
}).createMachine({
  id: 'mayorRace',
  initial: 'LOBBY',

  context: {
    phaseEndsAt: null,
    round: 0,
    totalRounds: 3,
    speechSeconds: 45,
    speechPenaltySeconds: 0,
    tieBreak: false,
    tied: false,
    pausedFrom: null,
    pausedRemainingMs: null,
  },

  on: {
    ABORT: {
      target: '.LOBBY',
    },
  },

  states: buildStates(),
});

export function createPhaseActor() {
  return createActor(phaseMachine);
}

export type PhaseActor = ReturnType<typeof createPhaseActor>;
