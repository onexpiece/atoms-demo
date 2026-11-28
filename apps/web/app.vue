<template>
  <NuxtPage />
</template>

<style>
/* 视觉语言参考 atoms.dev：暗色开发者工具风（近黑底 / 1px 细边 / 低饱和灰阶 / 单一强调色 /
   密排小字号 / 无重阴影），并在此基础上做更精致的层级与对比 */
:root {
  --bg: #0a0b0d;
  --surface: #111318;
  --surface-2: #171a21;
  --border: #23262e;
  --border-strong: #30343e;
  --text: #eceef2;
  --muted: #8d93a1;
  --primary: #4c8dff;
  --primary-strong: #2f7bf6;
  --primary-soft: rgba(76, 141, 255, .14);
  --primary-border: rgba(76, 141, 255, .38);
  --danger: #f0616d;
  --danger-soft: rgba(240, 97, 109, .12);
  --danger-border: rgba(240, 97, 109, .35);
  --success: #3fb950;
  --success-soft: rgba(63, 185, 80, .13);
  --success-border: rgba(63, 185, 80, .35);
  --warn: #d4a72c;
  --warn-soft: rgba(212, 167, 44, .12);
  --warn-border: rgba(212, 167, 44, .35);
  --code-bg: #0d1117;
  --code-text: #e6edf3;
  --radius: 10px;
  --shadow: 0 1px 2px rgba(0, 0, 0, .45);
  --shadow-lg: 0 8px 28px rgba(0, 0, 0, .45);
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; }
body {
  font-family: 'Inter', system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  font-size: 14px; line-height: 1.6; color: var(--text); background: var(--bg);
  -webkit-font-smoothing: antialiased;
}
button { font: inherit; color: inherit; background: none; border: none; cursor: pointer; padding: 0; }
button:disabled { cursor: not-allowed; opacity: .5; }
input, textarea, select { font: inherit; color: inherit; }
input[type='checkbox'], input[type='radio'] { width: 15px; height: 15px; accent-color: var(--primary); margin: 0; flex: none; }
a { color: var(--primary); text-decoration: none; }
a:hover { text-decoration: underline; }
::selection { background: rgba(76, 141, 255, .35); }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-thumb { background: #2a2d35; border-radius: 6px; border: 2px solid var(--bg); }
::-webkit-scrollbar-track { background: transparent; }
</style>
