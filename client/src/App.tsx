import { useCallback, useEffect, useState } from 'react';
import { GameScreen } from './components/GameScreen';
import { HomeScreen } from './components/HomeScreen';
import { IntroAnimation } from './components/IntroAnimation';
import { useChessRoom } from './hooks/useChessRoom';

const INTRO_SEEN_STORAGE_KEY = 'logonauta_intro_seen';
const DIRECT_ROOM_PATH_PATTERN = /^\/sala\/[A-Za-z0-9_-]+\/?$/;

function readIntroSeen(): boolean {
  try {
    return window.sessionStorage.getItem(INTRO_SEEN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function markIntroSeen(): void {
  try {
    window.sessionStorage.setItem(INTRO_SEEN_STORAGE_KEY, '1');
  } catch {
    // Ignora si sessionStorage está restringido por modo privado
  }
}

export function App() {
  const {
    activeRoom,
    isConnecting,
    isReconnecting,
    isOpponentReconnecting,
    isAiThinking,
    riskAlertEnabled,
    isEvaluatingRisk,
    riskPrompt,
    systemNotice,
    inactivitySecondsLeft,
    showInviteModal,
    showAnalysisModal,
    analysisProgress,
    analysisResult,
    analysisUsedFallback,
    analysisError,
    openInviteModal,
    closeInviteModal,
    createRoom,
    toggleRiskAlert,
    confirmRiskyMove,
    startGuessReply,
    submitReplyGuess,
    analyzeGame,
    closeAnalysisModal,
    makeMove,
    endGame,
    leaveGame,
  } = useChessRoom();

  const [showIntro, setShowIntro] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (DIRECT_ROOM_PATH_PATTERN.test(window.location.pathname)) {
      markIntroSeen();
      return false;
    }
    return !readIntroSeen();
  });

  useEffect(() => {
    if (showIntro && (activeRoom || isConnecting || systemNotice)) {
      markIntroSeen();
      setShowIntro(false);
    }
  }, [showIntro, activeRoom, isConnecting, systemNotice]);

  const handleIntroComplete = useCallback(() => {
    markIntroSeen();
    setShowIntro(false);
  }, []);

  if (!activeRoom) {
    if (showIntro) {
      return <IntroAnimation onComplete={handleIntroComplete} />;
    }

    return (
      <HomeScreen
        isConnecting={isConnecting}
        systemNotice={systemNotice}
        onCreateRoom={(options) => void createRoom(options)}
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
      riskAlertEnabled={riskAlertEnabled}
      isEvaluatingRisk={isEvaluatingRisk}
      riskPrompt={riskPrompt}
      showInviteModal={showInviteModal}
      showAnalysisModal={showAnalysisModal}
      analysisProgress={analysisProgress}
      analysisResult={analysisResult}
      analysisUsedFallback={analysisUsedFallback}
      analysisError={analysisError}
      onOpenInviteModal={openInviteModal}
      onCloseInviteModal={closeInviteModal}
      onToggleRiskAlert={toggleRiskAlert}
      onConfirmRiskyMove={confirmRiskyMove}
      onStartGuessReply={startGuessReply}
      onSubmitReplyGuess={submitReplyGuess}
      onAnalyzeGame={analyzeGame}
      onCloseAnalysisModal={closeAnalysisModal}
      onMove={makeMove}
      onEndGame={endGame}
      onLeaveGame={leaveGame}
    />
  );
}

export default App;
