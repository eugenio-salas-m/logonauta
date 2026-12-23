import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientRoot = path.resolve(__dirname, '..');

const sourceDir = path.join(clientRoot, 'node_modules', 'stockfish', 'bin');
const targetDir = path.join(clientRoot, 'public', 'stockfish');

const FILES_TO_COPY = [
  'stockfish-19-lite-single.js',
  'stockfish-19-lite-single.wasm',
];

fs.mkdirSync(targetDir, { recursive: true });

for (const fileName of FILES_TO_COPY) {
  const src = path.join(sourceDir, fileName);
  const dest = path.join(targetDir, fileName);

  if (!fs.existsSync(src)) {
    throw new Error(`No se encontró el archivo de Stockfish esperado: ${src}`);
  }

  fs.copyFileSync(src, dest);
}

console.log(`Stockfish assets synced to ${targetDir}`);
