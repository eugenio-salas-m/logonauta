export interface ThemedPosition {
  id: string;
  title: string;
  description: string;
  fen: string;
}

export const THEMED_POSITIONS: readonly ThemedPosition[] = [
  {
    id: 'endgame-rook',
    title: 'Final: Rey y Torre vs Rey',
    description:
      'Practica la técnica clásica del mate con torre llevando al rey rival al borde.',
    fen: '4k3/8/8/8/8/8/R7/4K3 w - - 0 1',
  },
  {
    id: 'endgame-queen-vs-rooks',
    title: 'Final: Dama vs 2 Torres',
    description:
      'Duelo desequilibrado de final: busca ataques dobles o coordina contra las dos torres.',
    fen: '3rr1k1/5ppp/4p3/8/8/4P3/4QPPP/6K1 w - - 0 1',
  },
  {
    id: 'kingside-attack',
    title: 'Ataque clásico al enroque',
    description:
      'Posición abierta de medio juego con piezas activas apuntando al flanco de rey.',
    fen: 'r1bq1rk1/ppp2ppp/2n2n2/2bp4/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 8',
  },
  {
    id: 'tactical-middlegame',
    title: 'Medio juego táctico equilibrado',
    description:
      'Tensión central y diagonales abiertas donde cada cálculo preciso marca la diferencia.',
    fen: 'r2q1rk1/pp2bppp/2n1bn2/3pp3/3PP3/2N1BN2/PP2BPPP/R2Q1RK1 w - - 0 10',
  },
] as const;
