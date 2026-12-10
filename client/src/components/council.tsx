import type { ReactNode } from 'react';
import {
  AVATAR_NAMES,
  type Avatar,
  type PublicPlayerView,
  type RoleKey,
  type RoundResultView,
  type SecretRevealView as SecretRevealData,
  type Side,
} from '@mayor-race/shared';
import { Bunting, BoardDecor, PodiumIllustration, StringLights } from './art';
import { PillButton, Scene } from './ui';

function WallClock() {
  return (
    <svg className="hall-clock" viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="24" fill="#fbf8f0" stroke="var(--slate)" strokeWidth="2.5" />
      {Array.from({ length: 12 }, (_, i) => (
        <line
          key={i}
          x1="32"
          y1="12"
          x2="32"
          y2={i % 3 === 0 ? '16' : '14'}
          stroke="var(--slate)"
          strokeWidth={i % 3 === 0 ? '2.2' : '1.4'}
          transform={`rotate(${i * 30} 32 32)`}
        />
      ))}
      <line x1="32" y1="32" x2="32" y2="18" stroke="var(--slate)" strokeWidth="2.4" strokeLinecap="round" />
      <line x1="32" y1="32" x2="43" y2="35" stroke="var(--red)" strokeWidth="2" strokeLinecap="round" />
      <circle cx="32" cy="32" r="2.5" fill="var(--slate)" />
    </svg>
  );
}

function HallWindow({ side }: { side: 'left' | 'right' }) {
  return (
    <svg className={`hall-window hall-window--${side}`} viewBox="0 0 70 110" aria-hidden="true">
      <path d="M8 106 V38 A27 27 0 0 1 62 38 V106 Z" fill="var(--frame)" stroke="var(--slate)" strokeWidth="2.5" />
      <path d="M14 100 V40 A21 21 0 0 1 56 40 V100 Z" fill="var(--sky)" />
      <circle cx="30" cy="48" r="10" fill="var(--cloud)" />
      <circle cx="42" cy="52" r="8" fill="var(--cloud)" />
      <path d="M14 78 Q35 70 56 80 V100 H14 Z" fill="var(--meadow)" />
      <line x1="35" y1="19" x2="35" y2="100" stroke="var(--frame)" strokeWidth="3" />
      <line x1="14" y1="62" x2="56" y2="62" stroke="var(--frame)" strokeWidth="3" />
    </svg>
  );
}

/** Indoor council room backdrop matching the Figma Council Room screens. */
export function CouncilHall({ children }: { children?: ReactNode }) {
  return (
    <div className="hall">
      <div className="hall-wall">
        <StringLights />
        <WallClock />
        <HallWindow side="left" />
        <HallWindow side="right" />
      </div>
      <div className="hall-wainscot" />
      <div className="hall-floor" />
      {children}
    </div>
  );
}

/** Small chalkboard mounted on the back wall (used in speech & stage views). */
export function BackWallBoard({
  roundLabel,
  subLabel,
}: {
  roundLabel: string;
  subLabel?: string;
}) {
  return (
    <div className="hall-backboard">
      <svg className="board__strings" style={{ top: '-26%', height: '26%' }} viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true">
        <path d="M50 0 L18 20 M50 0 L82 20" stroke="var(--wire)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" fill="none" />
      </svg>
      <div className="hall-backboard__frame">
        <div className="hall-backboard__slate">
          <Bunting />
          <BoardDecor />
          <div className="hall-backboard__center">
            <span className="pill">{roundLabel}</span>
            {subLabel && <div className="hall-backboard__sub">{subLabel}</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Two candidate podiums on the wooden council room floor. */
export function CandidatePodiums({
  candA,
  candB,
  sides,
  speakerId,
  speechPenaltySeconds,
  speechBubble,
}: {
  candA?: PublicPlayerView;
  candB?: PublicPlayerView;
  sides?: Partial<Record<string, Side>>;
  speakerId?: string;
  speechPenaltySeconds?: number;
  speechBubble?: { fromId: string; text: string } | null;
}) {
  const renderPodium = (player: PublicPlayerView | undefined, slot: 'A' | 'B') => {
    if (!player) return <div className="podium-slot" />;
    const isSpeaking = speakerId === player.id;
    const dimmed = !!speakerId && !isSpeaking;
    const side = sides?.[player.id];
    const bubbleText = speechBubble?.fromId === player.id ? speechBubble.text : null;
    const booed = isSpeaking && (speechPenaltySeconds ?? 0) > 0;

    return (
      <div className={`podium-slot${isSpeaking ? ' podium-slot--active' : ''}${dimmed ? ' podium-slot--dim' : ''}`}>
        {bubbleText && (
          <div className={`speech-bubble speech-bubble--${slot.toLowerCase()}`}>
            {bubbleText}
          </div>
        )}
        {booed && (
          <span className="podium-splat" aria-label={`Booed for ${speechPenaltySeconds} seconds`}>
            🍅 -{speechPenaltySeconds}s
          </span>
        )}
        {side && (
          <span className={`side-tag side-tag--${side}`}>
            {side.toUpperCase()}
          </span>
        )}
        <div className="podium-char">
          <img
            src={`/characters/${player.avatar}.svg`}
            alt={player.name || AVATAR_NAMES[player.avatar as Avatar]}
            draggable={false}
          />
        </div>
        <div className={`podium-lectern podium-lectern--${slot.toLowerCase()}`}>
          <div className="podium-mic" aria-hidden="true" />
          <div className="podium-top" />
          <div className="podium-body" />
          <div className="podium-step" />
        </div>
        <span className={`podium-name podium-name--${slot.toLowerCase()}`}>
          {player.name}
        </span>
      </div>
    );
  };

  return (
    <div className="podium-stage">
      {renderPodium(candA, 'A')}
      {renderPodium(candB, 'B')}
    </div>
  );
}

/** Wooden ballot box matching the MAYOR CHOOSE / MAYOR VOTING screens. */
export function BallotBoxArt({ dropping = false }: { dropping?: boolean }) {
  return (
    <div className="ballot-box" aria-hidden="true">
      {dropping && (
        <div className="ballot-slip">
          <div className="ballot-slip__lines" />
          <span className="ballot-slip__star">★</span>
        </div>
      )}
      <div className="ballot-box__lid">
        <div className="ballot-box__slot" />
      </div>
      <div className="ballot-box__body">
        <div className="ballot-box__band">★</div>
      </div>
    </div>
  );
}

/** Role card metadata for the Role Reveal Booth (Image 2). */
const ROLE_INFO: Record<
  RoleKey,
  { title: string; badge: string; desc: string; color: string }
> = {
  candidate: {
    title: 'MAYORAL CANDIDATE',
    badge: 'WIN THE TOWN',
    desc: 'Debate your assigned side and win the most rounds to become Mayor.',
    color: 'var(--red)',
  },
  townsperson: {
    title: 'TOWNSPERSON',
    badge: 'VOTE HONESTLY',
    desc: 'Listen to the speeches, sniff out schemers, and vote for the best speaker.',
    color: 'var(--blue)',
  },
  booing: {
    title: 'BOOING GUY',
    badge: '3 TOMATOES PER GAME',
    desc: 'Throw tomatoes at the speaker. Each splat cuts 5 seconds from their time.',
    color: 'var(--role-booing)',
  },
  rumour: {
    title: 'RUMOUR SPREADER',
    badge: '2 RUMOURS PER GAME',
    desc: 'Drop an anonymous rumour about a candidate before the vote.',
    color: 'var(--role-rumour)',
  },
  snitch: {
    title: 'SNITCH',
    badge: '1 ACCUSATION PER GAME',
    desc: 'Expose the Biased Guy or Rumour Spreader to strip their points and power.',
    color: 'var(--role-snitch)',
  },
  biased: {
    title: 'BIASED GUY',
    badge: 'HIDDEN LOYALIST',
    desc: 'Always vote for your secret favourite candidate without getting caught.',
    color: 'var(--role-biased)',
  },
};

function RoleCardScene({ role }: { role: RoleKey }) {
  return (
    <svg className="role-card__art" viewBox="0 0 220 130" aria-hidden="true">
      <rect width="220" height="88" fill="var(--sky)" />
      <circle cx="176" cy="24" r="14" fill="var(--cloud)" />
      <circle cx="190" cy="26" r="10" fill="var(--cloud)" />
      <rect y="88" width="220" height="42" fill="#d9b88b" />
      <line x1="0" y1="88" x2="220" y2="88" stroke="var(--slate)" strokeWidth="2" />
      {role === 'booing' ? (
        <>
          <circle cx="62" cy="54" r="14" fill="#f3c6a5" />
          <path d="M48 48 Q62 30 76 48 Z" fill="var(--red)" />
          <circle cx="62" cy="36" r="4" fill="#f6a21e" />
          <rect x="46" y="68" width="32" height="36" rx="10" fill="var(--blue)" />
          <path d="M74 72 L96 48" stroke="var(--blue)" strokeWidth="8" strokeLinecap="round" />
          <circle cx="122" cy="38" r="9" fill="var(--red)" />
          <path d="M100 42 h12 M104 35 h8" stroke="var(--slate)" strokeWidth="1.8" strokeLinecap="round" />
          <rect x="148" y="66" width="54" height="40" fill="var(--oak)" stroke="var(--bark)" strokeWidth="2" />
          <circle cx="172" cy="84" r="11" fill="var(--red)" />
        </>
      ) : role === 'candidate' ? (
        <>
          <rect x="76" y="68" width="68" height="42" fill="var(--oak)" stroke="var(--bark)" strokeWidth="2" />
          <path d="M84 44 L96 24 L110 38 L124 24 L136 44 Z" fill="var(--gold)" stroke="var(--bark)" strokeWidth="2.5" />
        </>
      ) : (
        <>
          <circle cx="110" cy="64" r="24" fill="var(--frame)" stroke="var(--slate)" strokeWidth="3" />
          <path d="M110 47 l5 10 11 1.5 -8 7.5 2 11 -10 -5.5 -10 5.5 2 -11 -8 -7.5 11 -1.5z" fill="var(--gold)" />
        </>
      )}
    </svg>
  );
}

/** Fortune-teller Role Reveal Booth matching Image 2 (with tap-to-flip card). */
export function RoleBooth({
  role,
  favouriteName,
  flipped,
  onFlip,
  leftSeconds,
  canSkip,
  onSkip,
}: {
  role: RoleKey | null;
  favouriteName?: string;
  flipped: boolean;
  onFlip: () => void;
  leftSeconds: number | null;
  canSkip: boolean;
  onSkip: () => void;
}) {
  const info = ROLE_INFO[role ?? 'townsperson'];

  return (
    <Scene daisies={12} seed={15} lights={false}>
      <div className="booth">
        <div className="booth-roof">
          <div className="booth-sign">YOUR SECRET ROLE</div>
        </div>
        <div className="booth-awning">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className={`booth-stripe ${i % 2 === 0 ? 'booth-stripe--red' : 'booth-stripe--cream'}`} />
          ))}
        </div>
        <div className="booth-stage">
          <div className="booth-curtain booth-curtain--left" />
          <div className="booth-curtain booth-curtain--right" />
          <div className="booth-keeper" aria-hidden="true">
            <div className="booth-keeper__turban" />
            <div className="booth-keeper__face" />
          </div>
          <div className="booth-orb" aria-hidden="true">★</div>
          <div className="booth-candle" aria-hidden="true" />

          {!flipped ? (
            <div className="role-card role-card--back" onClick={onFlip} role="button" tabIndex={0}>
              <div className="role-card__inner">
                <Bunting />
                <div className="role-card__star-ring">
                  <span className="role-card__star">★</span>
                  <span className="role-card__q">?</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="role-card role-card--front">
              <div className="role-card__head" style={{ background: info.color }}>
                SECRET ROLE
              </div>
              <div className="role-card__arch">
                <RoleCardScene role={role ?? 'townsperson'} />
              </div>
              <div className="role-card__title">{info.title}</div>
              <div className="role-card__rule">★</div>
              <p className="role-card__desc">
                {info.desc}
                {role === 'biased' && favouriteName ? ` Back ${favouriteName}!` : ''}
              </p>
              <span className="role-card__badge" style={{ background: info.color }}>
                {info.badge}
              </span>
            </div>
          )}
        </div>
        <div className="booth-counter" />
      </div>

      <div className="booth-actions">
        {!flipped ? (
          <>
            <PillButton onClick={onFlip}>TAP TO FLIP CARD</PillButton>
            <span className="booth-hint">Only you can see this card</span>
          </>
        ) : (
          <>
            {canSkip ? (
              <PillButton onClick={onSkip}>GOT IT!</PillButton>
            ) : (
              <PillButton onClick={onFlip}>HIDE CARD</PillButton>
            )}
            <span className="booth-hint">
              Shh! Keep your role secret {leftSeconds !== null ? `· ${leftSeconds}s` : ''}
            </span>
          </>
        )}
      </div>
    </Scene>
  );
}

/** High Striker Round Result matching Image 3 (left). */
export function HighStrikerResult({
  roundNumber,
  candA,
  candB,
  result,
  roundWins,
  leftSeconds,
  canSkip,
  isFinalRound,
  onSkip,
}: {
  roundNumber: number;
  candA?: PublicPlayerView;
  candB?: PublicPlayerView;
  result?: RoundResultView;
  roundWins: Record<string, number>;
  leftSeconds: number | null;
  canSkip: boolean;
  isFinalRound: boolean;
  onSkip: () => void;
}) {
  const idA = candA?.id ?? '';
  const idB = candB?.id ?? '';
  const votesA = result?.votes[idA] ?? 0;
  const votesB = result?.votes[idB] ?? 0;
  const pctA = result?.percents[idA] ?? 0;
  const pctB = result?.percents[idB] ?? 0;
  const winnerId = result?.winnerId;
  const isTie = winnerId === 'tie';

  const heightA = !result
    ? 0
    : isTie
      ? (votesA === 0 ? 0 : 1)
      : winnerId === idA
        ? 1
        : result.loserPuckHeight;
  const heightB = !result
    ? 0
    : isTie
      ? (votesB === 0 ? 0 : 1)
      : winnerId === idB
        ? 1
        : result.loserPuckHeight;

  const aRings = (isTie && votesA > 0) || winnerId === idA;
  const bRings = (isTie && votesB > 0) || winnerId === idB;
  const winnerPlayer = winnerId === idA ? candA : winnerId === idB ? candB : undefined;

  const renderTower = (slot: 'a' | 'b', height: number, rings: boolean) => {
    const pct = Math.round(Math.max(0.06, Math.min(1, height)) * 100);
    return (
      <div className="striker-col">
        <div className={`striker-flag striker-flag--${slot}`} />
        {rings && <span className={`striker-ding striker-ding--${slot}`}>DING!</span>}
        <div className="striker-tower">
          <div className={`striker-bell${rings ? ' striker-bell--ring' : ''}`}>
            <span className="striker-bell__star">★</span>
          </div>
          <div className="striker-track">
            <div className={`striker-fill striker-fill--${slot}`} style={{ height: `${pct}%` }} />
            <div className={`striker-puck striker-puck--${slot}`} style={{ bottom: `calc(${pct}% - 11px)` }}>
              ★
            </div>
          </div>
        </div>
        <div className="striker-base" />
      </div>
    );
  };

  return (
    <Scene daisies={12} seed={19}>
      <div className="striker-sign">ROUND {roundNumber} RESULT</div>

      <div className="striker-stage">
        {renderTower('a', heightA, aRings)}

        <div className="striker-center">
          <div className="striker-label">{isTie ? 'TIED ROUND!' : 'ROUND WINNER'}</div>
          {winnerPlayer ? (
            <>
              <div className="striker-avatar-wrap">
                <img src={`/characters/${winnerPlayer.avatar}.svg`} alt={winnerPlayer.name} draggable={false} />
                <span className="striker-rosette" aria-hidden="true">★</span>
              </div>
              <div className="striker-winner-name">{winnerPlayer.name}</div>
              <div className="striker-winner-stat">
                {result?.votes[winnerPlayer.id] ?? 0} votes · {result?.percents[winnerPlayer.id] ?? 0}%
              </div>
            </>
          ) : (
            <>
              <div className="striker-tie-badge">TIE</div>
              <div className="striker-winner-stat">{votesA} - {votesB}</div>
            </>
          )}

          <div className="striker-wins-card">
            <div className="striker-wins-card__title">ROUND WINS</div>
            <div className="striker-wins-card__score">
              <div className="striker-wins-side">
                <span className="striker-wins-num striker-wins-num--a">{roundWins[idA] ?? 0}</span>
                <span className="striker-wins-name">{candA?.name ?? 'A'}</span>
              </div>
              <span className="striker-wins-dash">–</span>
              <div className="striker-wins-side">
                <span className="striker-wins-num striker-wins-num--b">{roundWins[idB] ?? 0}</span>
                <span className="striker-wins-name">{candB?.name ?? 'B'}</span>
              </div>
            </div>
          </div>
        </div>

        {renderTower('b', heightB, bRings)}
      </div>

      <div className="striker-footer">
        <div className="striker-pills">
          <div className="striker-cand-stat">
            <span className="striker-pill striker-pill--a">{candA?.name ?? 'Candidate A'}</span>
            <span className="striker-sub">{votesA} votes · {pctA}%</span>
          </div>
          <div className="striker-cand-stat">
            <span className="striker-pill striker-pill--b">{candB?.name ?? 'Candidate B'}</span>
            <span className="striker-sub">{votesB} votes · {pctB}%</span>
          </div>
        </div>

        {canSkip ? (
          <PillButton onClick={onSkip}>
            {isFinalRound ? 'FINAL RESULT' : 'NEXT ROUND'}
          </PillButton>
        ) : (
          <div className="striker-wait">
            Next up in {leftSeconds ?? 0}s…
          </div>
        )}
      </div>
    </Scene>
  );
}

/** Final Mayor Winner / Rematch screen (Weeks 2+ placeholder for Secret Reveal & Awards). */
export function WinnerPodiumView({
  mayor,
  candA,
  candB,
  roundWins,
  totalVotes,
  phaseLabel,
  isHost,
  canRematch,
  onRematch,
  onSkip,
  onLeave,
  leftSeconds,
}: {
  mayor?: PublicPlayerView;
  candA?: PublicPlayerView;
  candB?: PublicPlayerView;
  roundWins: Record<string, number>;
  totalVotes: Record<string, number>;
  phaseLabel: string;
  isHost: boolean;
  canRematch: boolean;
  onRematch: () => void;
  onSkip?: () => void;
  onLeave: () => void;
  leftSeconds: number | null;
}) {
  const idA = candA?.id ?? '';
  const idB = candB?.id ?? '';
  const winsA = roundWins[idA] ?? 0;
  const winsB = roundWins[idB] ?? 0;
  const votesA = totalVotes[idA] ?? 0;
  const votesB = totalVotes[idB] ?? 0;

  return (
    <Scene daisies={18} seed={23}>
      <div className="striker-sign">{phaseLabel}</div>
      <div className="winner-card">
        {mayor ? (
          <>
            <div className="winner-tag">NEW MAYOR OF THE TOWN</div>
            <div className="winner-avatar">
              <img src={`/characters/${mayor.avatar}.svg`} alt={mayor.name} draggable={false} />
            </div>
            <h2 className="winner-name">{mayor.name}</h2>
          </>
        ) : (
          <div className="winner-podium-art">
            <PodiumIllustration />
          </div>
        )}
        <div className="winner-score">
          Round Wins: {winsA} – {winsB}
        </div>
        {leftSeconds !== null && !canRematch && (
          <div className="winner-timer">Next in {leftSeconds}s</div>
        )}
      </div>

      <div className="winner-footer">
        <div className="striker-pills">
          <div className="striker-cand-stat">
            <span className="striker-pill striker-pill--a">{candA?.name ?? 'Candidate A'}</span>
            <span className="striker-sub">
              {votesA} total {votesA === 1 ? 'vote' : 'votes'} · {winsA} {winsA === 1 ? 'win' : 'wins'}
            </span>
          </div>
          <div className="striker-cand-stat">
            <span className="striker-pill striker-pill--b">{candB?.name ?? 'Candidate B'}</span>
            <span className="striker-sub">
              {votesB} total {votesB === 1 ? 'vote' : 'votes'} · {winsB} {winsB === 1 ? 'win' : 'wins'}
            </span>
          </div>
        </div>

        <div className="winner-actions-row">
          {canRematch && isHost && (
            <PillButton onClick={onRematch}>PLAY AGAIN</PillButton>
          )}
          {!canRematch && isHost && onSkip && (
            <PillButton onClick={onSkip}>CONTINUE</PillButton>
          )}
          <button type="button" className="link-text" onClick={onLeave}>
            Leave room
          </button>
        </div>
      </div>
    </Scene>
  );
}

/** Secret Reveal screen: exposes every player's role, Biased Guy's favourite, and scores. */
export function SecretRevealView({
  players,
  reveal,
  casualMode,
  isHost,
  leftSeconds,
  onSkip,
}: {
  players: PublicPlayerView[];
  reveal?: SecretRevealData;
  casualMode: boolean;
  isHost: boolean;
  leftSeconds: number | null;
  onSkip?: () => void;
}) {
  const seated = players.filter((p) => !p.spectator);
  const byId = (id: string) => seated.find((p) => p.id === id);

  return (
    <Scene daisies={14} seed={31}>
      <div className="striker-sign">SECRET REVEAL</div>
      <div className="reveal-board">
        <div className="reveal-board__list">
          {seated.map((p) => {
            const role = reveal?.roles[p.id] ?? 'townsperson';
            const info = ROLE_INFO[role];
            const favId = reveal?.favourites[p.id];
            const favName = favId ? byId(favId)?.name : undefined;
            const score = reveal?.scores[p.id] ?? 0;

            return (
              <div key={p.id} className="reveal-row">
                <img className="reveal-row__avatar" src={`/characters/${p.avatar}.svg`} alt={p.name} />
                <div className="reveal-row__info">
                  <div className="reveal-row__name">{p.name}</div>
                  {favName && (
                    <div className="reveal-row__sub">Backed {favName}</div>
                  )}
                </div>
                <span className="reveal-row__role" style={{ background: info.color }}>
                  {info.title}
                </span>
                {!casualMode && (
                  <span className="reveal-row__score">{score} pts</span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="reveal-footer">
        {isHost && onSkip ? (
          <PillButton onClick={onSkip}>TO AWARDS</PillButton>
        ) : (
          <div className="striker-wait">Awards in {leftSeconds ?? 0}s…</div>
        )}
      </div>
    </Scene>
  );
}

/** Town Awards ceremony screen: shows earned awards and leaderboard. */
export function AwardsView({
  players,
  reveal,
  casualMode,
  isHost,
  leftSeconds,
  onSkip,
}: {
  players: PublicPlayerView[];
  reveal?: SecretRevealData;
  casualMode: boolean;
  isHost: boolean;
  leftSeconds: number | null;
  onSkip?: () => void;
}) {
  const seated = players.filter((p) => !p.spectator);
  const byId = (id: string) => seated.find((p) => p.id === id);
  const awards = reveal?.awards ?? [];
  const ranked = [...seated].sort(
    (a, b) => (reveal?.scores[b.id] ?? 0) - (reveal?.scores[a.id] ?? 0),
  );

  return (
    <Scene daisies={16} seed={37}>
      <div className="striker-sign">TOWN AWARDS</div>
      <div className="reveal-board">
        <div className="awards-grid">
          {awards.length === 0 ? (
            <div className="reveal-row">
              <div className="reveal-row__name">What a race!</div>
            </div>
          ) : (
            awards.map((a, idx) => {
              const winner = byId(a.winnerId);
              return (
                <div key={`${a.title}-${idx}`} className="award-card">
                  <span className="award-card__trophy" aria-hidden="true">🏆</span>
                  {winner && (
                    <img
                      className="award-card__avatar"
                      src={`/characters/${winner.avatar}.svg`}
                      alt={winner.name}
                    />
                  )}
                  <div className="award-card__title">{a.title}</div>
                  <div className="award-card__winner">{winner?.name ?? 'Town'}</div>
                </div>
              );
            })
          )}
        </div>

        {!casualMode && ranked.length > 0 && (
          <div className="awards-leaders">
            {ranked.slice(0, 3).map((p, i) => (
              <span key={p.id} className="awards-leader-chip">
                #{i + 1} {p.name} ({reveal?.scores[p.id] ?? 0})
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="reveal-footer">
        {isHost && onSkip ? (
          <PillButton onClick={onSkip}>FINISH</PillButton>
        ) : (
          <div className="striker-wait">Next in {leftSeconds ?? 0}s…</div>
        )}
      </div>
    </Scene>
  );
}
