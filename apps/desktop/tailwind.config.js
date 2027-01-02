/** Colors come from CSS variables so light/dark is a single class swap. */
const c = (v) => `rgb(var(--${v}) / <alpha-value>)`;
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: { bg: c("bg"), panel: c("panel"), raised: c("raised"), border: c("border"), fg: c("fg"), muted: c("muted"), accent: c("accent"), "on-accent": c("on-accent"), warn: c("warn"), ok: c("ok"), danger: c("danger") },
    },
  },
  plugins: [],
};
