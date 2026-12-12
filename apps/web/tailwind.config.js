/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        saffron: '#F97316',
        maroon: '#7C1D1D',
        turmeric: '#F59E0B',
        cream: '#F5F5F7',
        surface: {
          DEFAULT: '#F5F5F7',
          card: '#FFFFFF',
          subtle: '#FBFBFD',
        },
        brand: {
          50:  '#FFF7F5',
          100: '#FFE8E0',
          200: '#FFD0C2',
          300: '#FFAD94',
          400: '#F97316',
          500: '#EA580C',
          600: '#7C1D1D',
          700: '#641515',
          800: '#4A0E0E',
          900: '#320808',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"SF Pro Text"',
          'Inter',
          'ui-sans-serif',
          'system-ui',
          'sans-serif',
        ],
      },
      boxShadow: {
        'apple-sm': '0 1px 2px rgba(0, 0, 0, 0.04), 0 1px 3px rgba(0, 0, 0, 0.03)',
        'apple-card': '0 1px 2px rgba(0, 0, 0, 0.03), 0 8px 24px -6px rgba(0, 0, 0, 0.06)',
        'apple-float': '0 12px 36px -8px rgba(0, 0, 0, 0.14), 0 2px 8px rgba(0, 0, 0, 0.06)',
      },
      animation: {
        'fade-in': 'fadeIn 0.25s cubic-bezier(0.22, 1, 0.36, 1)',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0', transform: 'translateY(4px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
    },
  },
  plugins: [],
};
