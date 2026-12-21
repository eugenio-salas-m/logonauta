import { GameScreen } from './components/GameScreen';
import { HomeScreen } from './components/HomeScreen';
import { useChessRoom } from './hooks/useChessRoom';

export function App() {
  const {
    activeRoom,
    isConnecting,
    systemNotice,
    inactivitySecondsLeft,
    showInviteModal,
    openInviteModal,
    closeInviteModal,
    createRoom,
    makeMove,
    endGame,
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
      showInviteModal={showInviteModal}
      onOpenInviteModal={openInviteModal}
      onCloseInviteModal={closeInviteModal}
      onMove={makeMove}
      onEndGame={endGame}
    />
  );
}

export default App;
