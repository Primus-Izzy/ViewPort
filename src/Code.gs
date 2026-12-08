function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createAddonMenu()
    .addItem('Open Dashboard', 'showSidebar')
    .addItem('Setup Smart Views', 'setupSmartViewsFromMenu')
    .addItem('Sync All Views', 'syncAllViewsFromMenu')
    .addSeparator()
    .addItem('Enable Auto Sync', 'enableAutoSyncFromMenu')
    .addItem('Disable Auto Sync', 'disableAutoSyncFromMenu')
    .addToUi();
}

function onInstall() {
  onOpen();
}

function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile('sidebar')
    .setTitle('ViewPort Dashboard');
  SpreadsheetApp.getUi().showSidebar(html);
}

/**
 * Constants
 */
const CONFIG_SHEET = '_ViewPort_Config';
const LOG_SHEET = '_ViewPort_SyncLog';
const ACCESS_SHEET = '_ViewPort_UserAccess';
const CONFIG_HEADERS = [
  'View ID', 'View Name', 'Source Sheet', 'Filter Column', 'Filter Value',
  'Filter Type', 'Shared With', 'View Spreadsheet ID', 'Status',
  'Created Date', 'Last Sync', 'Notes', 'Included Columns'
];
const LOG_HEADERS = [
  'Timestamp', 'View ID', 'View Name', 'Action', 'Status', 'Records Synced',
  'Error Message', 'Duration (ms)', 'Trigger Type'
];
const ACCESS_HEADERS = ['User Email', 'View ID', 'Access Level', 'Granted Date', 'Last Access', 'Status', 'Notes'];
const FILTER_TYPES = ['equals', 'contains', 'starts_with', 'ends_with', 'not_equals', 'greater_than', 'less_than'];
const VIEW_NOTE_PREFIX = 'ViewPort view ';
const SYNC_HANDLER = 'autoSyncViews';
const DISTRIBUTION_HANDLER = 'distributeViewsTrigger';
const TRIGGER_REGISTRY_KEY = 'viewport_triggers';
const MAX_LOG_ROWS = 1000;

// Set by trigger handlers: a time-driven trigger of an add-on has no active spreadsheet.
let triggerMasterId_ = null;

/**
 * Master spreadsheet, per-user state and triggers
 *
 * Everything ViewPort remembers about a spreadsheet (auto-sync flag, last sync, distribution schedule,
 * trigger ids) is kept in User Properties under that spreadsheet's id. User Properties work in
 * time-driven triggers (Document Properties do not for an add-on) and are never shared between users
 * or between spreadsheets.
 */
function getMasterSpreadsheet_() {
  let active = null;
  try {
    active = SpreadsheetApp.getActiveSpreadsheet();
  } catch (error) {
    active = null;
  }
  if (active) return active;
  if (triggerMasterId_) return SpreadsheetApp.openById(triggerMasterId_);
  throw new Error('Open the spreadsheet you want to use ViewPort in first.');
}

function stateKey_(name) {
  return 'viewport:' + getMasterSpreadsheet_().getId() + ':' + name;
}

function getState_(name) {
  return PropertiesService.getUserProperties().getProperty(stateKey_(name));
}

function setState_(name, value) {
  PropertiesService.getUserProperties().setProperty(stateKey_(name), String(value));
}

function readTriggerRegistry_() {
  try {
    return JSON.parse(PropertiesService.getUserProperties().getProperty(TRIGGER_REGISTRY_KEY) || '{}') || {};
  } catch (error) {
    return {};
  }
}

function writeTriggerRegistry_(registry) {
  PropertiesService.getUserProperties().setProperty(TRIGGER_REGISTRY_KEY, JSON.stringify(registry));
}

/** Deletes this user's trigger of one kind for this spreadsheet (at most one exists at a time). */
function removeTriggers_(handler) {
  const masterId = getMasterSpreadsheet_().getId();
  const registry = readTriggerRegistry_();
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    const entry = registry[trigger.getUniqueId()];
    if (trigger.getHandlerFunction() === handler && entry && entry.id === masterId) {
      ScriptApp.deleteTrigger(trigger);
      delete registry[trigger.getUniqueId()];
    }
  });
  writeTriggerRegistry_(registry);
}

function hasTrigger_(handler) {
  const masterId = getMasterSpreadsheet_().getId();
  const registry = readTriggerRegistry_();
  return ScriptApp.getProjectTriggers().some(function (trigger) {
    const entry = registry[trigger.getUniqueId()];
    return trigger.getHandlerFunction() === handler && entry && entry.id === masterId;
  });
}

function registerTrigger_(trigger) {
  const registry = readTriggerRegistry_();
  registry[trigger.getUniqueId()] = { id: getMasterSpreadsheet_().getId() };
  writeTriggerRegistry_(registry);
}

/** Runs a time-driven handler for the spreadsheet its trigger was created in. */
function runForTrigger_(event, handler, callback) {
  const entry = event && readTriggerRegistry_()[event.triggerUid];
  if (!entry) return;
  triggerMasterId_ = entry.id;
  try {
    callback();
  } finally {
    triggerMasterId_ = null;
  }
}

function withUserLock_(callback) {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(20000)) {
    throw new Error('ViewPort is busy with another request. Please try again in a moment.');
  }
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

/**
 * Small helpers
 */
function errorText_(error) {
  return String(error && error.message ? error.message : error).replace(/^(Exception|Error):\s*/, '');
}

function isDate_(value) {
  return Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime());
}

/**
 * The time zone the user sees: the spreadsheet's own, also inside time-driven triggers.
 */
function userTimeZone_() {
  try {
    return getMasterSpreadsheet_().getSpreadsheetTimeZone();
  } catch (error) {
    return Session.getScriptTimeZone();
  }
}

function formatDateTime_(date) {
  return Utilities.formatDate(date, userTimeZone_(), 'yyyy-MM-dd HH:mm');
}

/** Plain, sendable text for a cell value (dates in the spreadsheet's time zone). */
function plainValue_(value) {
  if (isDate_(value)) return formatDateTime_(value);
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return String(value);
}

/** Text that starts with = + - @ would become a formula when written to a cell. */
function safeText_(value) {
  if (typeof value !== 'string') return value;
  return /^[=+\-@]/.test(value) ? "'" + value : value;
}

function safeRow_(row) {
  return row.map(safeText_);
}

function normalizeAccessLevel_(accessLevel) {
  const level = String(accessLevel || '').trim().toLowerCase();
  return ['view', 'comment', 'edit'].indexOf(level) >= 0 ? level : 'view';
}

function isValidEmail_(email) {
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(String(email || '').trim());
}

/**
 * Column-level permissions
 *
 * A view can be limited to a subset of the source sheet's columns. The columns the recipient is not
 * entitled to see are never written into the view spreadsheet at all, so there is nothing to unhide.
 */

/** Separator of the legacy stored column list (new views store a JSON list). */
const COLUMN_LIST_SEPARATOR = ' | ';

function parseColumnSelection_(selection) {
  let chosen = selection;
  if (typeof chosen === 'string') {
    const text = chosen.trim();
    if (text.charAt(0) === '[') {
      try {
        chosen = JSON.parse(text);
      } catch (error) {
        chosen = [];
      }
    } else {
      chosen = text ? text.split(COLUMN_LIST_SEPARATOR.trim()).map(function (name) { return name.trim(); }) : [];
    }
  }
  if (!Array.isArray(chosen)) chosen = [];
  return chosen.map(function (name) { return String(name === null || name === undefined ? '' : name).trim(); })
    .filter(function (name) { return name !== ''; });
}

/**
 * Resolves the chosen column headers to their positions in the source sheet. An empty selection
 * means every column.
 * @return {Array<number>} Zero-based column indexes, in source order
 */
function resolveColumnIndexes_(headers, selection) {
  const chosen = parseColumnSelection_(selection);
  if (chosen.length === 0) {
    const all = [];
    headers.forEach(function (header, index) {
      if (String(header).trim() !== '') all.push(index);
    });
    return all;
  }
  const wanted = {};
  chosen.forEach(function (name) { wanted[name] = true; });
  const indexes = [];
  headers.forEach(function (header, index) {
    if (wanted[String(header).trim()]) indexes.push(index);
  });
  return indexes;
}

function projectColumns_(rows, indexes) {
  return rows.map(function (row) {
    return indexes.map(function (index) { return row[index]; });
  });
}

/**
 * Setup. The three hidden sheets are only ever created or topped up, never cleared: running setup
 * again keeps every view and log entry, and a sheet of the same name that ViewPort did not create is
 * left alone (setup stops with a message instead).
 */
function ensureSheet_(spreadsheet, name, headers, color, afterCreate) {
  let sheet = spreadsheet.getSheetByName(name);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground(color).setFontColor('white');
    sheet.setFrozenRows(1);
    if (afterCreate) afterCreate(sheet);
    sheet.hideSheet();
    return sheet;
  }
  const existing = sheet.getLastColumn() > 0 ? sheet.getRange(1, 1, 1, Math.max(1, sheet.getLastColumn())).getValues()[0] : [];
  const matches = existing.length >= 1 && String(existing[0]) === headers[0] && String(existing[1] || headers[1]) === headers[1];
  if (!matches) {
    throw new Error('The spreadsheet already has a sheet named "' + name + '" that ViewPort did not create. Rename it, then run setup again.');
  }
  // Older versions had fewer columns: add the missing headers without touching any data.
  if (existing.length < headers.length) {
    const missing = headers.slice(existing.length);
    sheet.getRange(1, existing.length + 1, 1, missing.length).setValues([missing])
      .setFontWeight('bold').setBackground(color).setFontColor('white');
  }
  return sheet;
}

function ensureSetup_() {
  const spreadsheet = getMasterSpreadsheet_();
  const previous = spreadsheet.getActiveSheet();
  const config = ensureSheet_(spreadsheet, CONFIG_SHEET, CONFIG_HEADERS, '#607D8B', function (sheet) {
    sheet.getRange(2, 6, sheet.getMaxRows() - 1, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(FILTER_TYPES).build());
    sheet.getRange(2, 9, sheet.getMaxRows() - 1, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(['Active', 'Inactive', 'Error', 'Syncing']).build());
    [100, 150, 120, 120, 150, 100, 200, 200, 100, 120, 120, 150, 220].forEach(function (width, index) {
      sheet.setColumnWidth(index + 1, width);
    });
  });
  ensureSheet_(spreadsheet, LOG_SHEET, LOG_HEADERS, '#FF9800', function (sheet) {
    [150, 100, 150, 100, 100, 120, 200, 100, 100].forEach(function (width, index) {
      sheet.setColumnWidth(index + 1, width);
    });
  });
  ensureSheet_(spreadsheet, ACCESS_SHEET, ACCESS_HEADERS, '#4CAF50', function (sheet) {
    sheet.getRange(2, 3, sheet.getMaxRows() - 1, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(['view', 'comment', 'edit', 'revoked']).build());
    [200, 100, 100, 120, 120, 100, 150].forEach(function (width, index) {
      sheet.setColumnWidth(index + 1, width);
    });
  });
  // Creating the sheets activates them; give the user back the sheet they were on.
  if (previous && !previous.isSheetHidden()) previous.activate();
  return config;
}

function setupSmartViews() {
  try {
    withUserLock_(ensureSetup_);
    if (getState_('auto_sync_enabled') === null) setState_('auto_sync_enabled', 'false');
    return { success: true, message: 'ViewPort is set up. Existing views and logs were kept.' };
  } catch (error) {
    console.error('Error in setupSmartViews:', error);
    return { success: false, error: errorText_(error) };
  }
}

function setupSmartViewsFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const result = setupSmartViews();
  ui.alert('Setup Smart Views', result.success ? result.message + ' You can now create smart views from the dashboard.' : 'Setup failed: ' + result.error, ui.ButtonSet.OK);
}

/**
 * Creating a view
 */
function viewNote_(viewId) {
  return VIEW_NOTE_PREFIX + viewId + '. Created and kept up to date by ViewPort; do not edit this sheet, it is overwritten on every sync.';
}

function sheetHeaders_(values) {
  return (values[0] || []).map(function (header) { return cellText_(header).trim(); });
}

function createSmartView(viewData) {
  const startTime = new Date().getTime();
  let createdFileId = '';
  try {
    const data = viewData || {};
    const viewName = String(data.viewName || '').trim();
    if (!viewName) return { success: false, error: 'Enter a name for the view.' };
    if (viewName.length > 100) return { success: false, error: 'The view name can have at most 100 characters.' };
    if (FILTER_TYPES.indexOf(data.filterType) < 0) return { success: false, error: 'Choose a filter type.' };
    const filterValue = String(data.filterValue === null || data.filterValue === undefined ? '' : data.filterValue);
    if ((data.filterType === 'greater_than' || data.filterType === 'less_than') && !isFinite(parseFloat(filterValue))) {
      return { success: false, error: 'Greater than and less than need a number as the filter value.' };
    }

    // Sharing is opt-in and defaults to view-only; the sidebar must confirm it explicitly.
    const sharedWith = String(data.sharedWith || '').trim();
    const accessLevel = normalizeAccessLevel_(data.accessLevel);
    if (sharedWith) {
      if (!isValidEmail_(sharedWith)) {
        return { success: false, error: 'Enter a single valid email address to share with: ' + sharedWith };
      }
      if (data.shareConfirmed !== true) {
        return { success: false, error: 'Sharing was not confirmed. Confirm the recipient and access level before creating the view.' };
      }
    }

    return withUserLock_(function () {
      const spreadsheet = getMasterSpreadsheet_();
      const configSheet = ensureSetup_();
      const sourceName = String(data.sourceSheet || '');
      const sourceSheet = sourceName.indexOf('_ViewPort_') === 0 ? null : spreadsheet.getSheetByName(sourceName);
      if (!sourceSheet) return { success: false, error: 'Source sheet not found: ' + sourceName };

      // Everything is checked before a spreadsheet is created, so a failure leaves no stray file.
      const sourceData = sourceSheet.getDataRange().getValues();
      const sourceHeaders = sheetHeaders_(sourceData);
      if (sourceHeaders.every(function (header) { return header === ''; })) {
        return { success: false, error: 'The first row of "' + sourceName + '" has no column headers.' };
      }
      const columnIndexes = resolveColumnIndexes_(sourceHeaders, data.columns);
      if (columnIndexes.length === 0) {
        return { success: false, error: 'None of the chosen columns exist in the source sheet, so the view would be empty.' };
      }
      const rows = applyFilter(sourceData, data.filterColumn, filterValue, data.filterType);
      const headers = columnIndexes.map(function (index) { return sourceHeaders[index]; });
      const filteredData = projectColumns_(rows, columnIndexes);

      const viewId = 'VIEW-' + Utilities.formatDate(new Date(), userTimeZone_(), 'yyyyMMdd-HHmmss') + '-' + Utilities.getUuid().slice(0, 4).toUpperCase();
      const viewSpreadsheet = SpreadsheetApp.create(viewName);
      createdFileId = viewSpreadsheet.getId();
      const viewSheet = viewSpreadsheet.getSheets()[0];
      viewSheet.setName(sourceName);
      writeViewData_(viewSheet, viewId, headers, filteredData);

      // Share at the confirmed access level (view-only unless explicitly chosen otherwise).
      let shareError = '';
      if (sharedWith) {
        try {
          const viewFile = DriveApp.getFileById(createdFileId);
          if (accessLevel === 'edit') {
            viewFile.addEditor(sharedWith);
          } else if (accessLevel === 'comment') {
            viewFile.addCommenter(sharedWith);
          } else {
            viewFile.addViewer(sharedWith);
          }
        } catch (error) {
          shareError = errorText_(error);
          console.warn('Could not share with user:', error);
        }
      }

      const allColumns = parseColumnSelection_(data.columns).length === 0;
      const now = new Date();
      configSheet.getRange(configSheet.getLastRow() + 1, 1, 1, CONFIG_HEADERS.length).setValues([safeRow_([
        viewId, viewName, sourceName, String(data.filterColumn), filterValue, data.filterType,
        shareError ? '' : sharedWith, createdFileId, 'Active', now, now, String(data.notes || ''),
        allColumns ? '' : JSON.stringify(headers)
      ])]);
      createdFileId = '';

      logSyncActivity(viewId, viewName, 'Create', 'Success', filteredData.length, '', new Date().getTime() - startTime, 'Manual');
      if (sharedWith && !shareError) recordUserAccess(sharedWith, viewId, accessLevel);

      return {
        success: true,
        viewId: viewId,
        spreadsheetUrl: viewSpreadsheet.getUrl(),
        recordsShared: filteredData.length,
        columnsShared: headers,
        columnsHidden: sourceHeaders.filter(function (header) { return header !== ''; }).length - headers.length,
        sharedWith: shareError ? '' : sharedWith,
        accessLevel: sharedWith && !shareError ? accessLevel : '',
        shareError: shareError
      };
    });
  } catch (error) {
    console.error('Error in createSmartView:', error);
    if (createdFileId) {
      try {
        DriveApp.getFileById(createdFileId).setTrashed(true);
      } catch (trashError) {
        console.warn('Could not remove the unfinished view file:', trashError);
      }
    }
    try {
      logSyncActivity('', String((viewData && viewData.viewName) || 'Unknown'), 'Create', 'Error', 0, errorText_(error), new Date().getTime() - startTime, 'Manual');
    } catch (logError) {
      console.warn(logError);
    }
    return { success: false, error: errorText_(error) };
  }
}

/** Writes the header, the rows (as text, never as formulas) and the ownership note of a view sheet. */
function writeViewData_(viewSheet, viewId, headers, rows) {
  viewSheet.getRange(1, 1, 1, headers.length).setValues([safeRow_(headers)]);
  viewSheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#607D8B').setFontColor('white');
  viewSheet.getRange(1, 1).setNote(viewNote_(viewId));
  viewSheet.setFrozenRows(1);
  if (rows.length > 0) {
    viewSheet.getRange(2, 1, rows.length, headers.length).setValues(rows.map(safeRow_));
  }
}

function cellText_(value) {
  if (value === null || value === undefined) return '';
  if (isDate_(value)) return Utilities.formatDate(value, userTimeZone_(), 'yyyy-MM-dd');
  return String(value);
}

function applyFilter(data, filterColumn, filterValue, filterType) {
  if (!data || data.length <= 1) return [];

  const headers = sheetHeaders_(data);
  const columnIndex = headers.indexOf(String(filterColumn === null || filterColumn === undefined ? '' : filterColumn).trim());
  if (columnIndex === -1 || headers[columnIndex] === '') {
    throw new Error('Filter column not found: ' + filterColumn);
  }

  const filterVal = String(filterValue === null || filterValue === undefined ? '' : filterValue).toLowerCase();
  const filteredRows = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const cellValue = cellText_(row[columnIndex]).toLowerCase();

    let matches = false;
    switch (filterType) {
      case 'contains':
        matches = cellValue.indexOf(filterVal) >= 0;
        break;
      case 'starts_with':
        matches = cellValue.indexOf(filterVal) === 0;
        break;
      case 'ends_with':
        matches = filterVal === '' || (cellValue.length >= filterVal.length && cellValue.slice(-filterVal.length) === filterVal);
        break;
      case 'not_equals':
        matches = cellValue !== filterVal;
        break;
      case 'greater_than':
        matches = parseFloat(cellValue) > parseFloat(filterVal);
        break;
      case 'less_than':
        matches = parseFloat(cellValue) < parseFloat(filterVal);
        break;
      default:
        matches = cellValue === filterVal;
    }

    if (matches) filteredRows.push(row);
  }
  return filteredRows;
}

/**
 * Reading the configuration
 */
function getConfigSheet_(create) {
  const spreadsheet = getMasterSpreadsheet_();
  const sheet = spreadsheet.getSheetByName(CONFIG_SHEET);
  if (sheet || !create) return sheet;
  return ensureSetup_();
}

function configRows_() {
  const sheet = getConfigSheet_(false);
  if (!sheet || sheet.getLastRow() < 1) return [];
  return sheet.getRange(1, 1, sheet.getLastRow(), CONFIG_HEADERS.length).getValues();
}

/** Finds a view's row: {index (1-based sheet row), row}. */
function findViewRow_(viewId) {
  const data = configRows_();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(viewId)) return { index: i + 1, row: data[i] };
  }
  return null;
}

function getSmartViews() {
  try {
    const data = configRows_();
    const views = data.slice(1).filter(function (row) { return String(row[0]) !== ''; }).map(function (row) {
      const view = {};
      CONFIG_HEADERS.forEach(function (header, index) {
        view[header] = plainValue_(row[index]);
      });
      view['Column List'] = parseColumnSelection_(row[12]);
      return view;
    });
    return { success: true, views: views };
  } catch (error) {
    console.error('Error in getSmartViews:', error);
    return { success: false, error: errorText_(error) };
  }
}

/**
 * Checks that a spreadsheet really is the view ViewPort created before anything in it is cleared,
 * overwritten or trashed. The config sheet is only hidden, not protected: anyone who can edit the
 * master spreadsheet can retype the spreadsheet id in it.
 * A view made by an older version has no ownership note; it is accepted (and marked) only if its
 * file name and first header still match what was recorded.
 * @return {GoogleAppsScript.Spreadsheet.Sheet|null} The view's data sheet, or null
 */
function verifiedViewSheet_(viewSpreadsheet, viewId, viewName, sourceName, firstHeader) {
  const sheets = viewSpreadsheet.getSheets();
  const sheet = sheets.filter(function (candidate) { return candidate.getName() === sourceName; })[0] || sheets[0];
  if (!sheet) return null;
  if (String(sheet.getRange(1, 1).getNote()) === viewNote_(viewId)) return sheet;
  if (viewSpreadsheet.getName() === viewName &&
      (firstHeader === null ? String(sheet.getRange(1, 1).getValue()) !== '' : String(sheet.getRange(1, 1).getValue()) === String(firstHeader))) {
    sheet.getRange(1, 1).setNote(viewNote_(viewId));
    return sheet;
  }
  return null;
}

/**
 * @param {Array} row - The view's config row
 * @param {string|null} firstHeader - Expected first header of the view (null: not known)
 */
function openVerifiedView_(row, firstHeader) {
  const viewId = String(row[0]);
  const spreadsheetId = String(row[7] || '').trim();
  if (!/^[A-Za-z0-9_-]+$/.test(spreadsheetId)) {
    throw new Error('The recorded spreadsheet id of this view is not valid.');
  }
  let viewSpreadsheet;
  try {
    viewSpreadsheet = SpreadsheetApp.openById(spreadsheetId);
  } catch (error) {
    throw new Error('Cannot access the view spreadsheet: ' + errorText_(error));
  }
  const sheet = verifiedViewSheet_(viewSpreadsheet, viewId, String(row[1]), String(row[2]), firstHeader);
  if (!sheet) {
    throw new Error('The spreadsheet recorded for "' + row[1] + '" is not a view ViewPort created (its ownership note is missing or its name changed), so it was left untouched.');
  }
  return { spreadsheet: viewSpreadsheet, sheet: sheet };
}

/**
 * Syncing
 */
function syncView_(viewId, triggerType) {
  const startTime = new Date().getTime();
  let viewName = '';
  try {
    const found = findViewRow_(viewId);
    if (!found) return { success: false, error: 'View not found: ' + viewId };

    const row = found.row;
    viewName = String(row[1]);
    const sourceSheetName = String(row[2]);
    if (String(row[8]) !== 'Active') {
      return { success: false, error: 'View is not active: ' + viewName };
    }

    updateViewStatus(viewId, 'Syncing');
    const sourceSheet = getMasterSpreadsheet_().getSheetByName(sourceSheetName);
    if (!sourceSheet) {
      updateViewStatus(viewId, 'Error');
      logSyncActivity(viewId, viewName, 'Sync', 'Error', 0, 'Source sheet not found: ' + sourceSheetName, new Date().getTime() - startTime, triggerType);
      return { success: false, error: 'Source sheet not found: ' + sourceSheetName };
    }

    const sourceData = sourceSheet.getDataRange().getValues();
    const sourceHeaders = sheetHeaders_(sourceData);
    // A blank column list means every column (views made before column permissions existed too).
    const columnIndexes = resolveColumnIndexes_(sourceHeaders, row[12]);
    if (columnIndexes.length === 0) {
      updateViewStatus(viewId, 'Error');
      logSyncActivity(viewId, viewName, 'Sync', 'Error', 0, 'No chosen column exists any more', new Date().getTime() - startTime, triggerType);
      return { success: false, error: 'None of this view\'s columns exist in the source sheet any more.' };
    }
    const headers = columnIndexes.map(function (index) { return sourceHeaders[index]; });
    const filteredData = projectColumns_(
      applyFilter(sourceData, row[3], row[4], String(row[5])),
      columnIndexes
    );

    const view = openVerifiedView_(row, headers[0]);
    // The sheet is ViewPort's own (verified above). Clearing it whole also removes stale header cells
    // of columns that are no longer permitted.
    view.sheet.clear();
    writeViewData_(view.sheet, viewId, headers, filteredData);

    const nowText = formatDateTime_(new Date());
    updateLastSync(viewId);
    updateViewStatus(viewId, 'Active');
    logSyncActivity(viewId, viewName, 'Sync', 'Success', filteredData.length, '', new Date().getTime() - startTime, triggerType);
    return { success: true, recordsSynced: filteredData.length, lastSync: nowText };
  } catch (error) {
    console.error('Error in syncSmartView:', error);
    updateViewStatus(viewId, 'Error');
    logSyncActivity(viewId, viewName, 'Sync', 'Error', 0, errorText_(error), new Date().getTime() - startTime, triggerType);
    return { success: false, error: errorText_(error) };
  }
}

function syncSmartView(viewId) {
  try {
    return withUserLock_(function () { return syncView_(viewId, 'Manual'); });
  } catch (error) {
    return { success: false, error: errorText_(error) };
  }
}

function syncAllViews() {
  return syncAllViewsAs_('Manual');
}

function syncAllViewsAs_(triggerType) {
  try {
    return withUserLock_(function () {
      const data = configRows_();
      const activeViews = data.slice(1).filter(function (row) { return String(row[8]) === 'Active'; });
      const results = activeViews.map(function (row) {
        return { viewId: String(row[0]), result: syncView_(String(row[0]), triggerType) };
      });
      const successCount = results.filter(function (r) { return r.result.success; }).length;
      return {
        success: true,
        message: 'Synced ' + successCount + ' of ' + results.length + ' views',
        results: results
      };
    });
  } catch (error) {
    console.error('Error in syncAllViews:', error);
    return { success: false, error: errorText_(error) };
  }
}

/**
 * Deleting a view and revoking access
 */
function deleteSmartView(viewId) {
  try {
    return withUserLock_(function () {
      const found = findViewRow_(viewId);
      if (!found) return { success: false, error: 'View not found.' };

      const row = found.row;
      const viewName = String(row[1] || '').trim();
      let trashed = false;
      let trashNote = '';
      try {
        const view = openVerifiedView_(row, null);
        DriveApp.getFileById(view.spreadsheet.getId()).setTrashed(true);
        trashed = true;
      } catch (error) {
        trashNote = errorText_(error) + ' Nothing was trashed.';
        console.warn('Could not delete view spreadsheet:', error);
      }

      getConfigSheet_(false).deleteRow(found.index);
      logSyncActivity(String(viewId), viewName, 'Delete', trashed ? 'Success' : 'Partial', 0, trashNote, 0, 'Manual');
      return {
        success: true,
        fileTrashed: trashed,
        message: trashed
          ? 'View removed and its spreadsheet moved to trash.'
          : 'View removed from ViewPort. ' + trashNote
      };
    });
  } catch (error) {
    console.error('Error in deleteSmartView:', error);
    return { success: false, error: errorText_(error) };
  }
}

/**
 * Removes the recipient's access to the view's spreadsheet (the view and its data stay).
 */
function revokeViewAccess(viewId) {
  try {
    return withUserLock_(function () {
      const found = findViewRow_(viewId);
      if (!found) return { success: false, error: 'View not found.' };
      const recipient = String(found.row[6] || '').trim();
      if (!recipient) return { success: false, error: 'This view is not shared with anyone.' };

      const view = openVerifiedView_(found.row, null);
      const file = DriveApp.getFileById(view.spreadsheet.getId());
      file.removeViewer(recipient);
      file.removeCommenter(recipient);
      file.removeEditor(recipient);

      getConfigSheet_(false).getRange(found.index, 7).setValue('');
      const accessSheet = getMasterSpreadsheet_().getSheetByName(ACCESS_SHEET);
      if (accessSheet && accessSheet.getLastRow() > 1) {
        const rows = accessSheet.getRange(2, 1, accessSheet.getLastRow() - 1, 6).getValues();
        rows.forEach(function (accessRow, i) {
          if (String(accessRow[1]) === String(viewId) && String(accessRow[5]) === 'Active') {
            accessSheet.getRange(i + 2, 6).setValue('Revoked');
          }
        });
      }
      logSyncActivity(String(viewId), String(found.row[1]), 'Revoke', 'Success', 0, '', 0, 'Manual');
      return { success: true, message: 'Access removed for ' + recipient + '. The view itself is unchanged.' };
    });
  } catch (error) {
    console.error('Error in revokeViewAccess:', error);
    return { success: false, error: errorText_(error) };
  }
}

function updateViewStatus(viewId, status) {
  try {
    const found = findViewRow_(viewId);
    if (found) getConfigSheet_(false).getRange(found.index, 9).setValue(status);
  } catch (error) {
    console.error('Error updating view status:', error);
  }
}

function updateLastSync(viewId) {
  try {
    const found = findViewRow_(viewId);
    if (found) getConfigSheet_(false).getRange(found.index, 11).setValue(new Date());
  } catch (error) {
    console.error('Error updating last sync:', error);
  }
}

/**
 * Activity log and access records
 */
function getRecentActivity(limit) {
  try {
    const logSheet = getMasterSpreadsheet_().getSheetByName(LOG_SHEET);
    if (!logSheet || logSheet.getLastRow() <= 1) {
      return { success: true, activity: [] };
    }
    const lastRow = logSheet.getLastRow();
    const max = limit && limit > 0 ? limit : 10;
    const startRow = Math.max(2, lastRow - max + 1);
    const rows = logSheet.getRange(startRow, 1, lastRow - startRow + 1, LOG_HEADERS.length).getValues();
    const activity = rows.map(function (row) {
      return {
        timestamp: String(plainValue_(row[0])),
        viewName: String(plainValue_(row[2])),
        action: String(plainValue_(row[3])),
        status: String(plainValue_(row[4])),
        recordsSynced: plainValue_(row[5]),
        errorMessage: String(plainValue_(row[6])),
        triggerType: String(plainValue_(row[8]))
      };
    }).reverse();
    return { success: true, activity: activity };
  } catch (error) {
    return { success: false, error: errorText_(error) };
  }
}

function logSyncActivity(viewId, viewName, action, status, recordsCount, errorMessage, duration, triggerType) {
  try {
    const logSheet = getMasterSpreadsheet_().getSheetByName(LOG_SHEET);
    if (!logSheet) return;
    const lastRow = logSheet.getLastRow();
    logSheet.getRange(lastRow + 1, 1, 1, LOG_HEADERS.length).setValues([safeRow_([
      new Date(), viewId, viewName, action, status, recordsCount, errorMessage, duration, triggerType
    ])]);
    // Keep only the last entries
    if (lastRow + 1 > MAX_LOG_ROWS + 1) {
      logSheet.deleteRows(2, lastRow + 1 - (MAX_LOG_ROWS + 1));
    }
  } catch (error) {
    console.error('Error logging sync activity:', error);
  }
}

function recordUserAccess(userEmail, viewId, accessLevel) {
  try {
    const accessSheet = getMasterSpreadsheet_().getSheetByName(ACCESS_SHEET);
    if (!accessSheet) return;
    accessSheet.getRange(accessSheet.getLastRow() + 1, 1, 1, ACCESS_HEADERS.length)
      .setValues([safeRow_([userEmail, viewId, accessLevel, new Date(), '', 'Active', ''])]);
  } catch (error) {
    console.error('Error recording user access:', error);
  }
}

/**
 * Sheet and column lists for the create form
 */
function getAvailableSheets() {
  try {
    const sheetNames = getMasterSpreadsheet_().getSheets()
      .map(function (sheet) { return sheet.getName(); })
      .filter(function (name) { return name.indexOf('_ViewPort_') !== 0; });
    return { success: true, sheets: sheetNames };
  } catch (error) {
    console.error('Error getting available sheets:', error);
    return { success: false, error: errorText_(error) };
  }
}

function getSheetColumns(sheetName) {
  try {
    const sheet = getMasterSpreadsheet_().getSheetByName(sheetName);
    if (!sheet || String(sheetName).indexOf('_ViewPort_') === 0) {
      return { success: false, error: 'Sheet not found: ' + sheetName };
    }
    if (sheet.getLastColumn() < 1) {
      return { success: true, columns: [] };
    }
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    const columns = headers.map(function (header) { return cellText_(header).trim(); })
      .filter(function (header) { return header !== ''; });
    return { success: true, columns: columns };
  } catch (error) {
    console.error('Error getting sheet columns:', error);
    return { success: false, error: errorText_(error) };
  }
}

/**
 * Auto sync: one hourly trigger per user and spreadsheet
 */
function enableAutoSync() {
  try {
    return withUserLock_(function () {
      ensureSetup_();
      removeTriggers_(SYNC_HANDLER);
      const trigger = ScriptApp.newTrigger(SYNC_HANDLER).timeBased().everyHours(1).create();
      registerTrigger_(trigger);
      setState_('auto_sync_enabled', 'true');
      return { success: true, message: 'Auto-sync is on: your views sync every hour.' };
    });
  } catch (error) {
    console.error('Error enabling auto sync:', error);
    return { success: false, error: errorText_(error) };
  }
}

function disableAutoSync() {
  try {
    return withUserLock_(function () {
      removeTriggers_(SYNC_HANDLER);
      setState_('auto_sync_enabled', 'false');
      return { success: true, message: 'Auto-sync is off.' };
    });
  } catch (error) {
    console.error('Error disabling auto sync:', error);
    return { success: false, error: errorText_(error) };
  }
}

function enableAutoSyncFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const result = enableAutoSync();
  ui.alert('Enable Auto Sync', result.success ? result.message : 'Failed to enable auto-sync: ' + result.error, ui.ButtonSet.OK);
}

function disableAutoSyncFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const result = disableAutoSync();
  ui.alert('Disable Auto Sync', result.success ? result.message : 'Failed to disable auto-sync: ' + result.error, ui.ButtonSet.OK);
}

/**
 * Time-driven handler for auto sync.
 * @param {Object} e - Trigger event
 */
function autoSyncViews(e) {
  runForTrigger_(e, SYNC_HANDLER, function () {
    try {
      const result = syncAllViewsAs_('Auto');
      logSyncActivity('ALL', 'Auto Sync', 'Auto Sync', result.success ? 'Success' : 'Error', 0, result.error || '', 0, 'Auto');
      setState_('last_sync', new Date().toISOString());
    } catch (error) {
      console.error('Error in autoSyncViews:', error);
      logSyncActivity('ALL', 'Auto Sync', 'Auto Sync', 'Error', 0, errorText_(error), 0, 'Auto');
    }
  });
}

/**
 * Scheduled distribution
 *
 * Syncs every active view on a schedule and then emails each recipient the link to the views they
 * already have access to. Distribution never grants access.
 */
function normaliseDistributionHour_(hour) {
  const parsed = parseInt(hour, 10);
  return (!isNaN(parsed) && parsed >= 0 && parsed <= 23) ? parsed : 8;
}

function getDistributionSchedule() {
  const defaults = { enabled: false, frequency: 'weekly', hour: 8 };
  try {
    const raw = getState_('distribution');
    if (!raw) return defaults;
    const stored = JSON.parse(raw);
    return {
      enabled: stored.enabled === true && hasTrigger_(DISTRIBUTION_HANDLER),
      frequency: ['daily', 'weekly', 'monthly'].indexOf(stored.frequency) !== -1 ? stored.frequency : 'weekly',
      hour: normaliseDistributionHour_(stored.hour)
    };
  } catch (error) {
    console.error('Error reading distribution schedule:', error);
    return defaults;
  }
}

/**
 * Turns scheduled distribution on or off. At most one distribution trigger exists per user and
 * spreadsheet, and it runs at the chosen hour in the spreadsheet's time zone.
 * @param {Object} config - {enabled, frequency, hour}
 */
function scheduleViewDistribution(config) {
  try {
    const options = config || {};
    const enabled = options.enabled === true;
    const frequency = ['daily', 'weekly', 'monthly'].indexOf(options.frequency) !== -1 ? options.frequency : 'weekly';
    const hour = normaliseDistributionHour_(options.hour);

    return withUserLock_(function () {
      ensureSetup_();
      const timeZone = getMasterSpreadsheet_().getSpreadsheetTimeZone();
      removeTriggers_(DISTRIBUTION_HANDLER);
      if (enabled) {
        const builder = ScriptApp.newTrigger(DISTRIBUTION_HANDLER).timeBased().inTimezone(timeZone);
        let trigger;
        if (frequency === 'daily') {
          trigger = builder.everyDays(1).atHour(hour).create();
        } else if (frequency === 'monthly') {
          trigger = builder.onMonthDay(1).atHour(hour).create();
        } else {
          trigger = builder.everyWeeks(1).onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(hour).create();
        }
        registerTrigger_(trigger);
      }
      setState_('distribution', JSON.stringify({ enabled: enabled, frequency: frequency, hour: hour }));
      return {
        success: true,
        enabled: enabled,
        message: enabled
          ? 'Views will be synced and distributed ' + frequency + ' at ' + hour + ':00 (' + timeZone + ', this spreadsheet\'s time zone).'
          : 'Scheduled distribution turned off.'
      };
    });
  } catch (error) {
    console.error('Error scheduling view distribution:', error);
    return { success: false, error: errorText_(error) };
  }
}

/**
 * Syncs every active view and emails each recipient the views shared with them.
 * @param {boolean} [syncFirst] - Whether to sync before sending (default true)
 * @param {string} [triggerType] - 'Manual' (default) or 'Auto'
 */
function distributeViews(syncFirst, triggerType) {
  const type = triggerType === 'Auto' ? 'Auto' : 'Manual';
  try {
    if (syncFirst !== false) syncAllViewsAs_(type);

    return withUserLock_(function () {
      const viewsResult = getSmartViews();
      if (!viewsResult.success) return viewsResult;

      const byRecipient = {};
      viewsResult.views.forEach(function (view) {
        if (view.Status !== 'Active') return;
        const recipient = String(view['Shared With'] || '').trim();
        if (!isValidEmail_(recipient)) return;

        let url = '';
        const viewSpreadsheetId = String(view['View Spreadsheet ID'] || '').trim();
        if (/^[A-Za-z0-9_-]+$/.test(viewSpreadsheetId)) {
          url = 'https://docs.google.com/spreadsheets/d/' + viewSpreadsheetId + '/edit';
        }
        if (!byRecipient[recipient]) byRecipient[recipient] = [];
        byRecipient[recipient].push({
          name: String(view['View Name'] || view['View ID']),
          url: url,
          columns: view['Column List'].length ? view['Column List'].join(', ') : 'All columns',
          lastSync: String(view['Last Sync'] || '')
        });
      });

      const recipients = Object.keys(byRecipient);
      let sent = 0;
      const failures = [];
      recipients.forEach(function (recipient) {
        const items = byRecipient[recipient];
        // Plain text: view names taken from the sheet cannot inject markup into the message.
        const lines = ['Your ViewPort views have been refreshed.', ''];
        items.forEach(function (item) {
          lines.push('- ' + item.name);
          lines.push('  Columns: ' + item.columns);
          if (item.lastSync) lines.push('  Last sync: ' + item.lastSync + ' (' + userTimeZone_() + ')');
          if (item.url) lines.push('  Link: ' + item.url);
          lines.push('');
        });
        lines.push('You are receiving this because these views are shared with you.');
        lines.push('--');
        lines.push('Automated message from ViewPort.');
        try {
          MailApp.sendEmail(recipient, 'ViewPort: ' + items.length + ' view' + (items.length === 1 ? '' : 's') + ' refreshed', lines.join('\n'));
          sent++;
        } catch (error) {
          failures.push(recipient + ': ' + errorText_(error));
        }
      });

      logSyncActivity('ALL', 'Distribution', 'Distribute', failures.length ? 'Partial' : 'Success', sent, failures.join('; '), 0, type);
      return {
        success: true,
        recipientCount: recipients.length,
        emailsSent: sent,
        failures: failures,
        message: recipients.length === 0
          ? 'No active view has a recipient to send to, so nothing was emailed.'
          : 'Sent ' + sent + ' of ' + recipients.length + ' distribution email(s).'
      };
    });
  } catch (error) {
    console.error('Error distributing views:', error);
    return { success: false, error: errorText_(error) };
  }
}

/**
 * Number of people the next distribution would email, for the confirmation in the sidebar.
 */
function getDistributionRecipients() {
  const result = getSmartViews();
  if (!result.success) return result;
  const seen = {};
  result.views.forEach(function (view) {
    const recipient = String(view['Shared With'] || '').trim();
    if (view.Status === 'Active' && isValidEmail_(recipient)) seen[recipient] = true;
  });
  return { success: true, recipients: Object.keys(seen) };
}

/**
 * Time-driven handler for scheduled distribution.
 * @param {Object} e - Trigger event
 */
function distributeViewsTrigger(e) {
  runForTrigger_(e, DISTRIBUTION_HANDLER, function () {
    try {
      const schedule = getDistributionSchedule();
      if (!schedule.enabled) return;
      distributeViews(true, 'Auto');
    } catch (error) {
      console.error('Error in distributeViewsTrigger:', error);
      logSyncActivity('ALL', 'Distribution', 'Distribute', 'Error', 0, errorText_(error), 0, 'Auto');
    }
  });
}

function getSystemStatus() {
  try {
    const viewsResult = getSmartViews();
    const views = viewsResult.success ? viewsResult.views : [];
    const lastSyncIso = getState_('last_sync');
    return {
      success: true,
      status: {
        autoSyncEnabled: hasTrigger_(SYNC_HANDLER),
        lastSync: lastSyncIso ? formatDateTime_(new Date(lastSyncIso)) + ' (' + userTimeZone_() + ')' : '',
        totalViews: views.length,
        activeViews: views.filter(function (v) { return v.Status === 'Active'; }).length,
        masterSheetId: getMasterSpreadsheet_().getId(),
        timeZone: userTimeZone_()
      }
    };
  } catch (error) {
    console.error('Error getting system status:', error);
    return { success: false, error: errorText_(error) };
  }
}

/**
 * Menu wrapper for syncAllViews: the sidebar API hands back a result object, which a menu item would
 * lose, so this reports the outcome either way.
 */
function syncAllViewsFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const result = syncAllViews();
  if (result && result.success === false) {
    ui.alert('Sync All Views', String(result.error || 'That did not complete.'), ui.ButtonSet.OK);
    return;
  }
  const failed = result.results.filter(function (r) { return !r.result.success; });
  ui.alert('Sync All Views', String(result.message) + (failed.length ? '\n\nProblems:\n' + failed.map(function (r) {
    return '- ' + r.viewId + ': ' + r.result.error;
  }).join('\n') : ''), ui.ButtonSet.OK);
}
