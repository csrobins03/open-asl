import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useParams } from 'react-router';
import { isRulesetId, rankFor } from '@asl/platform';
import { useMember, signOut } from '../auth/AuthProvider';
import { Avatar } from '../profile/Avatar';
import { Emblem } from '../ui/Emblem';
import { GearIcon } from '../ui/GearIcon';
import { SettingsPanel } from '../settings/SettingsPanel';
import { useFollowAction, useFxLevel, useStackCard, useWeatherFx, useYourCallStrip } from '../fx/settings';
import { usePublicProfile } from '../profile/usePublicProfile';
import { LobbyIdleGuard } from './LobbyIdleGuard';
import { OutgoingInvites } from '../invites/InviteListener';
import { AvailabilityToggle } from './Availability';
import { LobbyChatDock } from './LobbyChatDock';
import { rulesetName, useFullAslGate } from './ruleset';
import { SeasonNavLink, SeasonStrip } from '../deployment';
import { t, type MessageKey } from '../i18n';

const NAV = [
  ['home', 'lobby.lobbyShell.home'],
  ['scenarios', 'lobby.lobbyShell.scenarios'],
  ['games', 'lobby.lobbyShell.games'],
  ['chat', 'lobby.lobbyShell.chat'],
  // News is held back for now: `NewsPage` and the home news card return when the desk is ready.
] as const satisfies ReadonlyArray<readonly [string, MessageKey]>;

export function LobbyShell() {
  const { ruleset = 'starter-kit' } = useParams<{ ruleset: string }>();
  const fullAsl = useFullAslGate();
  const { user, profile } = useMember();
  const shell = useRef<HTMLDivElement>(null);
  // Phone keyboards can shrink the visual viewport without resizing fixed elements.
  useEffect(() => {
    const viewport = window.visualViewport;
    const el = shell.current;
    if (!viewport || !el) return;
    const update = () => {
      const bottom = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      el.style.setProperty('--keyboard-inset', `${bottom}px`);
      el.style.setProperty('--chat-height', `${viewport.height}px`);
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, [fullAsl]);
  const [settings, setSettings] = useState(false);
  const [fx, setFx] = useFxLevel();
  const [weatherFx, setWeatherFx] = useWeatherFx();
  const [callStrip, setCallStrip] = useYourCallStrip();
  const [stackCard, setStackCard] = useStackCard();
  const [followAction, setFollowAction] = useFollowAction();
  const rank = rankFor(profile.xp);
  const publicRecord = usePublicProfile(user.uid, true).profile;
  // Full ASL is open only behind the development gate; anything else unknown goes back to the choice.
  if (ruleset === 'full-asl' && fullAsl === null) return null;
  if (!isRulesetId(ruleset) || (ruleset === 'full-asl' && !fullAsl)) return <Navigate to="/app?change=1" replace />;
  return (
    <div className="command-shell" ref={shell}>
      <LobbyIdleGuard />
      <header className="command-topbar">
        <Link to={`/app/${ruleset}/home`} className="command-brand" aria-label={t('lobby.lobbyShell.brand')}>
          <Emblem />
          <span><b>OPEN ASL</b><small>{t('lobby.lobbyShell.lobby')}</small></span>
        </Link>
        <nav className="command-nav" aria-label={t('lobby.lobbyShell.lobby')}>
          {NAV.map(([path, label]) => <NavLink key={path} to={`/app/${ruleset}/${path}`}>{t(label)}</NavLink>)}
          <SeasonNavLink ruleset={ruleset} />
        </nav>
        <div className="command-account">
          <Link to={publicRecord ? `/profile/${publicRecord.nicknameNormalized}` : `/app/profile/${user.uid}`} className="command-profile" aria-label={publicRecord?.nickname ?? profile.displayName}>
            <Avatar profile={{ ...profile, wreath: publicRecord?.wreath ?? null }} size={36} xp={profile.xp} />
            <span className="account-name"><b>{publicRecord?.nickname ?? profile.displayName}</b><small>{rank.title} · {profile.elo}</small></span>
          </Link>
          {publicRecord && <AvailabilityToggle notAvailable={!!publicRecord.notAvailable} />}
          <button className="icon-button" onClick={() => setSettings(true)} aria-label={t('lobby.lobbyShell.settings')}><GearIcon /></button>
          <button className="text-button sign-out" onClick={() => signOut()} aria-label={t('lobby.lobbyShell.signOut')} title={t('lobby.lobbyShell.signOut')}>
            <span>{t('lobby.lobbyShell.signOut')}</span>
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M10 4H4v16h6M9 12h12m-5-5 5 5-5 5" />
            </svg>
          </button>
        </div>
      </header>
      <div className="ruleset-ribbon">
        <span>{t('lobby.lobbyShell.ruleset')}</span><b>{rulesetName(ruleset)}</b>{ruleset === 'full-asl' && <small className="ruleset-dev">{t('lobby.lobbyShell.inDevelopment')}</small>}
        <Link to="/app?change=1">{t('lobby.lobbyShell.change')}</Link>
      </div>
      {settings && <SettingsPanel fx={fx} onFx={setFx} weatherFx={weatherFx} onWeatherFx={setWeatherFx} callStrip={callStrip} onCallStrip={setCallStrip} stackCard={stackCard} onStackCard={setStackCard} followAction={followAction} onFollowAction={setFollowAction} onClose={() => setSettings(false)} />}
      <div className="shell-notices"><OutgoingInvites /><SeasonStrip ruleset={ruleset} /></div>
      <Outlet />
      <LobbyChatDock />
    </div>
  );
}
