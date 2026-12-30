import { useCallback, useEffect, useState } from 'react';
import { GameScreen } from './components/GameScreen';
import { HomeScreen } from './components/HomeScreen';
import { IntroAnimation } from './components/IntroAnimation';
import { MatrixScreen } from './components/MatrixScreen';
import { SudokuScreen } from './components/SudokuScreen';
import { useChessRoom } from './hooks/useChessRoom';
import { useSudokuRoom } from './hooks/useSudokuRoom';

const INTRO_SEEN_STORAGE_KEY = 'logonauta_intro_seen';
const DIRECT_ROOM_PATH_PATTERN = /^\/(?:sala|sudoku)\/[A-Za-z0-9_-]+\/?$/;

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
  const chess = useChessRoom();
  const sudoku = useSudokuRoom();
  const [isMatrixActive, setIsMatrixActive] = useState(false);

  const isConnecting = chess.isConnecting || sudoku.isConnecting;
  const homeNotice = sudoku.systemNotice ?? chess.systemNotice;

  const [showIntro, setShowIntro] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (DIRECT_ROOM_PATH_PATTERN.test(window.location.pathname)) {
      markIntroSeen();
      return false;
    }
    return !readIntroSeen();
  });

  useEffect(() => {
    if (
      showIntro &&
      (chess.activeRoom || sudoku.session || isConnecting || homeNotice)
    ) {
      markIntroSeen();
      setShowIntro(false);
    }
  }, [showIntro, chess.activeRoom, sudoku.session, isConnecting, homeNotice]);

  const handleIntroComplete = useCallback(() => {
    markIntroSeen();
    setShowIntro(false);
  }, []);

  if (sudoku.session) {
    return (
      <SudokuScreen
        session={sudoku.session}
        systemNotice={sudoku.systemNotice}
        inactivitySecondsLeft={sudoku.inactivitySecondsLeft}
        isReconnecting={sudoku.isReconnecting}
        isOpponentReconnecting={sudoku.isOpponentReconnecting}
        isSubmitting={sudoku.isSubmitting}
        showInviteModal={sudoku.showInviteModal}
        onOpenInviteModal={sudoku.openInviteModal}
        onCloseInviteModal={sudoku.closeInviteModal}
        onSetCell={sudoku.setCellValue}
        onToggleNote={sudoku.toggleCellNote}
        onClearNotes={sudoku.clearCellNotes}
        onCheckBoard={sudoku.submitBoard}
        onStartNewSolo={sudoku.startSoloGame}
        onRequestRematch={sudoku.requestRematch}
        onExit={sudoku.exitSudoku}
      />
    );
  }

  if (chess.activeRoom) {
    return (
      <GameScreen
        roomId={chess.activeRoom.roomId}
        role={chess.activeRoom.role}
        color={chess.activeRoom.color}
        gameState={chess.activeRoom.gameState}
        systemNotice={chess.systemNotice}
        inactivitySecondsLeft={chess.inactivitySecondsLeft}
        isReconnecting={chess.isReconnecting}
        isOpponentReconnecting={chess.isOpponentReconnecting}
        isAiThinking={chess.isAiThinking}
        riskAlertEnabled={chess.riskAlertEnabled}
        isEvaluatingRisk={chess.isEvaluatingRisk}
        riskPrompt={chess.riskPrompt}
        showInviteModal={chess.showInviteModal}
        showAnalysisModal={chess.showAnalysisModal}
        analysisProgress={chess.analysisProgress}
        analysisResult={chess.analysisResult}
        analysisUsedFallback={chess.analysisUsedFallback}
        analysisError={chess.analysisError}
        onOpenInviteModal={chess.openInviteModal}
        onCloseInviteModal={chess.closeInviteModal}
        onToggleRiskAlert={chess.toggleRiskAlert}
        onConfirmRiskyMove={chess.confirmRiskyMove}
        onStartGuessReply={chess.startGuessReply}
        onSubmitReplyGuess={chess.submitReplyGuess}
        onAnalyzeGame={chess.analyzeGame}
        onCloseAnalysisModal={chess.closeAnalysisModal}
        onMove={chess.makeMove}
        onEndGame={chess.endGame}
        onLeaveGame={chess.leaveGame}
      />
    );
  }

  if (showIntro) {
    return <IntroAnimation onComplete={handleIntroComplete} />;
  }

  if (isMatrixActive) {
    return <MatrixScreen onExit={() => setIsMatrixActive(false)} />;
  }

  return (
    <HomeScreen
      isConnecting={isConnecting}
      systemNotice={homeNotice}
      onCreateRoom={(options) => void chess.createRoom(options)}
      onStartSudokuSolo={sudoku.startSoloGame}
      onCreateSudokuDuel={(difficulty) => void sudoku.createDuelRoom(difficulty)}
      onStartMemoryMatrix={() => setIsMatrixActive(true)}
    />
  );
}

export default App;
