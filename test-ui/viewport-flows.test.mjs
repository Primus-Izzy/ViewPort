// Browser test of ViewPort's main flows in a 300 px sidebar: create a shared view (with a confirmation
// and a restricted column list), see it in the list with hostile text escaped, sync it, revoke access,
// delete it, switch auto-sync on and off and save a distribution schedule.
//
// Requires Playwright with Chromium: npx playwright install chromium
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';
import { loadPlaywright, bridgeScript } from '../tools/ui-harness.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const pw = loadPlaywright();

/** Open an rt.state.ui entry in Chromium with google.script.run wired to the mock runtime. */
async function openUi(browser, rt, ui, viewport, dialogs) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', e => errors.push(`page error: ${e.message}`));
  page.on('console', m => m.type() === 'error' && errors.push(`console.error: ${m.text()}`));
  page.on('dialog', d => {
    dialogs.push(d.message());
    d.accept();
  });
  await page.exposeBinding('__gasCall', async (_source, name, argsJson) => {
    try {
      const value = rt.callFromClient(name, ...JSON.parse(argsJson));
      for (const p of rt.state.clientProblems.splice(0)) errors.push(`unsendable: ${p.problems.join('; ')}`);
      return JSON.stringify({ ok: true, value: value === undefined ? null : value });
    } catch (e) {
      return JSON.stringify({ ok: false, error: e.message });
    }
  });
  await page.exposeBinding('__gasHost', async () => {});
  const bridge = `<script>${bridgeScript(rt.functionNames().filter(n => !n.endsWith('_')))}</script>`;
  await page.setContent(ui.html.replace(/<head[^>]*>/i, m => m + bridge), { waitUntil: 'load' });
  return { page, errors };
}

test('create, list, sync, revoke and delete a view and set up the schedules in the browser', { skip: !pw && 'playwright is not installed', timeout: 180000 }, async () => {
  const rt = createAddonRuntime(SRC, {
    spreadsheet: {
      name: 'Master',
      sheets: { Tasks: [['Task', 'Owner', 'Secret'], ['Write docs', 'ana@example.com', 's1'], ['Fix bug', 'ben@example.com', 's2'], ['Ship', 'ana@example.com', 's3']] },
    },
    timeZone: 'America/New_York',
  });
  rt.open('FULL');
  rt.call('showSidebar');
  const browser = await pw.chromium.launch();
  const dialogs = [];
  try {
    const { page, errors } = await openUi(browser, rt, rt.lastUi(), { width: 300, height: 1000 }, dialogs);
    await page.waitForFunction(() => /Total Views/.test(document.querySelector('#system-status').textContent));
    await page.waitForFunction(() => /No sync activity/.test(document.querySelector('#recent-activity').textContent));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'no horizontal scrolling at 300 px');

    // Create a view for ana, restricted to two columns and shared view-only.
    await page.click('.tab[data-tab="create"]');
    await page.waitForFunction(() => document.querySelectorAll('#source-sheet option').length > 1);
    await page.selectOption('#source-sheet', 'Tasks');
    await page.waitForFunction(() => document.querySelectorAll('#view-columns option').length === 3);
    await page.fill('#view-name', "<img src=x onerror=alert(1)> Ana's tasks");
    await page.selectOption('#filter-column', 'Owner');
    await page.fill('#filter-value', 'ana@example.com');
    await page.selectOption('#view-columns', ['Task', 'Owner']);
    await page.fill('#shared-with', 'ana@example.com');
    assert.equal(await page.inputValue('#access-level'), 'view');
    await page.click('#view-form button[type=submit]');
    await page.waitForFunction(() => /Smart view created/.test(document.querySelector('#create-message').textContent));
    assert.match(dialogs[0], /Share this filtered data with ana@example\.com/);
    assert.match(dialogs[0], /view only/);
    assert.match(await page.textContent('#create-message'), /Rows copied:\s*2/);
    assert.match(await page.textContent('#create-message'), /Task, Owner/);
    assert.equal(rt.state.sharing.length, 1);

    // The list shows the view with its name as text, never as markup.
    await page.click('.tab[data-tab="manage"]');
    await page.waitForFunction(() => document.querySelectorAll('#views-list .view-item h4').length === 1);
    assert.equal(await page.locator('#views-list img').count(), 0);
    assert.match(await page.textContent('#views-list h4'), /<img src=x onerror=alert\(1\)> Ana's tasks/);

    // Sync: new master data reaches the view.
    rt.eval("SpreadsheetApp.getActive().getSheetByName('Tasks').appendRow(['Review', 'ana@example.com', 's4'])");
    await page.click('[data-action="sync"]');
    await page.waitForFunction(() => /3 records updated/.test(document.querySelector('#manage-message').textContent));

    // Revoke access, then delete.
    await page.click('[data-action="revoke"]');
    await page.waitForFunction(() => /Access removed for ana@example\.com/.test(document.querySelector('#manage-message').textContent));
    assert.equal(await page.locator('[data-action="revoke"]').count(), 0, 'nothing left to revoke');
    await page.click('[data-action="delete"]');
    await page.waitForFunction(() => /moved to trash/.test(document.querySelector('#manage-message').textContent));
    await page.waitForFunction(() => /No smart views found/.test(document.querySelector('#views-list').textContent));

    // Settings: auto-sync on and off, and a distribution schedule.
    await page.click('.tab[data-tab="settings"]');
    await page.waitForFunction(() => /Auto-sync is disabled/.test(document.querySelector('#sync-status-text').textContent));
    await page.click('#toggle-sync-btn');
    await page.waitForFunction(() => /Auto-sync is enabled/.test(document.querySelector('#sync-status-text').textContent));
    assert.equal(rt.state.triggers.length, 1);
    await page.click('#toggle-sync-btn');
    await page.waitForFunction(() => /Auto-sync is disabled/.test(document.querySelector('#sync-status-text').textContent));
    assert.equal(rt.state.triggers.length, 0);

    await page.selectOption('#distribution-enabled', 'yes');
    await page.selectOption('#distribution-frequency', 'daily');
    await page.selectOption('#distribution-hour', '9');
    await page.click('text=Save Distribution Schedule');
    await page.waitForFunction(() => /9:00 \(America\/New_York/.test(document.querySelector('#distribution-message').textContent));
    assert.equal(rt.state.triggers.length, 1);
    await page.click('text=Distribute Now');
    await page.waitForFunction(() => /nothing to email/.test(document.querySelector('#distribution-message').textContent));
    assert.equal(rt.state.emails.length, 0);

    // Dashboard: Sync All reports in its own message area.
    await page.click('.tab[data-tab="dashboard"]');
    await page.click('text=Sync All Views Now');
    await page.waitForFunction(() => /Synced 0 of 0/.test(document.querySelector('#dashboard-message').textContent));
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
