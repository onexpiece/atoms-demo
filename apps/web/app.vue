<template>
  <NuxtPage />
</template>

<style>
:root {
  --bg: #f4f6f9;
  --surface: #ffffff;
  --border: #d8dee6;
  --text: #1f2328;
  --muted: #5b6472;
  --primary: #2563eb;
  --primary-soft: #e8f0fe;
  --danger: #d1242f;
  --success: #1a7f37;
  --warn: #9a6700;
  --code-bg: #0d1117;
  --code-text: #e6edf3;
  --radius: 10px;
  --shadow: 0 1px 3px rgba(16, 24, 40, .08), 0 4px 14px rgba(16, 24, 40, .06);
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-size: 15px; line-height: 1.6; color: var(--text); background: var(--bg);
  -webkit-font-smoothing: antialiased;
}
button { font: inherit; color: inherit; background: none; border: none; cursor: pointer; padding: 0; }
button:disabled { cursor: not-allowed; opacity: .55; }
input, textarea, select { font: inherit; color: inherit; }
input[type='checkbox'], input[type='radio'] { width: 16px; height: 16px; accent-color: var(--primary); margin: 0; flex: none; }
a { color: var(--primary); }
::selection { background: #bfdbfe; }
</style>