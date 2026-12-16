export default {
  base: "./",
  build: {
    target: "es2023",
    rollupOptions: { input: ["index.html", "windows/settings.html"] },
  },
};
