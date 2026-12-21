// Takes the pictures of the README, light and dark, from the invented history that readme-history.mts writes.
//   node probes/readme-pictures.mjs <history folder> <out folder> <folder of a project that has Playwright>
// Playwright is not a dependency of this project: it is only needed here.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [history, out, owner] = process.argv.slice(2).map(path => resolve(path));
if (!owner) throw new Error('Give the history folder, the folder for the pictures and the folder of a project that has Playwright.');
const { chromium } = createRequire(join(owner, 'package.json'))('playwright');
// Grey edges on the letters: coloured ones fit only the screen they were made for, and make the files a quarter larger.
const browser = await chromium.launch({ args: ['--disable-lcd-text'], ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
mkdirSync(out, { recursive: true });

const opus = 'model=claude-opus-5-5&level=xhigh', view = file => pathToFileURL(join(history, file)).href;
// Each picture runs from the top of one element to the foot of another, at the width a README shows it. `numbers` puts
// 1, 2, 3 beside parts of the page, in the order of the list under the picture: after the element's text, or before it.
const pictures = {
  result: { url: `${view('page.html')}#by=periods&split=since-45&measure=output&${opus}`, width: 1000, ready: '#facts dt', from: '.page-header', to: '[aria-label=Comparison]', foot: 14 },
  guide: {
    url: `${view('page.html')}#by=levels&measure=output&model=claude-opus-5-5`, width: 920, ready: '#facts dt', from: '.page-header', to: '[aria-label=Comparison]', foot: 14,
    numbers: [['fieldset[aria-labelledby=by-name]', 'after'], ['#range', 'before'], ['#verdict', 'after'], ['#legend .chips > :last-child', 'after'], ['#compare-head .key', 'after'], ['#compare-head .column', 'before']],
  },
  measures: { url: `${view('page.html')}#by=periods&split=since-45&measure=output&${opus}`, width: 920, ready: '#facts dt', from: '#table-section', to: '.measures tbody:nth-of-type(4)', head: 14, foot: 14 },
  compare: { url: `${view('page.html')}#by=periods&split=since-45&measure=output&${opus}`, width: 920, ready: '#facts dt', from: '.page-header', to: '#when-section', foot: 14 },
  changes: { url: `${view('page.html')}#by=periods&split=since-20&measure=output&${opus}`, width: 920, ready: '#facts dt', from: 'section:has(#changes)', to: 'section:has(#changes)', head: 14, foot: 14, open: 'tickets' },
  report: { url: view('report.html'), width: 920, ready: 'h1', from: 'header', to: '.chart' },
};

await Promise.all(Object.entries(pictures).flatMap(([name, picture]) => ['light', 'dark'].map(async scheme => {
  const context = await browser.newContext({ viewport: { width: picture.width, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme });
  // The overview page is dark by its own switch, a report by the setting of the computer.
  if (scheme === 'dark') await context.addInitScript(() => { try { localStorage.setItem('cc-insights-theme', 'dark'); } catch { /* A page without storage. */ } });
  const page = await context.newPage();
  page.on('pageerror', error => { throw error; });
  await page.goto(picture.url);
  await page.locator(picture.ready).first().waitFor();
  if (picture.open) {
    // The newest day is open from the start. A day's table is made when it is opened, so each other day is opened to
    // look for the word, and closed again without it.
    for (const day of (await page.locator('#changes details').all()).slice(1)) {
      await day.locator('summary').click();
      await day.locator('.change-detail').waitFor();
      if ((await day.innerText()).includes(picture.open)) break;
      await day.locator('summary').click();
    }
    await page.mouse.move(0, 0);
  }
  await page.waitForFunction(() => document.getAnimations().every(item => item.playState !== 'running'));
  await page.evaluate(numbers => {
    for (const [index, [selector, side]] of numbers.entries()) {
      const part = document.querySelector(selector), text = document.createRange(), size = 24, label = document.createElement('b');
      text.selectNodeContents(part);
      const box = (part.matches('select') ? part : text).getBoundingClientRect();
      label.textContent = index + 1;
      label.style.cssText = `position:absolute;z-index:9;left:${(side === 'after' ? box.right + 10 : box.left - size - 10) + scrollX}px;top:${(box.top + box.bottom - size) / 2 + scrollY}px;width:${size}px;border-radius:50%;background:var(--foreground);color:var(--card);font:600 14px/${size}px system-ui;text-align:center`;
      document.body.append(label);
    }
  }, picture.numbers ?? []);
  // Less room where another card stands close.
  const { head = 28, foot: below = 28 } = picture;
  const [top, foot] = await page.evaluate(([from, to]) => [document.querySelector(from).getBoundingClientRect().top + scrollY, document.querySelector(to).getBoundingClientRect().bottom + scrollY], [picture.from, picture.to]);
  const y = Math.max(0, Math.floor(top) - head), shot = await page.screenshot({ fullPage: true, clip: { x: 0, y, width: picture.width, height: Math.ceil(foot) + below - y } });
  // A hairline and round corners, so that the picture stands apart from the page it is shown on.
  await page.goto('about:blank');
  await page.setContent(`<body style="margin:0;background:none"><img id="framed" style="display:block;box-sizing:border-box;width:${picture.width}px;border-radius:12px;border:1px solid ${scheme === 'dark' ? '#3d444d' : '#d1d9e0'}" src="data:image/png;base64,${shot.toString('base64')}">`);
  await page.waitForFunction(() => document.querySelector('#framed').complete);
  const framed = await page.locator('#framed').screenshot({ omitBackground: true });
  // WebP, about a quarter of the size: everyone who installs the plugin gets these files.
  const small = await page.evaluate(async png => {
    const image = new Image();
    image.src = `data:image/png;base64,${png}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
    return canvas.toDataURL('image/webp', 0.9).split(',')[1];
  }, framed.toString('base64'));
  const file = Buffer.from(small, 'base64');
  writeFileSync(join(out, `${name}-${scheme}.webp`), file);
  console.log(`${name}-${scheme}.webp  ${Math.round(file.length / 1024)} KB`);
  await context.close();
})));
await browser.close();
