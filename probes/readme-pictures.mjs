// Takes the pictures of the README and the docs from the invented history that readme-history.mts writes. They are light
// for every reader, as the page itself is when it opens.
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

const view = file => pathToFileURL(join(history, file)).href, compared = choices => `${view('page.html')}#model=claude-opus-5-5&measure=reasoning&${choices}`;
const update = compared('by=periods&split=since-45&level=xhigh'), card = '[aria-label=Comparison]';
// Each picture runs from the top of one element to the foot of another, at the width a README shows it. `numbers` puts
// 1, 2, 3 beside parts of the page, in the order of the list under the picture: after the element's text, or before it.
const pictures = {
  result: { url: update, width: 1000, from: '.page-header', to: card, foot: 14 },
  guide: {
    url: compared('by=levels'), width: 920, from: '.page-header', to: card, foot: 14,
    numbers: [['fieldset[aria-labelledby=by-name]', 'after'], ['#range', 'before'], ['#verdict', 'after'], ['#legend .chips > :last-child', 'after'], ['#compare-head .key', 'after'], ['#compare-head .column', 'before']],
  },
  dates: { url: update, width: 920, from: '#when-section', to: '#when-section', head: 14, foot: 14 },
  experiments: { url: compared('by=experiments&range=30&level=xhigh'), width: 920, from: '#toolbar', to: card, head: 20, foot: 14 },
  // The same update in one project, where only sessions before it have the experiment ID.
  differences: { url: `${update}&project=${encodeURIComponent('C:/work/web-shop')}`, width: 920, from: card, to: '#caution', head: 14, foot: 20 },
  measures: { url: update, width: 920, from: '#table-section', to: '.measures tbody:nth-of-type(4)', head: 14, foot: 14 },
  compare: { url: update, width: 920, from: '.page-header', to: '#when-section', foot: 14 },
  changes: { url: compared('by=periods&split=since-20&level=xhigh'), width: 920, from: 'section:has(#changes)', to: 'section:has(#changes)', head: 14, foot: 14, open: 'tickets' },
  report: { url: view('report.html'), width: 920, ready: 'h1', from: 'header', to: '.chart' },
};

await Promise.all(Object.entries(pictures).map(async ([name, picture]) => {
  // A report follows the setting of the computer.
  const context = await browser.newContext({ viewport: { width: picture.width, height: 900 }, deviceScaleFactor: 2, colorScheme: 'light' });
  const page = await context.newPage();
  page.on('pageerror', error => { throw error; });
  await page.goto(picture.url);
  await page.locator(picture.ready ?? '#facts dt').first().waitFor();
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
  await page.setContent(`<body style="margin:0;background:none"><img id="framed" style="display:block;box-sizing:border-box;width:${picture.width}px;border-radius:12px;border:1px solid #d1d9e0" src="data:image/png;base64,${shot.toString('base64')}">`);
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
  writeFileSync(join(out, `${name}.webp`), file);
  console.log(`${name}.webp  ${Math.round(file.length / 1024)} KB`);
  await context.close();
}));
await browser.close();
