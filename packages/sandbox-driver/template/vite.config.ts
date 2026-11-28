import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// base 由沙箱驱动注入（ADR-0007）：dev=/preview/{chat}/，发布构建=/pub/{chat}/{v}/
export default defineConfig({
  base: process.env.SANDBOX_BASE || '/',
  plugins: [react(), tailwindcss()],
  server: {
    host: '0.0.0.0',
    port: Number(process.env.SANDBOX_PORT || 5173),
    strictPort: true,
    allowedHosts: true
  }
});