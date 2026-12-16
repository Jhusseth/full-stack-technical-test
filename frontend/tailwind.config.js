/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: '#0F172A',
          foreground: '#FFFFFF',
        },
        secondary: '#1E3A8A',
        accent: {
          DEFAULT: '#A16207',
          hover: '#854D0E',
          foreground: '#FFFFFF',
        },
        surface: {
          DEFAULT: '#F8FAFC',
          card: '#FFFFFF',
          muted: '#E8ECF1',
        },
        ink: {
          DEFAULT: '#020617',
          muted: '#475569',
        },
        line: '#E2E8F0',
        danger: {
          DEFAULT: '#DC2626',
          soft: '#FEF2F2',
        },
        success: {
          DEFAULT: '#15803D',
          soft: '#F0FDF4',
        },
      },
      fontFamily: {
        heading: ['Lexend', 'system-ui', 'sans-serif'],
        body: ['"Source Sans 3"', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        sm: '0 1px 2px rgba(0,0,0,0.05)',
        md: '0 4px 6px rgba(0,0,0,0.08)',
        lg: '0 10px 15px rgba(0,0,0,0.1)',
        xl: '0 20px 25px rgba(0,0,0,0.15)',
      },
      borderRadius: {
        lg: '12px',
        xl: '16px',
      },
    },
  },
  plugins: [],
};
