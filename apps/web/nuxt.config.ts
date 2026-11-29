export default defineNuxtConfig({
  compatibilityDate: '2026-11-27',
  ssr: true,
  modules: ['@pinia/nuxt'],
  typescript: { strict: true },
  runtimeConfig: { public: { apiBase: '/api/v1', previewPort: 0 } },
  nitro: {
    devProxy: {
      '/api': { target: 'http://localhost:8080/api', changeOrigin: true },
      '/socket.io': { target: 'http://localhost:8080/socket.io', ws: true },
      '/preview': { target: 'http://localhost:8080/preview', changeOrigin: true }
    }
  }
});