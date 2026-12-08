// Unit tests for ViewPort, run against the mock Apps Script runtime (tools/gas-mock).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createAddonRuntime } from '../tools/gas-mock/index.mjs';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const plain = value => JSON.parse(JSON.stringify(value));

const TASKS = [
  ['Task', 'Owner', 'Cost', 'Due', 'Secret'],
  ['Write docs', 'ana@example.com', 0, new Date('2024-05-01T12:00:00Z'), 's1'],
  ['Fix bug', 'ben@example.com', 5, new Date('2024-06-01T12:00:00Z'), 's2'],
  ['placeholder', 'ana@example.com', 12, '', 'x'],
];

function runtime(sheets = { Tasks: TASKS }, options = {}) {
  const rt = createAddonRuntime(SRC, { spreadsheet: { name: 'Master', sheets }, timeZone: 'America/New_York', ...options });
  rt.open('FULL');
  if (sheets.Tasks === TASKS) {
    // Text that looks like a formula (entered with a leading apostrophe).
    rt.spreadsheet.getRange('Tasks!A4').setValue('\'=HYPERLINK("http://evil.example")');
    rt.spreadsheet.getRange('Tasks!E4').setValue("'=1+1");
  }
  return rt;
}

/** Replace the contents of the Tasks sheet. */
function replaceTasks(rt, rows) {
  rt.eval("SpreadsheetApp.getActive().getSheetByName('Tasks').clear()");
  rt.setValues('Tasks', rows);
}

const baseView = (extra = {}) => ({
  viewName: 'Ana tasks', sourceSheet: 'Tasks', filterColumn: 'Owner', filterType: 'equals', filterValue: 'ana@example.com', ...extra,
});

/** Values of a spreadsheet created by the add-on (not the master). */
const otherValues = (rt, id, sheetIndex = 0) => plain(rt.eval(`SpreadsheetApp.openById('${id}').getSheets()[${sheetIndex}].getDataRange().getValues()`));
const noteOf = (rt, id) => rt.eval(`SpreadsheetApp.openById('${id}').getSheets()[0].getRange(1, 1).getNote()`);
const configRows = rt => rt.values('_ViewPort_Config');

test('setup creates three hidden sheets and running it again keeps views and logs', () => {
  const rt = runtime();
  assert.equal(rt.call('setupSmartViews').success, true);
  assert.deepEqual(rt.sheetNames(), ['Tasks', '_ViewPort_Config', '_ViewPort_SyncLog', '_ViewPort_UserAccess']);
  assert.equal(rt.spreadsheet.getSheetByName('_ViewPort_Config').isSheetHidden(), true);
  assert.equal(rt.spreadsheet.getActiveSheet().getName(), 'Tasks', 'the user stays on their sheet');
  assert.equal(configRows(rt)[0].length, 13);

  const created = plain(rt.call('createSmartView', baseView()));
  assert.equal(created.success, true);
  rt.call('setupSmartViews');
  assert.equal(configRows(rt).length, 2, 'the view is still there after a second setup');
  assert.equal(rt.values('_ViewPort_SyncLog').length, 2);
});

test('setup never overwrites a sheet it did not create', () => {
  const rt = runtime({ Tasks: TASKS, _ViewPort_Config: [['my own data', 'is here'], ['keep', 'me']] });
  const result = plain(rt.call('setupSmartViews'));
  assert.equal(result.success, false);
  assert.match(result.error, /did not create/);
  assert.deepEqual(rt.values('_ViewPort_Config'), [['my own data', 'is here'], ['keep', 'me']]);
  assert.equal(plain(rt.call('createSmartView', baseView())).success, false);
  assert.deepEqual(rt.values('_ViewPort_Config'), [['my own data', 'is here'], ['keep', 'me']]);
});

test('creating a view copies only the matching rows and chosen columns, as text, with an ownership note', () => {
  const rt = runtime();
  const result = rt.callFromClient('createSmartView', baseView({ viewName: '=SUM(1)', columns: ['Task', 'Cost'], notes: '+note' }));

  assert.notEqual(result, null, JSON.stringify(rt.state.clientProblems));
  assert.equal(result.success, true);
  assert.equal(result.recordsShared, 2);
  assert.equal(result.columnsHidden, 3);
  assert.equal(rt.state.created.length, 1);
  const id = rt.state.created[0].id;
  const values = otherValues(rt, id);
  assert.deepEqual(values[0], ['Task', 'Cost']);
  assert.deepEqual(values.slice(1), [['Write docs', 0], ['=HYPERLINK("http://evil.example")', 12]]);
  assert.equal(rt.eval(`SpreadsheetApp.openById('${id}').getSheets()[0].getRange('A3').getFormula()`), '', 'copied text is not a formula');
  assert.match(noteOf(rt, id), /^ViewPort view VIEW-/);
  const row = configRows(rt)[1];
  assert.equal(row[1], '=SUM(1)', 'the view name is stored as text');
  assert.equal(rt.formulas('_ViewPort_Config').flat().filter(Boolean).length, 0);
  assert.equal(row[8], 'Active');
  assert.equal(row[12], '["Task","Cost"]');
  assert.equal(rt.state.sharing.length, 0, 'no email means no sharing');
});

test('every filter type works, including zero, dates and numeric headers', () => {
  const rt = runtime({ Data: [['Name', 2024, 'When'], ['alpha', 0, new Date('2024-03-05T12:00:00Z')], ['beta', 7, new Date('2024-04-05T12:00:00Z')], ['alpine', 10, '']] });
  const count = (filterColumn, filterType, filterValue) => {
    const r = plain(rt.call('createSmartView', { viewName: 'v', sourceSheet: 'Data', filterColumn, filterType, filterValue }));
    assert.equal(r.success, true, r.error);
    return r.recordsShared;
  };
  assert.equal(count('Name', 'starts_with', 'al'), 2);
  assert.equal(count('Name', 'ends_with', 'A'), 2);
  assert.equal(count('Name', 'contains', 'lp'), 2);
  assert.equal(count('Name', 'not_equals', 'beta'), 2);
  assert.equal(count('2024', 'equals', '0'), 1, 'a zero cell matches 0');
  assert.equal(count('2024', 'greater_than', '5'), 2);
  assert.equal(count('2024', 'less_than', '5'), 1);
  assert.equal(count('When', 'starts_with', '2024-03'), 1, 'dates are compared as yyyy-MM-dd');
});

test('invalid input is refused before any spreadsheet is created', () => {
  const rt = runtime();
  const attempt = extra => plain(rt.call('createSmartView', baseView(extra)));
  assert.match(attempt({ filterColumn: 'Nope' }).error, /Filter column not found/);
  assert.match(attempt({ columns: ['Nope'] }).error, /None of the chosen columns/);
  assert.match(attempt({ viewName: '  ' }).error, /name/);
  assert.match(attempt({ sourceSheet: 'Missing' }).error, /Source sheet not found/);
  assert.match(attempt({ sourceSheet: '_ViewPort_Config' }).error, /Source sheet not found/);
  assert.match(attempt({ filterType: 'greater_than', filterValue: 'abc' }).error, /number/);
  assert.match(attempt({ filterType: 'bogus' }).error, /filter type/);
  assert.equal(rt.state.created.length, 0, 'no stray spreadsheets');
  assert.equal(plain(rt.call('createSmartView', baseView({ sourceSheet: 'Tasks' }))).success, true);
});

test('sharing needs an explicit confirmation, defaults to view only and honors the chosen level', () => {
  const rt = runtime();
  assert.match(plain(rt.call('createSmartView', baseView({ sharedWith: 'ana@example.com' }))).error, /not confirmed/);
  assert.match(plain(rt.call('createSmartView', baseView({ sharedWith: 'a@b.c, d@e.f', shareConfirmed: true }))).error, /single valid email/);
  assert.equal(rt.state.created.length, 0);

  assert.equal(plain(rt.call('createSmartView', baseView({ sharedWith: 'ana@example.com', shareConfirmed: true }))).accessLevel, 'view');
  rt.call('createSmartView', baseView({ viewName: 'c', sharedWith: 'ben@example.com', accessLevel: 'comment', shareConfirmed: true }));
  rt.call('createSmartView', baseView({ viewName: 'e', sharedWith: 'cy@example.com', accessLevel: 'edit', shareConfirmed: true }));
  // (The mock records viewers and editors but not commenters, so the comment level is checked in the access sheet.)
  assert.deepEqual(rt.state.sharing.map(s => s.role).filter(role => role !== 'commenter'), ['viewer', 'editor']);
  assert.deepEqual(rt.values('_ViewPort_UserAccess').slice(1).map(r => r[2]), ['view', 'comment', 'edit']);
});

test('view lists, status and activity reach the sidebar as plain data with dates in the spreadsheet time zone', () => {
  const rt = runtime();
  rt.call('createSmartView', baseView());
  const views = rt.callFromClient('getSmartViews');
  assert.notEqual(views, null, JSON.stringify(rt.state.clientProblems));
  assert.match(views.views[0]['Created Date'], /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  assert.deepEqual(views.views[0]['Column List'], []);
  const id = views.views[0]['View ID'];
  const synced = rt.callFromClient('syncSmartView', id);
  assert.notEqual(synced, null, JSON.stringify(rt.state.clientProblems));
  assert.equal(synced.success, true);
  assert.match(synced.lastSync, /^\d{4}-\d\d-\d\d \d\d:\d\d$/);
  const activity = rt.callFromClient('getRecentActivity', 10);
  assert.deepEqual(activity.activity.map(a => a.action), ['Sync', 'Create']);
  const status = rt.callFromClient('getSystemStatus').status;
  assert.deepEqual([status.totalViews, status.activeViews, status.timeZone], [1, 1, 'America/New_York']);
  assert.equal(rt.callFromClient('getAvailableSheets').sheets.join(), 'Tasks');
  assert.deepEqual(rt.callFromClient('getSheetColumns', 'Tasks').columns, ['Task', 'Owner', 'Cost', 'Due', 'Secret']);
});

test('before setup the lists are empty and an empty sheet has no columns', () => {
  const rt = runtime({ Tasks: TASKS, Blank: [] });
  assert.deepEqual(plain(rt.call('getSmartViews')), { success: true, views: [] });
  assert.deepEqual(plain(rt.call('getRecentActivity')), { success: true, activity: [] });
  assert.deepEqual(plain(rt.call('getSheetColumns', 'Blank')), { success: true, columns: [] });
  assert.equal(plain(rt.call('getSheetColumns', 'Nope')).success, false);
  assert.equal(rt.sheetNames().includes('_ViewPort_Config'), false, 'reading does not create sheets');
  assert.equal(plain(rt.call('syncSmartView', 'VIEW-x')).success, false);
});

test('sync refreshes the data and removes stale columns from the header', () => {
  const rt = runtime();
  const created = plain(rt.call('createSmartView', baseView({ columns: ['Task', 'Cost', 'Secret'] })));
  const id = rt.state.created[0].id;
  replaceTasks(rt, [['Task', 'Owner', 'Cost', 'Due', 'Secret'], ['New task', 'ana@example.com', 3, '', 'zz']]);
  assert.equal(plain(rt.call('syncSmartView', created.viewId)).recordsSynced, 1);
  assert.deepEqual(otherValues(rt, id), [['Task', 'Cost', 'Secret'], ['New task', 3, 'zz']]);

  // The owner narrows the view: the old third header must not stay behind.
  const row = configRows(rt)[1];
  row[12] = '["Task"]';
  rt.setValues('_ViewPort_Config', [configRows(rt)[0], row]);
  rt.call('syncSmartView', created.viewId);
  assert.deepEqual(otherValues(rt, id), [['Task'], ['New task']]);
  assert.match(noteOf(rt, id), /^ViewPort view /);
});

test('a column added to the master later reaches an all-columns view but not a restricted one', () => {
  const rt = runtime();
  const all = plain(rt.call('createSmartView', baseView({ viewName: 'all' })));
  const restricted = plain(rt.call('createSmartView', baseView({ viewName: 'few', columns: ['Task'] })));
  replaceTasks(rt, [['Task', 'Owner', 'Cost', 'Due', 'Secret', 'Salary'], ['t', 'ana@example.com', 1, '', 's', 99999]]);
  rt.call('syncAllViews');
  assert.deepEqual(otherValues(rt, rt.state.created[0].id)[0], ['Task', 'Owner', 'Cost', 'Due', 'Secret', 'Salary']);
  assert.deepEqual(otherValues(rt, rt.state.created[1].id), [['Task'], ['t']]);
  assert.ok(all.viewId !== restricted.viewId);
});

test('sync, delete and revoke leave alone a spreadsheet that is not a ViewPort view', () => {
  const rt = runtime();
  const created = plain(rt.call('createSmartView', baseView({ sharedWith: 'ana@example.com', shareConfirmed: true })));
  rt.eval(`(function () { var s = SpreadsheetApp.create('Precious'); s.getSheets()[0].getRange(1, 1, 2, 2).setValues([['Task', 'x'], ['important', 'data']]); })()`);
  const decoy = rt.state.created[1].id;
  const tamper = () => {
    const rows = configRows(rt);
    rows[1][7] = decoy;
    rt.setValues('_ViewPort_Config', rows);
  };
  tamper();

  const synced = plain(rt.call('syncSmartView', created.viewId));
  assert.equal(synced.success, false);
  assert.match(synced.error, /not a view ViewPort created/);
  assert.deepEqual(otherValues(rt, decoy), [['Task', 'x'], ['important', 'data']]);
  assert.equal(configRows(rt)[1][8], 'Error');

  assert.match(plain(rt.call('revokeViewAccess', created.viewId)).error, /not a view ViewPort created/);
  const deleted = plain(rt.call('deleteSmartView', created.viewId));
  assert.equal(deleted.success, true);
  assert.equal(deleted.fileTrashed, false);
  assert.equal(rt.eval(`DriveApp.getFileById('${decoy}').isTrashed()`), false);
  assert.equal(configRows(rt).length, 1, 'the config row is still removed');
});

test('a view made by the previous version is recognised by its name and header, and gets the ownership note', () => {
  const rt = runtime();
  rt.call('setupSmartViews');
  rt.eval(`(function () { var s = SpreadsheetApp.create('Old view'); s.getSheets()[0].setName('Tasks'); s.getSheets()[0].getRange(1, 1, 2, 2).setValues([['Task', 'Cost'], ['stale', 1]]); })()`);
  const id = rt.state.created[0].id;
  const rows = configRows(rt);
  rows.push(['VIEW-OLD', 'Old view', 'Tasks', 'Owner', 'ana@example.com', 'equals', '', id, 'Active', new Date(), new Date(), '', 'Task | Cost']);
  rt.setValues('_ViewPort_Config', rows);
  const result = plain(rt.call('syncSmartView', 'VIEW-OLD'));
  assert.equal(result.success, true, result.error);
  assert.deepEqual(otherValues(rt, id), [['Task', 'Cost'], ['Write docs', 0], ['=HYPERLINK("http://evil.example")', 12]]);
  assert.match(noteOf(rt, id), /^ViewPort view VIEW-OLD/);
});

test('delete trashes only the verified view; revoke removes the recipient and keeps the view', () => {
  const rt = runtime();
  const created = plain(rt.call('createSmartView', baseView({ sharedWith: 'ana@example.com', shareConfirmed: true })));
  const id = rt.state.created[0].id;

  const revoked = plain(rt.call('revokeViewAccess', created.viewId));
  assert.equal(revoked.success, true, revoked.error);
  assert.equal(configRows(rt)[1][6], '');
  assert.equal(rt.values('_ViewPort_UserAccess')[1][5], 'Revoked');
  assert.match(plain(rt.call('revokeViewAccess', created.viewId)).error, /not shared/);

  const deleted = plain(rt.call('deleteSmartView', created.viewId));
  assert.equal(deleted.fileTrashed, true);
  assert.equal(rt.eval(`DriveApp.getFileById('${id}').isTrashed()`), true);
  assert.equal(configRows(rt).length, 1);
  assert.equal(plain(rt.call('deleteSmartView', 'VIEW-none')).success, false);
});

test('auto sync keeps one trigger per spreadsheet and runs only for triggers it created', () => {
  const rt = runtime();
  rt.call('createSmartView', baseView());
  rt.call('enableAutoSync');
  rt.call('enableAutoSync');
  assert.equal(rt.state.triggers.length, 1);
  assert.equal(rt.callFromClient('getSystemStatus').status.autoSyncEnabled, true);
  const uid = rt.state.triggers[0].getUniqueId();

  replaceTasks(rt, [['Task', 'Owner', 'Cost', 'Due', 'Secret'], ['only', 'ana@example.com', 1, '', '']]);
  rt.call('autoSyncViews', { triggerUid: 'someone-elses-trigger' });
  assert.equal(otherValues(rt, rt.state.created[0].id).length, 3, 'an unknown trigger does nothing');
  rt.call('autoSyncViews', { triggerUid: uid });
  assert.equal(otherValues(rt, rt.state.created[0].id).length, 2);
  assert.equal(rt.callFromClient('getRecentActivity', 5).activity[0].triggerType, 'Auto');
  assert.match(rt.callFromClient('getSystemStatus').status.lastSync, /America\/New_York/);

  rt.call('disableAutoSync');
  assert.equal(rt.state.triggers.length, 0);
  assert.equal(rt.callFromClient('getSystemStatus').status.autoSyncEnabled, false);
});

test('scheduled distribution has one trigger in the spreadsheet time zone and emails only recipients of active views', () => {
  const rt = runtime();
  rt.call('createSmartView', baseView({ viewName: 'Ana <b>view</b>', sharedWith: 'ana@example.com', shareConfirmed: true, columns: ['Task'] }));
  rt.call('createSmartView', baseView({ viewName: 'Private' }));
  assert.deepEqual(plain(rt.call('getDistributionRecipients')).recipients, ['ana@example.com']);

  const scheduled = plain(rt.call('scheduleViewDistribution', { enabled: true, frequency: 'daily', hour: 9 }));
  assert.equal(scheduled.success, true);
  assert.match(scheduled.message, /9:00 \(America\/New_York/);
  rt.call('scheduleViewDistribution', { enabled: true, frequency: 'monthly', hour: 7 });
  assert.equal(rt.state.triggers.length, 1);
  assert.deepEqual(plain(rt.call('getDistributionSchedule')), { enabled: true, frequency: 'monthly', hour: 7 });

  const result = plain(rt.call('distributeViews', true));
  assert.equal(result.emailsSent, 1);
  assert.equal(rt.state.emails.length, 1);
  assert.equal(rt.state.emails[0].to, 'ana@example.com');
  assert.match(rt.state.emails[0].body, /Ana <b>view<\/b>/);
  assert.match(rt.state.emails[0].body, /Columns: Task/);
  assert.match(rt.state.emails[0].body, /docs\.google\.com\/spreadsheets\/d\//);

  // The trigger run honours the schedule and mails again.
  rt.call('distributeViewsTrigger', { triggerUid: rt.state.triggers[0].getUniqueId() });
  assert.equal(rt.state.emails.length, 2);
  rt.call('scheduleViewDistribution', { enabled: false });
  assert.equal(rt.state.triggers.length, 0);
  assert.equal(plain(rt.call('getDistributionSchedule')).enabled, false);
});

test('distribution with nobody to email sends nothing', () => {
  const rt = runtime();
  rt.call('createSmartView', baseView());
  const result = plain(rt.call('distributeViews', false));
  assert.equal(result.emailsSent, 0);
  assert.match(result.message, /nothing was emailed/);
  assert.equal(rt.state.emails.length, 0);
});

test('menu items give feedback', () => {
  const rt = runtime();
  assert.deepEqual(rt.menuItems().map(i => i.caption), ['Open Dashboard', 'Setup Smart Views', 'Sync All Views', 'Enable Auto Sync', 'Disable Auto Sync']);
  rt.call('setupSmartViewsFromMenu');
  rt.call('syncAllViewsFromMenu');
  rt.call('enableAutoSyncFromMenu');
  rt.call('disableAutoSyncFromMenu');
  assert.equal(rt.state.alerts.length, 4);
  assert.match(rt.state.alerts[1].message ?? rt.state.alerts[1].text ?? JSON.stringify(rt.state.alerts[1]), /Synced 0 of 0/);
  rt.call('showSidebar');
  assert.equal(rt.lastUi().type, 'sidebar');
});

test('onOpen builds the menu before the add-on is authorized', () => {
  const rt = createAddonRuntime(SRC, { spreadsheet: { name: 'Master', sheets: { Tasks: TASKS } } });
  rt.open('NONE');
  assert.equal(rt.menuItems().length, 5);
  assert.equal(rt.manifest.timeZone, 'Etc/UTC');
});
