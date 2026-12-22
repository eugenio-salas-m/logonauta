import { GameScreen } from './components/GameScreen';
import { HomeScreen } from './components/HomeScreen';
import { useChessRoom } from './hooks/useChessRoom';

export function App() {
  const {
    activeRoom,
    isConnecting,
    isReconnecting,
    isOpponentReconnecting,
    isAiThinking,
    isInvitingAi,
    systemNotice,
    inactivitySecondsLeft,
    showInviteModal,
    openInviteModal,
    closeInviteModal,
    createRoom,
    inviteAi,
    makeMove,
    endGame,
    leaveGame,
  } = useChessRoom();

  if (!activeRoom) {
    return (
      <HomeScreen
        isConnecting={isConnecting}
        systemNotice={systemNotice}
        onPlay={() => void createRoom()}
      />
    );
  }

  return (
    <GameScreen
      roomId={activeRoom.roomId}
      role={activeRoom.role}
      color={activeRoom.color}
      gameState={activeRoom.gameState}
      systemNotice={systemNotice}
      inactivitySecondsLeft={inactivitySecondsLeft}
      isReconnecting={isReconnecting}
      isOpponentReconnecting={isOpponentReconnecting}
      isAiThinking={isAiThinking}
      isInvitingAi={isInvitingAi}
      showInviteModal={showInviteModal}
      onOpenInviteModal={openInviteModal}
      onCloseInviteModal={closeInviteModal}
      onInviteAi={inviteAi}
      onMove={makeMove}
      onEndGame={endGame}
      onLeaveGame={leaveGame}
    />
  );
}

export default App;
