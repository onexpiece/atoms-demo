import { chromium } from 'playwright-core';

// Agent 运行时自检：加载页面 → 收集 console/page 错误 → 模拟按键 → 检查 canvas → 截图
const base = process.env.SANDBOX_BASE || '/';
const kind = process.env.SANDBOX_KIND || '';
const url = process.argv[2] || `http://127.0.0.1:5173${base}`;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium-browser',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    if (/favicon/i.test(m.text()) || /Failed to load resource/i.test(m.text())) return; // URL 级 404 由 response 监听覆盖
    errors.push(m.text().slice(0, 300));
  });
  page.on('response', (resp) => { if (resp.status() >= 400 && !/favicon/i.test(resp.url())) errors.push(`http ${resp.status()} ${resp.url()}`); });
  page.on('pageerror', (e) => errors.push(String(e).slice(0, 300)));
  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 }).catch((e) => errors.push('goto: ' + String(e).slice(0, 200)));
  await page.waitForTimeout(1500);
  // React 产物模式（Q9）：vite 编译错误以 error overlay 呈现（页面空/白屏），必须捕获为实测错误
  const viteOverlay = await page.$('vite-error-overlay');
  if (viteOverlay) {
    const overlayText = (await viteOverlay.textContent().catch(() => '')).replace(/\s+/g, ' ').slice(0, 240);
    errors.push(`vite compile error: ${overlayText}`);
  }
  // 样式生效探针：Tailwind v4 preflight 令所有元素 box-sizing:border-box；index.css 丢失 @import 则 utilities 全失效
  const boxSizing = await page.evaluate(() => {
    const d = document.createElement('div');
    document.body.appendChild(d);
    const bs = getComputedStyle(d).boxSizing;
    d.remove();
    return bs;
  });
  if (boxSizing !== 'border-box') errors.push('tailwind preflight missing: src/index.css 缺少 @import "tailwindcss"，样式未生效');
  //  gameplay 感知：扫描全部按钮找"开始"键（首个按钮可能是设置/导航，Q7 前只看第一个导致
  //  菜单类游戏从未启动 → "gameplay frozen" 假阴性）；无匹配/点击失败再走空格+canvas 覆盖层路径
  const startBtn = await page.evaluateHandle(() => {
    const isStart = (b) => /开始|start|play|进入|重新|重开/i.test(`${b.textContent ?? ''} ${b.id ?? ''} ${b.title ?? ''}`);
    return [...document.querySelectorAll('button')].find(isStart) ?? null;
  });
  const startEl = await startBtn.asElement();
  const clicked = startEl
    ? await startEl.click({ timeout: 3000 }).then(() => true).catch(() => false)
    : false;
  if (clicked) {
    await page.waitForTimeout(800);
  } else {
    await page.keyboard.press('Space');
    const c0 = await page.$('canvas');
    if (c0) {
      const box = await c0.boundingBox();
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
    await page.waitForTimeout(800);
  }
  const hud0 = await page.evaluate(() => document.body.innerText.match(/TIME:.*|LAP:.*|得分.*|分数.*|SCORE.*|时间.*|长度.*|LEVEL.*/g)?.join('|') ?? '');
  const canvas0 = await page.evaluate(() => document.querySelector('canvas')?.toDataURL() ?? '');
  // DOM 网格类游戏（2048/棋类，无 canvas）用 root 文本签名判定推进，避免假阴性
  const dom0 = await page.evaluate(() => (document.querySelector('#root') ?? document.body).innerText);
  for (const key of ['ArrowUp', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Space']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(200);
  }
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(2000);
  await page.keyboard.up('ArrowUp');
  const hud1 = await page.evaluate(() => document.body.innerText.match(/TIME:.*|LAP:.*|得分.*|分数.*|SCORE.*|时间.*|长度.*|LEVEL.*/g)?.join('|') ?? '');
  const canvas1 = await page.evaluate(() => document.querySelector('canvas')?.toDataURL() ?? '');
  const dom1 = await page.evaluate(() => (document.querySelector('#root') ?? document.body).innerText);
  const canvasMoved = canvas0 && canvas1 && canvas0 !== canvas1;
  const hudMoved = hud0 && hud0 !== hud1;
  const domMoved = dom0 !== dom1;
  // 仅游戏类断言画面推进：任务/网页类应用按方向键 DOM 不变是正常行为，断言会误报 frozen 触发空修复环
  if (kind === '小游戏' && !canvasMoved && !hudMoved && !domMoved) {
    errors.push('gameplay frozen: HUD/canvas/DOM not advancing after start + ArrowUp');
  }
  // 网站类交互：FAQ 手风琴展开（headless 可见上下文，transition 正常推进）
  const faqBtn = await page.$('#faq button');
  if (faqBtn) {
    const h0 = await page.evaluate(() => document.querySelector('#faq button').nextElementSibling.getBoundingClientRect().height);
    await faqBtn.click();
    await page.waitForTimeout(700);
    const h1 = await page.evaluate(() => document.querySelector('#faq button').nextElementSibling.getBoundingClientRect().height);
    if (!(h1 > h0 + 10)) errors.push(`faq accordion not expanding: ${h0} -> ${h1}`);
  }
  const info = await page.evaluate(() => {
    const c = document.querySelector('canvas');
    return {
      title: document.title,
      canvas: c ? { w: c.width, h: c.height } : null,
      bodyText: document.body.innerText.slice(0, 200),
      buttons: [...document.querySelectorAll('button')].length
    };
  });
  await page.screenshot({ path: '/tmp/smoke.png' });
  console.log(JSON.stringify({ ok: errors.length === 0, errors, ...info }, null, 1));
  process.exitCode = errors.length ? 1 : 0;
} finally {
  await browser.close();
}