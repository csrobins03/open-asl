import { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { COL, rankFor, type PickerProfile } from '@asl/platform';
import { useMember } from '../auth/AuthProvider';
import { api, db } from '../firebase';
import { useLobbyUsers } from '../lobby-v2/LobbyUsers';
import { Avatar } from '../profile/Avatar';
import { Modal } from '../ui/Modal';
import { NOT_AVAILABLE } from '../lobby-v2/Availability';
import { t } from '../i18n';

interface Props {
  title: string;
  onPick(uid: string, user: PickerProfile): void;
  onClose(): void;
  busy?: boolean;
}

/** Players fetched for a typed name: every nickname that starts with it, up to this many. */
export const SEARCH_LIMIT = 50;
const SEARCH_DELAY_MS = 250;

type Row = { uid: string; data: PickerProfile };

// Keep the initial list for this dialog so clearing a search doesn't fetch it again.
function useProfiles(prefix: string) {
  const [recent, setRecent] = useState<PickerProfile[] | null>();
  const [results, setResults] = useState<{ prefix: string; players: PickerProfile[] | null }>();
  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => {
      void api('getRecentPlayers', undefined).then(
        (players) => { if (active) setRecent(players); },
        () => { if (active) setRecent(null); },
      );
    }, 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, []);

  useEffect(() => {
    setResults(undefined);
    if (!prefix) return;
    const byName = collection(db, COL.publicProfiles);
    const q = query(byName, where('nicknameNormalized', '>=', prefix), where('nicknameNormalized', '<', `${prefix}`), orderBy('nicknameNormalized'), limit(SEARCH_LIMIT));
    let stop = () => {};
    const timer = window.setTimeout(() => {
      stop = onSnapshot(q,
        (snap) => setResults({ prefix, players: snap.docs.map((d) => ({ ...d.data(), uid: d.id } as PickerProfile)) }),
        () => setResults({ prefix, players: null }),
      );
    }, SEARCH_DELAY_MS);
    return () => { window.clearTimeout(timer); stop(); };
  }, [prefix]);
  if (!prefix) return recent;
  return results?.prefix === prefix ? results.players : undefined;
}

/** Choose another player: whoever is in the Lobby right now first, then everyone else. */
export function UserPicker({ title, onPick, onClose, busy }: Props) {
  const { user } = useMember();
  const [filter, setFilter] = useState('');
  const needle = filter.trim().toLowerCase();
  const fetched = useProfiles(needle);
  const lobby = useLobbyUsers();
  const online = useMemo(() => new Set(lobby.players.map((p) => p.uid)), [lobby.players]);
  const matches = (data: PickerProfile) => data.nickname.toLowerCase().includes(needle);
  // Everyone in the Lobby is listed whether or not the server page reached them.
  const here: Row[] = lobby.players.filter((p) => p.uid !== user.uid && matches(p)).map((p) => ({ uid: p.uid, data: p }));
  const away: Row[] = (fetched ?? []).filter((p) => p.uid !== user.uid && !online.has(p.uid) && matches(p)).map((p) => ({ uid: p.uid, data: p }));
  const shown = here.length + away.length;
  const row = ({ uid, data }: Row) => (
    <li key={uid}>
      <button className="user-row" disabled={busy || !!data.notAvailable} onClick={() => onPick(uid, data)} title={data.notAvailable ? t(NOT_AVAILABLE) : undefined}>
        <Avatar profile={{ ...data, displayName: data.nickname, gravatarHash: '' }} size={32} xp={data.xp} />
        <span className="user-name">
          <b>{data.nickname}</b>
          <small>{t('lobby.userPicker.record', { rank: rankFor(data.xp).title, elo: data.elo, wins: data.wins, losses: data.losses, draws: data.draws })}{data.notAvailable ? <span className="not-available-tag"> · {t('lobby.userPicker.notAvailable')}</span> : null}</small>
        </span>
        {online.has(uid) && <span className={`presence-dot ${data.notAvailable ? 'not-available' : ''}`} aria-label={data.notAvailable ? t('lobby.userPicker.inLobbyNotAvailable') : t('lobby.userPicker.inLobby')} />}
      </button>
    </li>
  );
  return (
    <Modal title={title} onClose={onClose}>
      <input autoFocus placeholder={t('lobby.userPicker.placeholder')} value={filter} onChange={(e) => setFilter(e.target.value)} aria-label={t('lobby.userPicker.find')} />
      <ul className="user-list">
        {here.length > 0 && <li className="user-group">{t('lobby.userPicker.here')}</li>}
        {here.map(row)}
        {away.length > 0 && <li className="user-group">{!needle ? t('lobby.userPicker.recent') : here.length ? t('lobby.userPicker.everyoneElse') : t('lobby.userPicker.allPlayers')}</li>}
        {away.map(row)}
        {!needle && fetched && <li className="muted small">{t('lobby.userPicker.typeStart')}</li>}
        {needle && fetched && fetched.length >= SEARCH_LIMIT && <li className="muted small">{t('lobby.userPicker.typeMore')}</li>}
        {fetched === undefined && <li className="muted small">{t('lobby.userPicker.loading')}</li>}
        {fetched === null && <li className="muted small">{needle ? t('lobby.userPicker.searchFailed') : t('lobby.userPicker.recentFailed')}</li>}
        {fetched && !shown && <li className="muted small">{t('lobby.userPicker.noOne')}</li>}
      </ul>
    </Modal>
  );
}
