import { useState } from 'react';
import { ChatPanel } from '../chat/ChatPanel';
import { lobbyChannelId } from '@asl/platform';
import { LobbyUsers } from './LobbyUsers';
import { useLobbyRuleset } from './ruleset';
import { t } from '../i18n';

/** The Lobby chat full-screen with the roster beside it, filling the viewport; the dock covers the rest of the Lobby. */
export function ChatPage() {
  const ruleset = useLobbyRuleset();
  const [showRoster, setShowRoster] = useState(false);
  return <main className="page-frame chat-page">
    <div className="chat-layout">
      <ChatPanel key={ruleset} channelId={lobbyChannelId(ruleset)} title={t('lobby.lobbyChatDock.title')} />
      <button className="roster-toggle" aria-expanded={showRoster} aria-controls="chat-roster" onClick={() => setShowRoster(!showRoster)}>
        {t('lobby.lobbyUsers.title')} {showRoster ? '▴' : '▾'}
      </button>
      <div id="chat-roster" className={showRoster ? 'roster-open' : ''}><LobbyUsers /></div>
    </div>
  </main>;
}
