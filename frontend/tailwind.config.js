/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        oled: "#000000",
        surface: "#0b0d12",
        card: "#121620",
      },
    },
  },
  plugins: [],
};
