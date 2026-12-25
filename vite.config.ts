import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // "npm run dev" sırasında API istekleri yerel Worker'a gider.
  server: { proxy: { "/api": "http://localhost:8787" } },
});
