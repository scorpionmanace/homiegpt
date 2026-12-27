import { AxeBuilder } from '@axe-core/playwright';
import { readdirSync, statSync } from 'node:fs';
import { expect, test, type FrameLocator, type Page } from '@playwright/test';

const open = async (page: Page, search: string) => {
  await page.goto('/');
  await page.getByRole('button', { name: search }).click();
  await expect(page.getByRole('status')).toHaveText(`Showing: ${search}`);
  return page.frameLocator('iframe[title="Homes"]');
};
const details = (app: FrameLocator, home: string | RegExp) => app.getByRole('button', { name: home }).first().click();
const context = (page: Page) => page.locator('#context');

test('shows homes with evidence for every need', async ({ page }) => {
  const app = await open(page, 'Buy in San Jose');
  await expect(app.getByRole('heading', { name: 'Homes for sale in San Jose, CA' })).toBeVisible();
  const cards = app.locator('.card');
  await expect(cards).toHaveCount(5);
  const first = cards.first();
  await expect(first).toContainText('Under $1.6M');
  await expect(first).toContainText(/\d+ min/);
  await expect(first).not.toContainText("minutes' drive");
  await details(app, /^Details/);
  await expect(first).toContainText(/minutes' drive to Palo Alto, CA, without traffic/);
  await expect(first.getByRole('img', { name: 'Unknown' }).first()).toBeAttached();
  await expect(first).toContainText('Which way do the main rooms face?');
});

test('never shows a home that misses a must-have', async ({ page }) => {
  const app = await open(page, 'Buy in San Jose');
  await expect(app.locator('.card')).toHaveCount(5);
  await expect(app.locator('.card section', { hasText: 'Must-haves' }).getByRole('img', { name: 'Missed' })).toHaveCount(0);
});

test('labels sample data', async ({ page }) => {
  const app = await open(page, 'Rent in Austin');
  await expect(app.getByText('These homes are invented and not for sale.')).toBeVisible();
  await expect(app.locator('.price').first()).toContainText('a month');
});

test('compares picked homes and goes back with the picks kept', async ({ page }) => {
  const app = await open(page, 'Buy in San Jose');
  const compare = app.getByRole('button', { name: 'Compare' });
  await expect(compare).toBeDisabled();
  await app.getByRole('checkbox', { name: 'Compare' }).nth(0).check();
  await app.getByRole('checkbox', { name: 'Compare' }).nth(1).check();
  await compare.click();
  const table = app.getByRole('table');
  await expect(table.getByRole('columnheader')).toHaveCount(3);
  await expect(table.getByRole('rowheader')).toHaveCount(7);
  await app.getByRole('button', { name: 'See all homes' }).click();
  await expect(app.getByRole('checkbox', { name: 'Compare', checked: true })).toHaveCount(2);
});

test('stops at four homes', async ({ page }) => {
  const app = await open(page, 'Buy in San Jose');
  const boxes = app.getByRole('checkbox', { name: 'Compare' });
  for (let i = 0; i < 4; i++) await boxes.nth(i).check();
  await expect(boxes.nth(4)).toBeDisabled();
});

test('tells the assistant which homes are picked', async ({ page }) => {
  const app = await open(page, 'Buy in San Jose');
  const box = app.getByRole('checkbox', { name: 'Compare' }).first();
  await box.check();
  await expect(context(page)).toContainText(/The user selected these homes from search s_\w+: #1 .+\(id: sample-ca-sale-\d+\)/);
  await box.uncheck();
  await expect(context(page)).toContainText('no homes selected');
});

test('explains when nothing fits, in the cards and in the text', async ({ page }) => {
  const app = await open(page, 'Nothing fits');
  await expect(app.getByText('No homes to show.')).toBeVisible();
  await expect(page.locator('#text')).toContainText('The must-have excluding the most homes is "Under $1,000"');
});

test('fits the screen without sideways page scroll', async ({ page }) => {
  const app = await open(page, 'Buy in San Jose');
  await expect(app.locator('.card')).toHaveCount(5);
  const overflow = await app.locator('html').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('checks homes found elsewhere, and keeps claims apart from facts', async ({ page }) => {
  const app = await open(page, 'Check homes I found');
  const cards = app.locator('.card');
  await expect(cards).toHaveCount(2);
  await expect(cards.first()).toContainText('303 Sample St');
  await expect(cards.first().getByRole('img', { name: 'Claimed, not confirmed' })).toBeAttached();
  await expect(cards.first()).toContainText('Listing says');
  await details(app, 'Details: 303 Sample St');
  await expect(cards.first()).toContainText('The listing says: “oversized windows in every room”');
  await expect(cards.first()).toContainText('1 claimed');
  await expect(cards.last().getByRole('img', { name: 'Missed' }).first()).toBeAttached();
  await expect(app.getByText('Couldn\'t find "1 Missing Rd')).toBeVisible();
  await expect(app.getByText('Availability is not confirmed')).toBeVisible();
});

test('a comparison shown first still leads to the cards', async ({ page }) => {
  const app = await open(page, 'Compare at once');
  await expect(app.getByRole('table')).toBeVisible();
  await expect(app.locator('.cards')).toBeHidden();
  await app.getByRole('button', { name: 'See all homes' }).click();
  await expect(app.getByRole('table')).toBeHidden();
  await expect(app.locator('.card')).toHaveCount(2);
  await expect(app.getByRole('checkbox', { name: 'Compare' }).first()).toBeEnabled();
});

test('comparison and cards link to the real listing', async ({ page }) => {
  // The demo's homes are invented and have no links, so present them as real ones here.
  await page.route('**/mcp', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replaceAll('"sample":true', '"sample":false');
    await route.fulfill({ response, body });
  });
  await page.context().route('https://example.com/**', (route) => route.fulfill({ body: 'listing' }));
  const app = await open(page, 'Compare at once');
  const popup = page.waitForEvent('popup');
  await app.getByRole('table').getByRole('button', { name: 'Listing: 303 Sample St' }).click();
  expect((await popup).url()).toBe('https://example.com/303');
  await app.getByRole('button', { name: 'See all homes' }).click();
  await expect(app.locator('.card').first().getByRole('button', { name: /^Listing/ })).toBeVisible();
});

test('opens the evidence in the comparison too', async ({ page }) => {
  const app = await open(page, 'Compare at once');
  await expect(app.getByRole('table')).not.toContainText("minutes' drive");
  await details(app, 'Details: comparison');
  await expect(app.getByRole('table')).toContainText("minutes' drive");
});

test('has no accessibility problems, closed or open', async ({ page }) => {
  const app = await open(page, 'Buy in San Jose');
  await expect(app.locator('.card')).toHaveCount(5);
  const scan = async () => (await new AxeBuilder({ page }).include('iframe[title="Homes"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0]!.html}`);
  expect(await scan()).toEqual([]);
  await details(app, /^Details/);
  expect(await scan()).toEqual([]);
  for (const i of [0, 1]) await app.getByRole('checkbox', { name: 'Compare' }).nth(i).check();
  await app.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(app.getByRole('table')).toBeVisible();
  expect(await scan()).toEqual([]);
});

test('ranks the cards, and re-ranks them by the need that matters most', async ({ page }) => {
  const app = await open(page, 'Buy in San Jose');
  const minutes = async () => (await app.locator('.card').allTextContents()).map((t) => Number(/(\d+) min(?!utes)/.exec(t)![1]));
  await expect(app.locator('.rank b')).toHaveText(['#1', '#2', '#3', '#4', '#5']);
  await expect(app.getByText('Best fit')).toHaveCount(1);
  await app.locator('.cards').evaluate((el) => el.scrollTo({ left: 400, behavior: 'instant' }));
  await app.getByRole('button', { name: '35 minutes to Palo Alto' }).click();
  expect(await app.locator('.cards').evaluate((el) => el.scrollLeft)).toBe(0);
  await expect(app.getByText('Best fit')).toHaveCount(0);
  const byCommute = await minutes();
  expect(byCommute).toEqual([...byCommute].sort((a, b) => a - b));
  await expect(app.locator('.rank b')).toHaveText(['#1', '#2', '#3', '#4', '#5']);
  await expect(context(page)).toContainText(/re-ranked search s_\w+ by "35 minutes to Palo Alto".+#1 .+#5 /);

  // The comparison keeps the order on screen, whatever order the homes were picked in.
  await app.getByRole('checkbox', { name: 'Compare' }).nth(3).check();
  await app.getByRole('checkbox', { name: 'Compare' }).nth(0).check();
  await app.getByRole('button', { name: 'Compare' }).click();
  await expect(app.getByRole('table').locator('.rank b')).toHaveText(['#1', '#4']);
  await app.getByRole('button', { name: 'See all homes' }).click();
  await app.getByRole('button', { name: 'Overall fit' }).click();
  await expect(context(page)).not.toContainText('re-ranked');
});

test('asks the assistant for questions about a home', async ({ page }) => {
  const app = await open(page, 'Check homes I found');
  await app.getByRole('button', { name: 'Questions to ask about 303 Sample St' }).click();
  await expect(context(page)).toHaveText('Sent to the chat: What should I ask the agent about 303 Sample St? I still need answers on "Lots of natural light".');
});

test("doesn't oversell homes when nothing could be checked", async ({ page }) => {
  const app = await open(page, 'Only unknowns');
  await expect(app.locator('.card')).toHaveCount(2);
  await expect(app.locator('.card').first()).toContainText('Nothing confirmed yet');
  await expect(app.getByText('Best fit')).toHaveCount(0);
  await expect(app.getByRole('group', { name: 'Rank by' })).toHaveCount(0);
  // Only real buttons may read like actions.
  await expect(app.getByText('Ask agent')).toHaveCount(0);
});

test('compares even when the server has lost the search', async ({ page }) => {
  const app = await open(page, 'Buy in San Jose');
  await expect(app.locator('.card')).toHaveCount(5);
  await page.route('**/mcp', (route) => route.abort());
  for (const i of [0, 1]) await app.getByRole('checkbox', { name: 'Compare' }).nth(i).check();
  await app.getByRole('button', { name: 'Compare', exact: true }).click();
  await expect(app.getByRole('table').locator('.rank b')).toHaveText(['#1', '#2']);
});

test('keeps keyboard focus where the user is', async ({ page }) => {
  const app = await open(page, 'Buy in San Jose');
  for (const i of [0, 1]) await app.getByRole('checkbox', { name: 'Compare' }).nth(i).check();
  await app.getByRole('button', { name: 'Compare', exact: true }).press('Enter');
  await expect(app.getByRole('region', { name: 'Comparison of 2 homes' })).toBeFocused();
  await app.getByRole('button', { name: 'See all homes' }).press('Enter');
  await expect(app.getByRole('button', { name: 'Compare', exact: true })).toBeFocused();
});

test('has somewhere to put focus when nothing is picked, and takes none on load', async ({ page }) => {
  const app = await open(page, 'Compare at once');
  await expect(app.getByRole('table')).toBeVisible();
  await expect(app.getByRole('region')).not.toBeFocused();
  await app.getByRole('button', { name: 'See all homes' }).press('Enter');
  await expect(app.getByRole('heading', { level: 1 })).toBeFocused();
});

test('tells screen readers about a new order, and which home a checkbox is for', async ({ page }) => {
  const app = await open(page, 'Check homes I found');
  await app.getByRole('button', { name: '35 minutes to Palo Alto' }).click();
  await expect(app.getByRole('status')).toHaveText(/^Ranked by 35 minutes to Palo Alto\. First is \d+ .+\.$/);
  await expect(app.getByRole('checkbox', { name: 'Compare 303 Sample St' })).toBeVisible();
});

test('shows the selected ranking in high contrast mode', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  const app = await open(page, 'Buy in San Jose');
  const look = (name: string) => app.getByRole('button', { name, exact: true }).evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect(app.getByRole('button', { name: 'Overall fit' })).toBeVisible();
  expect(await look('Overall fit')).not.toBe(await look('Under $1.6M'));
});

test('keeps values clear of their status when text is twice the size', async ({ page }) => {
  const app = await open(page, 'Buy in San Jose');
  await expect(app.locator('.card')).toHaveCount(5);
  await app.locator('html').evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>('body *')];
    const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
    all.forEach((el, i) => (el.style.fontSize = `${sizes[i]! * 2}px`));
  });
  const overlaps = await app.locator('.checks li').evaluateAll((rows) =>
    rows.filter((row) => {
      const [value, status, card] = [row.querySelector('.short')!, row.querySelector('.icon')!, row.closest('.card')!].map((el) => el.getBoundingClientRect());
      const crossing = value!.right > status!.left + 1 && value!.left < status!.right && value!.bottom > status!.top && value!.top < status!.bottom;
      return crossing || value!.right > card!.right;
    }).length,
  );
  expect(overlaps).toBe(0);
});

test('credits OpenStreetMap on real homes only', async ({ page }) => {
  await open(page, 'Check homes I found').then((app) => expect(app.getByText('OpenStreetMap contributors')).toHaveCount(0));
  await page.route('**/mcp', async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replaceAll('"sample":true', '"sample":false').replaceAll('"source":"Sample', '"source":"OpenStreetMap, sample');
    await route.fulfill({ response, body });
  });
  await page.context().route('https://www.openstreetmap.org/**', (route) => route.fulfill({ body: 'osm' }));
  const app = await open(page, 'Check homes I found');
  const popup = page.waitForEvent('popup');
  await app.getByRole('button', { name: 'OpenStreetMap contributors' }).click();
  expect((await popup).url()).toBe('https://www.openstreetmap.org/copyright');
  await expect(app.getByRole('button', { name: 'Report a map error' })).toBeVisible();
});

test('ships small, single files', () => {
  // The assistant loads the cards into every chat that shows them. If this fails, look for a new library before raising it.
  expect(statSync('dist/ui/index.html').size).toBeLessThan(500_000);
  expect(readdirSync('dist/server').sort()).toEqual(['cli.js', 'licenses.md']);
});
