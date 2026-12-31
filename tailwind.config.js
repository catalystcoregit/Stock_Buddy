/** @type {import('tailwindcss').Config} */
// Every colour resolves to a CSS variable defined in src/index.css, so both themes stay in sync.
const token = name => `rgb(var(--${name}) / <alpha-value>)`

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        bg: token('bg'),
        panel: token('panel'),
        card: token('card'),
        elev: token('elev'),
        line: token('line'),
        ink: token('ink'),
        mute: token('mute'),
        brand: token('brand'),
        accent: token('accent'),
        onaccent: token('onaccent'),
        cyan: token('cyan'),
        up: token('up'),
        down: token('down'),
        warn: token('warn'),
        filter: token('filter'),
        hair: 'var(--hair)',
        well: 'var(--well)',
      },
      opacity: { 12: '0.12' },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'],
      },
      borderRadius: { md: '6px', lg: '7px', xl: '8px', '2xl': '10px' },
      backgroundImage: { gold: 'var(--gold)' },
      boxShadow: {
        card: 'var(--shadow-card)',
        pop: 'var(--shadow-pop)',
      },
    },
  },
  plugins: [],
}
