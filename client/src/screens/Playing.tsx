import { useEffect, useState, type ReactNode } from 'react';
import {
  ABILITY_PHASES,
  SKIPPABLE_PHASES,
  type BallotMatchView,
  type BallotStatusView,
  type ReactionKind,
  type RoomView,
} from '@mayor-race/shared';
import type { GameSession } from '../net/types';
import { Bunting, BoardDecor } from '../components/art';
import {
  AwardsView,
  BackWallBoard,
  BallotBoxArt,
  CandidatePodiums,
  CouncilHall,
  HighStrikerResult,
  RoleBooth,
  SecretRevealView,
  WinnerPodiumView,
} from '../components/council';
import { Overlay, PillButton } from '../components/ui';

interface Props {
  view: RoomView;
  skew: number;
  session: GameSession;
  ballotMatch: BallotMatchView | null;
  ballotStatus: BallotStatusView | null;
  onClearBallotMatch: () => void;
}

export function Playing({
  view,
  skew,
  session,
  ballotMatch,
  ballotStatus,
  onClearBallotMatch,
}: Props) {
  const [, force] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [selectedPrompt, setSelectedPrompt] = useState('');
  const [selectedBallotId, setSelectedBallotId] = useState('');
  const [ballotError, setBallotError] = useState('');
  const [chatText, setChatText] = useState('');
  const [rebuttalText, setRebuttalText] = useState('');
  const [abilityModal, setAbilityModal] = useState<null | 'rumour' | 'accuse'>(null);
  const [accuseTarget, setAccuseTarget] = useState('');
  const [accuseClaim, setAccuseClaim] = useState<'biased' | 'rumour'>('biased');

  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 250);
    return () => clearInterval(t);
  }, []);

  // Reset per-phase local inputs when phase or round changes.
  useEffect(() => {
    setSelectedPrompt('');
    setSelectedBallotId('');
    setBallotError('');
    setChatText('');
    setRebuttalText('');
    setAbilityModal(null);
    setAccuseTarget('');
    onClearBallotMatch();
    if (view.phase === 'ROLE_REVEAL') {
      setFlipped(false);
    }
  }, [view.phase, view.round?.index, onClearBallotMatch]);

  useEffect(() => {
    if (ballotMatch?.status === 'not_found') {
      setBallotError('No candidate matched that name — check spelling?');
    } else if (ballotMatch?.status === 'ambiguous') {
      setBallotError('Too close to tell — type the full candidate name.');
    }
  }, [ballotMatch]);

  useEffect(() => {
    if (ballotStatus?.status === 'biased_forced') {
      setBallotError('As Biased Guy, you must vote for your secret favourite!');
    } else if (ballotStatus?.status === 'rejected' || ballotStatus?.status === 'invalid_confirmation') {
      setBallotError('Could not confirm vote — please try again.');
    }
  }, [ballotStatus]);

  const left =
    view.phaseEndsAt === null
      ? null
      : Math.max(0, Math.ceil((view.phaseEndsAt - (Date.now() + skew)) / 1000));

  const me = view.players.find((p) => p.id === view.you.playerId);
  const isHost = !!me?.isHost;
  const isCandidate = !!me?.isCandidate;
  const isSpectator = !!me?.spectator;
  const isVoter = !isCandidate && !isSpectator;
  const canSkip = isHost && SKIPPABLE_PHASES.includes(view.phase);

  const candA =
    view.players.find((p) => p.candidateSlot === 'A') ??
    view.players.find((p) => p.isCandidate);
  const candB =
    view.players.find((p) => p.candidateSlot === 'B') ??
    view.players.filter((p) => p.isCandidate)[1];

  const round = view.round;
  const roundNum = (round?.index ?? 0) + 1;
  const roundLabel = view.phase === 'TIEBREAK' ? 'SUDDEN DEATH' : `ROUND ${roundNum}`;

  const playerById = (id: string) => view.players.find((p) => p.id === id);

  // Latest message from a candidate (used as a live speech bubble on the podium).
  const latestCandidateSpeech = [...view.chat]
    .reverse()
    .find((m) => m.kind !== 'rumour' && (m.fromId === candA?.id || m.fromId === candB?.id));

  // 1. ROLE REVEAL BOOTH (Image 2)
  if (view.phase === 'ROLE_REVEAL') {
    const favName = view.you.favourite ? playerById(view.you.favourite)?.name : undefined;
    return (
      <RoleBooth
        role={view.you.role}
        favouriteName={favName}
        flipped={flipped}
        onFlip={() => setFlipped((f) => !f)}
        leftSeconds={left}
        canSkip={canSkip}
        onSkip={() => session.send('skip_phase', {})}
      />
    );
  }

  // 2. HIGH STRIKER ROUND RESULT (Image 3 left)
  if (view.phase === 'ROUND_RESULT') {
    const isFinalRound = round ? round.index + 1 >= round.totalRounds : false;
    return (
      <HighStrikerResult
        roundNumber={roundNum}
        candA={candA}
        candB={candB}
        result={round?.result}
        roundWins={round?.roundWins ?? {}}
        leftSeconds={left}
        canSkip={canSkip}
        isFinalRound={isFinalRound}
        onSkip={() => session.send('skip_phase', {})}
      />
    );
  }

  // 3. SECRET REVEAL & AWARDS
  if (view.phase === 'SECRET_REVEAL') {
    return (
      <SecretRevealView
        players={view.players}
        reveal={view.reveal}
        casualMode={view.settings.casualMode}
        isHost={isHost}
        leftSeconds={left}
        onSkip={canSkip ? () => session.send('skip_phase', {}) : undefined}
      />
    );
  }

  if (view.phase === 'AWARDS') {
    return (
      <AwardsView
        players={view.players}
        reveal={view.reveal}
        casualMode={view.settings.casualMode}
        isHost={isHost}
        leftSeconds={left}
        onSkip={canSkip ? () => session.send('skip_phase', {}) : undefined}
      />
    );
  }

  // 4. MAYOR ANNOUNCED / NEXT ELECTION (Winner & Rematch)
  if (
    view.phase === 'MAYOR_ANNOUNCED' ||
    view.phase === 'NEXT_ELECTION'
  ) {
    const mayor = view.mayorId ? playerById(view.mayorId) : undefined;
    const labelMap: Record<string, string> = {
      MAYOR_ANNOUNCED: 'THE NEW MAYOR',
      NEXT_ELECTION: 'ELECTION COMPLETE',
    };
    return (
      <WinnerPodiumView
        mayor={mayor}
        candA={candA}
        candB={candB}
        roundWins={view.roundWins ?? round?.roundWins ?? {}}
        totalVotes={view.totalVotes ?? {}}
        phaseLabel={labelMap[view.phase] ?? 'MAYOR RACE'}
        isHost={isHost}
        canRematch={view.phase === 'NEXT_ELECTION'}
        onRematch={() => session.send('rematch', {})}
        onSkip={canSkip ? () => session.send('skip_phase', {}) : undefined}
        onLeave={() => session.leave()}
        leftSeconds={left}
      />
    );
  }

  // Shared ability bar, rumour rebuttal popup, and pause overlay wrapper for active round screens.
  const canUseAbility =
    ABILITY_PHASES.includes(view.phase) &&
    !isSpectator &&
    !view.you.abilityLost &&
    view.you.usesLeft > 0;
  const isBoo = view.you.role === 'booing' && (view.phase === 'SPEECH_1' || view.phase === 'SPEECH_2');
  const isRumour = view.you.role === 'rumour' && !view.you.usedThisRound;
  const isSnitch = view.you.role === 'snitch' && !view.you.usedThisRound;
  const activeRumour =
    view.activeRumour && view.activeRumour.rebuttalEndsAt > Date.now() + skew
      ? view.activeRumour
      : null;
  const rumourSeconds = activeRumour
    ? Math.max(0, Math.ceil((activeRumour.rebuttalEndsAt - (Date.now() + skew)) / 1000))
    : 0;
  const pauseSeconds =
    view.paused && view.pauseEndsAt
      ? Math.max(0, Math.ceil((view.pauseEndsAt - (Date.now() + skew)) / 1000))
      : null;
  const pausedName = view.pausedPlayerId ? playerById(view.pausedPlayerId)?.name ?? 'A candidate' : 'A candidate';

  const wrapActive = (content: ReactNode) => (
    <>
      {content}

      {activeRumour && (
        <div className="rumour-banner" role="status">
          <div className="rumour-banner__head">
            <span>🤫 RUMOUR ABOUT {playerById(activeRumour.targetId)?.name?.toUpperCase() ?? 'CANDIDATE'}</span>
            <span>{rumourSeconds}s</span>
          </div>
          <div className="rumour-banner__text">{activeRumour.text}</div>
          {activeRumour.targetId === view.you.playerId && view.phase !== 'DEBATE_CHAT' && (
            <form
              className="rumour-banner__form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!rebuttalText.trim()) return;
                session.send('chat', { text: rebuttalText.trim() });
                setRebuttalText('');
              }}
            >
              <input
                className="rumour-banner__input"
                value={rebuttalText}
                maxLength={200}
                onChange={(e) => setRebuttalText(e.target.value)}
                placeholder="Type your rebuttal…"
              />
              <button type="submit" className="rumour-banner__send" disabled={!rebuttalText.trim()}>
                SEND
              </button>
            </form>
          )}
        </div>
      )}

      {canUseAbility && (isBoo || isRumour || isSnitch) && (
        <div className="ability-dock">
          {isBoo && (
            <button
              type="button"
              className="ability-btn ability-btn--boo"
              onClick={() => session.send('boo', {})}
            >
              🍅 BOO -5s ({view.you.usesLeft})
            </button>
          )}
          {isRumour && (
            <button
              type="button"
              className="ability-btn ability-btn--rumour"
              disabled={!!activeRumour}
              onClick={() => setAbilityModal('rumour')}
            >
              🤫 RUMOUR ({view.you.usesLeft})
            </button>
          )}
          {isSnitch && (
            <button
              type="button"
              className="ability-btn ability-btn--snitch"
              onClick={() => setAbilityModal('accuse')}
            >
              🔍 ACCUSE ({view.you.usesLeft})
            </button>
          )}
        </div>
      )}

      {abilityModal === 'rumour' && (
        <Overlay
          title="Spread a rumour"
          action={<button type="button" className="official-ballot__edit" onClick={() => setAbilityModal(null)}>Cancel</button>}
        >
          Pick a candidate to target before the vote:
          <div className="modal-pick-list">
            {[candA, candB].filter((c): c is NonNullable<typeof c> => Boolean(c)).map((c) => (
              <PillButton
                key={c.id}
                onClick={() => {
                  session.send('spread_rumour', { targetId: c.id });
                  setAbilityModal(null);
                }}
              >
                {c.name}
              </PillButton>
            ))}
          </div>
        </Overlay>
      )}

      {abilityModal === 'accuse' && (
        <Overlay
          title="Snitch Accusation"
          action={<button type="button" className="official-ballot__edit" onClick={() => setAbilityModal(null)}>Cancel</button>}
        >
          Pick a player and what schemer role they have:
          <div className="modal-pick-list">
            {view.players
              .filter((p) => !p.spectator && !p.isCandidate && p.id !== view.you.playerId)
              .map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`pill accuse-opt${accuseTarget === p.id ? ' pill--selected' : ''}`}
                  onClick={() => setAccuseTarget(p.id)}
                >
                  {p.name}
                </button>
              ))}
          </div>
          <div className="modal-claim-row">
            <button
              type="button"
              className={`pill accuse-opt${accuseClaim === 'biased' ? ' pill--selected' : ''}`}
              onClick={() => setAccuseClaim('biased')}
            >
              Biased Guy
            </button>
            <button
              type="button"
              className={`pill accuse-opt${accuseClaim === 'rumour' ? ' pill--selected' : ''}`}
              onClick={() => setAccuseClaim('rumour')}
            >
              Rumour Spreader
            </button>
          </div>
          <div style={{ marginTop: 12 }}>
            <PillButton
              disabled={!accuseTarget}
              onClick={() => {
                if (accuseTarget) {
                  session.send('accuse', { targetId: accuseTarget, claimed: accuseClaim });
                  setAbilityModal(null);
                }
              }}
            >
              ACCUSE
            </PillButton>
          </div>
        </Overlay>
      )}

      {view.paused && (
        <Overlay
          title="Game paused"
          action={<span className="official-ballot__hint">{pauseSeconds !== null ? `Skipping in ${pauseSeconds}s if not back` : 'Waiting…'}</span>}
        >
          {pausedName} disconnected. Waiting for them to reconnect…
        </Overlay>
      )}
    </>
  );

  // 4. PROMPT VOTE (Image 1: VOTE for voters, COUNCIL ROOM - MAYOR for candidates)
  if (view.phase === 'PROMPT_VOTE') {
    if (!isVoter) {
      return (
        <CouncilHall>
          <BackWallBoard
            roundLabel={roundLabel}
            subLabel={`Town is picking a hot take${left !== null ? ` · ${left}s` : ''}`}
          />
          <CandidatePodiums candA={candA} candB={candB} />
        </CouncilHall>
      );
    }

    const options = round?.promptOptions ?? [];
    const totalVoted = options.reduce((sum, o) => sum + (o.votes ?? 0), 0);

    return (
      <CouncilHall>
        <div className="hall-board">
          <div className="hall-board__frame">
            <div className="hall-board__slate">
              <Bunting />
              <BoardDecor />
              <div className="hall-board__inner">
                <div className="hall-board__pills">
                  <span className="pill">{roundLabel}</span>
                  <span className="pill">
                    {totalVoted} / {round?.voterTotal ?? 0} VOTED
                  </span>
                </div>
                <div className="hall-board__heading">THE TOWN IS CONTEMPLATING</div>
                <div className="prompt-list">
                  {options.map((opt) => {
                    const isPicked = selectedPrompt === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={view.you.hasVotedPrompt}
                        className={`prompt-opt${isPicked ? ' prompt-opt--picked' : ''}`}
                        onClick={() => setSelectedPrompt(opt.id)}
                      >
                        <span className="prompt-opt__text">{opt.text}</span>
                        {view.you.hasVotedPrompt && opt.votes !== undefined && (
                          <span className="prompt-opt__count">{opt.votes}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
                {!view.you.hasVotedPrompt ? (
                  <PillButton
                    disabled={!selectedPrompt}
                    onClick={() => {
                      if (selectedPrompt) session.send('vote_prompt', { promptId: selectedPrompt });
                    }}
                  >
                    VOTE
                  </PillButton>
                ) : (
                  <div className="hall-board__note">
                    Vote recorded! {left !== null ? `${left}s` : ''}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </CouncilHall>
    );
  }

  // 5. PROMPT RESULT (Image 1: VOTE RESULTS)
  if (view.phase === 'PROMPT_RESULT') {
    const options = round?.promptOptions ?? [];
    const winId = round?.winningPrompt?.id;
    const totalVotes = options.reduce((s, o) => s + (o.votes ?? 0), 0);

    return (
      <CouncilHall>
        <div className="hall-board">
          <div className="hall-board__frame">
            <div className="hall-board__slate">
              <Bunting />
              <BoardDecor />
              <div className="hall-board__inner">
                <div className="hall-board__pills">
                  <span className="pill">{roundLabel}</span>
                  <span className="pill">{left ?? 0} SECONDS</span>
                </div>
                <div className="hall-board__heading">THE TOWN HAS DECIDED</div>
                <div className="prompt-list">
                  {options.map((opt) => {
                    const isWinner = opt.id === winId;
                    const pct =
                      isWinner && round?.winningPrompt
                        ? round.winningPrompt.percent
                        : totalVotes === 0
                          ? 0
                          : Math.round(((opt.votes ?? 0) / totalVotes) * 100);
                    return (
                      <div
                        key={opt.id}
                        className={`prompt-opt prompt-opt--result${isWinner ? ' prompt-opt--winner' : ''}`}
                      >
                        {isWinner && <span className="prompt-opt__star" aria-hidden="true">★</span>}
                        <span className="prompt-opt__text">{opt.text}</span>
                        <span className="prompt-opt__pct">{pct}%</span>
                      </div>
                    );
                  })}
                </div>
                {canSkip ? (
                  <PillButton onClick={() => session.send('skip_phase', {})}>
                    GO TO PODIUM
                  </PillButton>
                ) : (
                  <div className="hall-board__note">Going to podium in {left ?? 0}s…</div>
                )}
              </div>
            </div>
          </div>
        </div>
      </CouncilHall>
    );
  }

  // 6. BALLOT (Image 1: MAYOR CHOOSE & MAYOR VOTING)
  if (view.phase === 'BALLOT') {
    const showWaitingBox = !isVoter || view.you.hasCastBallot;

    if (showWaitingBox) {
      return (
        <CouncilHall>
          <div className="hall-board hall-board--top">
            <div className="hall-board__frame">
              <div className="hall-board__slate">
                <Bunting />
                <div className="hall-board__inner hall-board__inner--compact">
                  <div className="hall-board__pills">
                    <span className="pill">{roundLabel}</span>
                    <span className="pill">
                      {round?.ballotsCast ?? 0} / {round?.voterTotal ?? 0} VOTED
                    </span>
                  </div>
                  <div className="hall-board__note">
                    {view.you.hasCastBallot
                      ? 'Your ballot is in the box!'
                      : 'the town is still voting…'}
                    {left !== null ? ` (${left}s)` : ''}
                  </div>
                </div>
              </div>
            </div>
          </div>
          <div className="ballot-stage ballot-stage--waiting">
            <BallotBoxArt dropping={view.you.hasCastBallot} />
          </div>
        </CouncilHall>
      );
    }

    const candidateChoices = [candA, candB].filter(
      (c): c is NonNullable<typeof c> => Boolean(c),
    );

    const biasedLockedId =
      view.you.role === 'biased' && !view.you.abilityLost && view.you.favourite
        ? view.you.favourite
        : null;
    const effectiveBallotId = biasedLockedId ?? selectedBallotId;

    return wrapActive(
      <CouncilHall>
        <div className="hall-board hall-board--top">
          <div className="hall-board__frame">
            <div className="hall-board__slate">
              <Bunting />
              <div className="hall-board__inner hall-board__inner--compact">
                <div className="hall-board__pills">
                  <span className="pill">{roundLabel}</span>
                  <span className="pill">{left ?? 0} SECONDS</span>
                </div>
                <div className="hall-board__heading">MAKE YOUR VOTE</div>
              </div>
            </div>
          </div>
        </div>

        <div className="ballot-stage">
          <div className="official-ballot">
            <div className="official-ballot__title">OFFICIAL BALLOT</div>
            <div className="official-ballot__stars">★ ★ ★ ★ ★</div>
            <div className="official-ballot__sub">Town Council - Mayor Race</div>

            <div className="official-ballot__label">I VOTE FOR:</div>
            <div className="ballot-choices" role="radiogroup" aria-label="Choose a candidate">
              {candidateChoices.map((cand, idx) => {
                const slot = cand.candidateSlot ?? (idx === 0 ? 'A' : 'B');
                const picked = effectiveBallotId === cand.id;
                const lockedOut = !!biasedLockedId && biasedLockedId !== cand.id;
                return (
                  <button
                    key={cand.id}
                    type="button"
                    role="radio"
                    aria-checked={picked}
                    disabled={lockedOut}
                    className={`ballot-choice ballot-choice--${slot.toLowerCase()}${picked ? ' ballot-choice--picked' : ''}${lockedOut ? ' ballot-choice--locked' : ''}`}
                    onClick={() => {
                      setSelectedBallotId(cand.id);
                      setBallotError('');
                    }}
                  >
                    <img
                      className="ballot-choice__avatar"
                      src={`/characters/${cand.avatar}.svg`}
                      alt={cand.name}
                    />
                    <span className="ballot-choice__name">{cand.name}</span>
                    {biasedLockedId === cand.id && (
                      <span className="ballot-choice__fav">★ Favourite</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="official-ballot__hint">
              {ballotError ||
                (biasedLockedId
                  ? 'As Biased Guy, your vote is locked to your secret favourite'
                  : 'Tap a candidate, then cast your ballot')}
            </div>

            <div className="official-ballot__actions">
              <PillButton
                disabled={!effectiveBallotId}
                onClick={() => {
                  if (effectiveBallotId) {
                    session.send('choose_ballot', { candidateId: effectiveBallotId });
                  }
                }}
              >
                CAST
              </PillButton>
            </div>
          </div>
          <BallotBoxArt />
        </div>
      </CouncilHall>,
    );
  }

  // 7. DEBATE CHAT (Image 1: DISCUSSION)
  if (view.phase === 'DEBATE_CHAT') {
    const canChat = !isSpectator;
    const skipCount = round?.debateSkipCount ?? 0;
    const skipTotal = round?.debateSkipTotal ?? view.players.filter((p) => !p.spectator && p.connected).length;
    const votedSkip = !!view.you.hasVotedSkipDebate;
    const REACTIONS: { kind: ReactionKind; emoji: string }[] = [
      { kind: 'tomato', emoji: '🍅' },
      { kind: 'star', emoji: '⭐' },
      { kind: 'question', emoji: '❓' },
    ];

    return wrapActive(
      <CouncilHall>
        <div className="hall-board hall-board--tall">
          <div className="hall-board__frame">
            <div className="hall-board__slate">
              <Bunting />
              <div className="hall-board__inner hall-board__inner--chat">
                <div className="hall-board__pills">
                  <span className="pill">{roundLabel}</span>
                  <span className="pill">{left ?? 0} SECONDS</span>
                  {canChat && (
                    <button
                      type="button"
                      disabled={votedSkip}
                      className={`pill debate-skip-btn${votedSkip ? ' pill--selected' : ''}`}
                      onClick={() => session.send('skip_debate', {})}
                    >
                      {votedSkip ? `SKIPPED (${skipCount}/${skipTotal}) ✓` : `SKIP (${skipCount}/${skipTotal})`}
                    </button>
                  )}
                </div>
                <div className="hall-board__heading">THE TOWN DEBATE</div>
                {round?.winningPrompt && (
                  <div className="debate-prompt">{round.winningPrompt.text}</div>
                )}
                <div className="chat-feed" aria-live="polite">
                  {view.chat.length === 0 ? (
                    <div className="chat-empty">Make your case before the town votes…</div>
                  ) : (
                    view.chat.map((msg) => {
                      const sender = msg.fromId ? playerById(msg.fromId) : undefined;
                      const mine = msg.fromId === view.you.playerId;
                      const isExposed = !!msg.fromId && view.exposedPlayerIds?.includes(msg.fromId);
                      return (
                        <div
                          key={msg.id}
                          className={`chat-row${mine ? ' chat-row--mine' : ''}${msg.kind === 'rumour' ? ' chat-row--rumour' : ''}`}
                        >
                          {sender && (
                            <img
                              className="chat-row__avatar"
                              src={`/characters/${sender.avatar}.svg`}
                              alt={sender.name}
                            />
                          )}
                          <div className="chat-row__col">
                            <div className="chat-row__bubble">
                              <span className="chat-row__name">
                                {msg.kind === 'rumour' ? 'Anonymous Rumour' : sender?.name ?? 'Town'}
                                {isExposed ? ' [EXPOSED]' : ''}
                              </span>
                              <span className="chat-row__text">{msg.text}</span>
                            </div>
                            {canChat && (
                              <div className="chat-reactions">
                                {REACTIONS.map((r) => {
                                  const count = msg.reactions?.[r.kind] ?? 0;
                                  return (
                                    <button
                                      key={r.kind}
                                      type="button"
                                      className={`chat-react-btn${count > 0 ? ' chat-react-btn--on' : ''}`}
                                      onClick={() => session.send('react', { kind: r.kind, messageId: msg.id })}
                                    >
                                      {r.emoji}{count > 0 ? ` ${count}` : ''}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {canChat && (
          <form
            className="debate-compose"
            onSubmit={(e) => {
              e.preventDefault();
              if (!chatText.trim()) return;
              session.send('chat', { text: chatText.trim() });
              setChatText('');
            }}
          >
            <input
              className="debate-compose__input"
              value={chatText}
              maxLength={200}
              onChange={(e) => setChatText(e.target.value)}
              placeholder="Say something to the town…"
            />
            <button type="submit" className="debate-compose__send" disabled={!chatText.trim()}>
              SEND
            </button>
          </form>
        )}
      </CouncilHall>,
    );
  }

  // 8. COUNCIL HALL STAGE: ASSIGN_ROLES, ROUND_START, SIDES_REVEALED, SPEECH_1, SPEECH_2, TIEBREAK
  const isSpeechPhase =
    view.phase === 'SPEECH_1' ||
    view.phase === 'SPEECH_2' ||
    view.phase === 'TIEBREAK';
  const isSpeakingNow =
    ((view.phase === 'SPEECH_1' || view.phase === 'SPEECH_2') &&
      round?.speakerId === view.you.playerId) ||
    (view.phase === 'TIEBREAK' && isCandidate);
  const hasSkippedSpeech = !!view.you.hasSkippedSpeech;
  const speechSkipCount = round?.speechSkipCount ?? 0;
  const speechSkipTotal = round?.speechSkipTotal ?? 2;

  const speakerName = round?.speakerId ? playerById(round.speakerId)?.name : undefined;
  const subLabel =
    view.phase === 'ROUND_START'
      ? 'Get ready…'
      : round?.winningPrompt?.text ?? 'Taking the podium…';

  return wrapActive(
    <CouncilHall>
      <BackWallBoard roundLabel={roundLabel} subLabel={subLabel} />

      <div className="stage-timer-bar">
        {left !== null && <span className="pill pill--selected">{left}s</span>}
        {speakerName && (
          <span className="stage-speaker-label">{speakerName} is speaking</span>
        )}
        {view.phase === 'TIEBREAK' && (
          <span className="stage-speaker-label">30s Sudden Death!</span>
        )}
      </div>

      <CandidatePodiums
        candA={candA}
        candB={candB}
        sides={round?.sides}
        speakerId={round?.speakerId}
        speechPenaltySeconds={round?.speechPenaltySeconds}
        speechBubble={
          latestCandidateSpeech
            ? { fromId: latestCandidateSpeech.fromId, text: latestCandidateSpeech.text }
            : null
        }
      />

      {isSpeakingNow ? (
        <form
          className="speech-compose"
          onSubmit={(e) => {
            e.preventDefault();
            if (!chatText.trim()) return;
            session.send('chat', { text: chatText.trim() });
            setChatText('');
          }}
        >
          <input
            className="speech-compose__input"
            value={chatText}
            maxLength={200}
            onChange={(e) => setChatText(e.target.value)}
            placeholder="enter your answer here"
          />
          <button type="submit" className="debate-compose__send" disabled={!chatText.trim()}>
            SEND
          </button>
          <button
            type="button"
            disabled={view.phase === 'TIEBREAK' && hasSkippedSpeech}
            className="speech-compose__done"
            onClick={() => session.send('finish_speech', {})}
          >
            {view.phase === 'TIEBREAK'
              ? hasSkippedSpeech
                ? `Skipped (${speechSkipCount}/${speechSkipTotal})`
                : `Skip (${speechSkipCount}/${speechSkipTotal})`
              : 'Skip'}
          </button>
        </form>
      ) : (
        <div className="stage-footer">
          {isCandidate && isSpeechPhase ? (
            <button
              type="button"
              disabled={hasSkippedSpeech}
              className={`pill stage-skip-btn${hasSkippedSpeech ? ' pill--selected' : ''}`}
              onClick={() => session.send('finish_speech', {})}
            >
              {hasSkippedSpeech
                ? `Skipped my speech (${speechSkipCount}/${speechSkipTotal}) ✓`
                : 'Skip my speaking time'}
            </button>
          ) : (
            canSkip && (
              <button
                type="button"
                className="pill stage-skip-btn"
                onClick={() => session.send('skip_phase', {})}
              >
                Skip phase
              </button>
            )
          )}
        </div>
      )}
    </CouncilHall>,
  );
}
