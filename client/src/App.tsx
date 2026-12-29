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

  if (!activeRoom) {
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
