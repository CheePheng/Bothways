import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// A static site: the apps, the network and the sync all run in the visitor's browser.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { target: "es2022" },
});
