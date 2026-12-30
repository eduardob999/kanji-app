/**
 * Drives a typed round and checks what the keyboard does in it.
 *
 * `npm run ui` measures layout. This checks behaviour that only shows with a
 * focused field: Enter marks and then goes on, the field never loses the focus
 * (which is what closes a phone's keyboard), and an answer typed in the wrong
 * mode is held back rather than marked. Starts and stops its own server.
 */
import { homedir } from 'node:os';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = process.env.UI_OUT ? resolve(process.env.UI_OUT) : null;
if (OUT) mkdirSync(OUT, { recursive: true });

function chrome() {
  if (process.env.CHROME) return { executablePath: process.env.CHROME };
  const base = resolve(homedir(), '.cache/ms-playwright');
  if (!existsSync(base)) return {};
  for (const dir of readdirSync(base).filter((d) => d.startsWith('chromium-')).sort().reverse()) {
    for (const sub of ['chrome-linux64', 'chrome-linux']) {
      const path = resolve(base, dir, sub, 'chrome');
      if (existsSync(path)) return { executablePath: path };
    }
  }
  return {};
}

const readings = new Map();
for (const file of readdirSync(resolve(ROOT, 'public/decks')).filter((f) => f.startsWith('vocab-'))) {
  for (const item of JSON.parse(readFileSync(resolve(ROOT, 'public/decks', file), 'utf8')).items) {
    readings.set(`${item.word}|${item.meaning.replace(/,(?=\S)/g, ', ')}`, item.reading);
  }
}

const server = await createServer({ root: ROOT, server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const base = server.resolvedUrls.local[0];
const browser = await chromium.launch({ ...chrome(), args: ['--no-sandbox', '--disable-gpu'] });
let failed = 0;
const check = (name, ok) => {
  if (!ok) failed += 1;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${name}`);
};

try {
  for (const [width, height] of [[390, 844], [390, 420], [1440, 900]]) {
    for (const colorScheme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width, height: Math.max(height, 844) }, colorScheme });
      const at = `${width}x${height} ${colorScheme}`;
      const errors = [];
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
      page.on('pageerror', (e) => errors.push(String(e)));
      const shot = (name) => OUT && page.screenshot({ path: resolve(OUT, `${name}-${width}x${height}-${colorScheme}.png`) });
      const focused = () => page.evaluate(() => document.activeElement?.matches('.textinput--answer') ?? false);
      const tally = async () => (await page.locator('.quiz > .card__header .pill').last().textContent()).trim();
      const answer = async () => {
        const word = (await page.textContent('.quiz__surface')).trim();
        const meaning = (await page.textContent('.quiz__prompt .quiz__gloss')).trim();
        const found = readings.get(`${word}|${meaning}`);
        if (!found) throw new Error(`no reading for ${word}`);
        return found;
      };

      await page.goto(`${base}#/preview/reading`);
      await page.waitForSelector('.textinput--answer');
      // A phone's keyboard shrinks the window under a focused field.
      if (height < 844) await page.setViewportSize({ width, height });
      await page.keyboard.type('maigetsu');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.quiz__held');
      check(`${at}: letters are held back, unmarked`, (await tally()) === '0✓ 0✗' && (await focused()));
      await shot('held');

      await page.keyboard.insertText(await answer());
      check(`${at}: typing replaces what was held`, (await page.inputValue('.textinput--answer')) === (await answer()));
      await page.keyboard.press('Enter');
      await page.waitForSelector('.verdict--hit');
      check(`${at}: right answer marked, focus kept`, (await tally()) === '1✓ 0✗' && (await focused()));
      await shot('right');

      await page.keyboard.insertText('あ');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.verdict', { state: 'detached' });
      check(`${at}: Enter goes on, to an empty field`, (await page.inputValue('.textinput--answer')) === '' && (await focused()));

      await page.keyboard.insertText('まちがい');
      await page.click('.quiz__actions .button--primary');
      await page.waitForSelector('.verdict--wrong');
      check(`${at}: Check keeps the focus, for the copy`, (await tally()) === '1✓ 1✗' && (await focused()));
      await shot('wrong');
      await page.keyboard.insertText((await page.textContent('.verdict')).split(' / ')[0].trim());
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('.quiz__dock .button--primary')?.textContent === 'Next');
      check(`${at}: copied, focus kept`, await focused());
      await page.click('.quiz__dock .button--primary');
      check(`${at}: Next keeps the focus`, (await page.textContent('.quiz .pill')).trim().startsWith('3') && (await focused()));
      check(`${at}: no sideways scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      check(`${at}: no console errors${errors.length ? `: ${errors[0]}` : ''}`, errors.length === 0);
      await page.close();
    }
  }
} catch (error) {
  failed += 1;
  console.error(error);
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
