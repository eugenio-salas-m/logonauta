import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        board: {
          light: '#e8dcc8',
          dark: '#8c6d4f',
        },
      },
    },
  },
  plugins: [],
} satisfies Config;
