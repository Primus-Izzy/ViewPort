function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createAddonMenu()
    .addItem('Open Dashboard', 'showSidebar')
    .addItem('Setup Smart Views', 'setupSmartViews')
    .addItem('Sync All Views', 'syncAllViewsFromMenu')
    .addSeparator()
    .addItem('Enable Auto Sync', 'enableAutoSync')
    .addItem('Disable Auto Sync', 'disableAutoSync')
    .addToUi();
}

function onInstall() {
  onOpen();
}

function showSidebar() {
  const html = HtmlService.createHtmlOutputFromFile('sidebar')
    .setTitle('ViewPort Dashboard')
    .setWidth(400);
  SpreadsheetApp.getUi().showSidebar(html);
}

/**
 * ViewPort config lives in Document Properties: Script Properties are shared
 * across every user and every document of a published add-on.
 */
function getViewPortProperties_() {
  return PropertiesService.getDocumentProperties();
}

/**
 * Reads a config value, migrating it once from the legacy Script Properties store
 */
function getViewPortProperty_(key) {
  const documentProperties = getViewPortProperties_();
  const value = documentProperties.getProperty(key);
  if (value !== null) return value;

  try {
    const legacy = PropertiesService.getScriptProperties().getProperty(key);
    if (legacy !== null) {
      documentProperties.setProperty(key, legacy);
      return legacy;
    }
  } catch (error) {
    console.warn('Could not read legacy script property:', error);
  }

  return null;
}

/**
 * Returns the master spreadsheet. Time-driven triggers have no active
 * spreadsheet, so fall back to the stored master ID.
 */
function getMasterSpreadsheet_() {
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;

  const masterId = getViewPortProperty_('master_sheet_id');
  if (!masterId) {
    throw new Error('ViewPort has no stored master spreadsheet ID. Run "Setup Smart Views" once from the ViewPort menu.');
  }

  return SpreadsheetApp.openById(masterId);
}

/**
 * Normalises the requested access level to one the config sheet allows
 */
function normalizeAccessLevel_(accessLevel) {
  const level = String(accessLevel || '').trim().toLowerCase();
  return ['view', 'comment', 'edit'].indexOf(level) >= 0 ? level : 'view';
}

/**
 * Validates a single recipient email address
 */
function isValidEmail_(email) {
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(String(email || '').trim());
}

/**
 * Column-level permissions
 *
 * A view can be limited to a subset of the source sheet's columns. The columns
 * the recipient is not entitled to see are never written into the view
 * spreadsheet at all, so there is nothing for them to unhide.
 */

/** Separator used to store the chosen column list in the config sheet. */
const COLUMN_LIST_SEPARATOR = ' | ';

/**
 * Resolves the chosen column headers to their positions in the source sheet.
 * An empty or missing selection means every column, which is the behaviour
 * views had before column-level permissions existed.
 * @param {Array} headers - Header row of the source sheet
 * @param {Array<string>|string} selection - Chosen headers, or a stored string
 * @return {Array<number>} Zero-based column indexes, in source order
 */
function resolveColumnIndexes_(headers, selection) {
  let chosen = selection;

  if (typeof chosen === 'string') {
    chosen = chosen.split(COLUMN_LIST_SEPARATOR.trim()).map(function (name) { return name.trim(); });
  }

  if (!Array.isArray(chosen)) chosen = [];
  chosen = chosen.filter(function (name) { return String(name || '').trim() !== ''; });

  if (chosen.length === 0) {
    return headers.map(function (_, index) { return index; });
  }

  const wanted = {};
  chosen.forEach(function (name) { wanted[String(name).trim()] = true; });

  const indexes = [];
  headers.forEach(function (header, index) {
    if (wanted[String(header).trim()]) indexes.push(index);
  });

  return indexes;
}

/**
 * Keeps only the chosen columns of each row.
 * @param {Array<Array>} rows - Rows to narrow
 * @param {Array<number>} indexes - Zero-based column indexes to keep
 * @return {Array<Array>} Narrowed rows
 */
function projectColumns_(rows, indexes) {
  return rows.map(function (row) {
    return indexes.map(function (index) { return row[index]; });
  });
}

function setupSmartViews() {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

    // Setup Views Configuration sheet
    setupViewsConfigSheet();

    // Setup Sync Log sheet
    setupSyncLogSheet();

    // Setup User Access sheet
    setupUserAccessSheet();

    // Initialize properties (per-document, not shared across the add-on)
    const properties = getViewPortProperties_();
    properties.setProperties({
      'auto_sync_enabled': 'false',
      'last_sync': '',
      'master_sheet_id': spreadsheet.getId()
    });

    SpreadsheetApp.getUi().alert('ViewPort setup complete! You can now create smart views.');
    return { success: true };
  } catch (error) {
    console.error('Error in setupSmartViews:', error);
    SpreadsheetApp.getUi().alert('Setup failed: ' + error.toString());
    return { success: false, error: error.toString() };
  }
}

function setupViewsConfigSheet() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName('_ViewPort_Config');

  if (!sheet) {
    sheet = spreadsheet.insertSheet('_ViewPort_Config');
  } else {
    sheet.clear();
  }

  const headers = [
    'View ID', 'View Name', 'Source Sheet', 'Filter Column', 'Filter Value',
    'Filter Type', 'Shared With', 'View Spreadsheet ID', 'Status',
    'Created Date', 'Last Sync', 'Notes', 'Included Columns'
  ];

  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#607D8B').setFontColor('white');

  // Set column widths
  sheet.setColumnWidth(1, 100);  // View ID
  sheet.setColumnWidth(2, 150);  // View Name
  sheet.setColumnWidth(3, 120);  // Source Sheet
  sheet.setColumnWidth(4, 120);  // Filter Column
  sheet.setColumnWidth(5, 150);  // Filter Value
  sheet.setColumnWidth(6, 100);  // Filter Type
  sheet.setColumnWidth(7, 200);  // Shared With
  sheet.setColumnWidth(8, 200);  // View Spreadsheet ID
  sheet.setColumnWidth(9, 100);  // Status
  sheet.setColumnWidth(10, 120); // Created Date
  sheet.setColumnWidth(11, 120); // Last Sync
  sheet.setColumnWidth(12, 150); // Notes
  sheet.setColumnWidth(13, 220); // Included Columns

  // Add data validation for filter types
  const filterTypeRange = sheet.getRange('F:F');
  const filterTypeValidation = SpreadsheetApp.newDataValidation()
    .requireValueInList(['equals', 'contains', 'starts_with', 'ends_with', 'not_equals', 'greater_than', 'less_than'])
    .build();
  filterTypeRange.setDataValidation(filterTypeValidation);

  // Add data validation for status
  const statusRange = sheet.getRange('I:I');
  const statusValidation = SpreadsheetApp.newDataValidation()
    .requireValueInList(['Active', 'Inactive', 'Error', 'Syncing'])
    .build();
  statusRange.setDataValidation(statusValidation);

  sheet.setFrozenRows(1);
  sheet.hideSheet();
}

function setupSyncLogSheet() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName('_ViewPort_SyncLog');

  if (!sheet) {
    sheet = spreadsheet.insertSheet('_ViewPort_SyncLog');
  } else {
    sheet.clear();
  }

  const headers = [
    'Timestamp', 'View ID', 'View Name', 'Action', 'Status', 'Records Synced',
    'Error Message', 'Duration (ms)', 'Trigger Type'
  ];

  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#FF9800').setFontColor('white');

  // Set column widths
  sheet.setColumnWidth(1, 150);  // Timestamp
  sheet.setColumnWidth(2, 100);  // View ID
  sheet.setColumnWidth(3, 150);  // View Name
  sheet.setColumnWidth(4, 100);  // Action
  sheet.setColumnWidth(5, 100);  // Status
  sheet.setColumnWidth(6, 120);  // Records Synced
  sheet.setColumnWidth(7, 200);  // Error Message
  sheet.setColumnWidth(8, 100);  // Duration
  sheet.setColumnWidth(9, 100);  // Trigger Type

  sheet.setFrozenRows(1);
  sheet.hideSheet();
}

function setupUserAccessSheet() {
  const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = spreadsheet.getSheetByName('_ViewPort_UserAccess');

  if (!sheet) {
    sheet = spreadsheet.insertSheet('_ViewPort_UserAccess');
  } else {
    sheet.clear();
  }

  const headers = [
    'User Email', 'View ID', 'Access Level', 'Granted Date', 'Last Access',
    'Status', 'Notes'
  ];

  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#4CAF50').setFontColor('white');

  // Set column widths
  sheet.setColumnWidth(1, 200);  // User Email
  sheet.setColumnWidth(2, 100);  // View ID
  sheet.setColumnWidth(3, 100);  // Access Level
  sheet.setColumnWidth(4, 120);  // Granted Date
  sheet.setColumnWidth(5, 120);  // Last Access
  sheet.setColumnWidth(6, 100);  // Status
  sheet.setColumnWidth(7, 150);  // Notes

  // Add data validation for access levels
  const accessRange = sheet.getRange('C:C');
  const accessValidation = SpreadsheetApp.newDataValidation()
    .requireValueInList(['view', 'edit', 'comment'])
    .build();
  accessRange.setDataValidation(accessValidation);

  sheet.setFrozenRows(1);
  sheet.hideSheet();
}

function createSmartView(viewData) {
  try {
    const startTime = new Date().getTime();
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const configSheet = spreadsheet.getSheetByName('_ViewPort_Config');

    if (!configSheet) {
      return { success: false, error: 'ViewPort not configured. Please run setup first.' };
    }

    // Sharing is opt-in and defaults to view-only. The sidebar must send an
    // explicit confirmation before any data leaves this spreadsheet.
    const sharedWith = String(viewData.sharedWith || '').trim();
    const accessLevel = normalizeAccessLevel_(viewData.accessLevel);

    if (sharedWith) {
      if (!isValidEmail_(sharedWith)) {
        return { success: false, error: 'Enter a single valid email address to share with: ' + sharedWith };
      }
      if (viewData.shareConfirmed !== true) {
        return { success: false, error: 'Sharing was not confirmed. Confirm the recipient and access level before creating the view.' };
      }
    }

    // Generate view ID
    const viewId = 'VIEW-' + Utilities.formatDate(new Date(), userTimeZone_(), 'yyyyMMdd-HHmmss');

    // Get source sheet
    const sourceSheet = spreadsheet.getSheetByName(viewData.sourceSheet);
    if (!sourceSheet) {
      return { success: false, error: 'Source sheet not found: ' + viewData.sourceSheet };
    }

    // Create new spreadsheet for the view
    const viewSpreadsheet = SpreadsheetApp.create(viewData.viewName);
    const viewSheetId = viewSpreadsheet.getId();

    // Get the default sheet and rename it
    const viewSheet = viewSpreadsheet.getSheets()[0];
    viewSheet.setName(viewData.sourceSheet);

    // Copy headers from source sheet, limited to the columns this view may show
    const sourceData = sourceSheet.getDataRange().getValues();
    const sourceHeaders = sourceData[0];
    const columnIndexes = resolveColumnIndexes_(sourceHeaders, viewData.columns);

    if (columnIndexes.length === 0) {
      return { success: false, error: 'None of the chosen columns exist in the source sheet, so the view would be empty.' };
    }

    const headers = columnIndexes.map(function (index) { return sourceHeaders[index]; });
    viewSheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    viewSheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#607D8B').setFontColor('white');

    // Apply filter, then drop the columns the recipient is not entitled to see.
    // Excluded columns are never written into the view spreadsheet at all.
    const filteredData = projectColumns_(
      applyFilter(sourceData, viewData.filterColumn, viewData.filterValue, viewData.filterType),
      columnIndexes
    );

    if (filteredData.length > 0) {
      viewSheet.getRange(2, 1, filteredData.length, headers.length).setValues(filteredData);
    }

    // Share the view at the confirmed access level (view-only unless the
    // creator explicitly chose otherwise)
    let shareError = '';
    if (sharedWith) {
      try {
        const viewFile = DriveApp.getFileById(viewSheetId);
        if (accessLevel === 'edit') {
          viewFile.addEditor(sharedWith);
        } else if (accessLevel === 'comment') {
          viewFile.addCommenter(sharedWith);
        } else {
          viewFile.addViewer(sharedWith);
        }
      } catch (error) {
        shareError = error.toString();
        console.warn('Could not share with user:', error);
      }
    }

    // Record the view configuration
    const configRow = [
      viewId,
      viewData.viewName,
      viewData.sourceSheet,
      viewData.filterColumn,
      viewData.filterValue,
      viewData.filterType,
      sharedWith,
      viewSheetId,
      'Active',
      new Date(),
      new Date(),
      viewData.notes || '',
      headers.join(COLUMN_LIST_SEPARATOR)
    ];

    const lastRow = configSheet.getLastRow();
    configSheet.getRange(lastRow + 1, 1, 1, configRow.length).setValues([configRow]);

    // Log the creation
    logSyncActivity(viewId, viewData.viewName, 'Create', 'Success', filteredData.length, '', new Date().getTime() - startTime, 'Manual');

    // Record user access
    if (sharedWith && !shareError) {
      recordUserAccess(sharedWith, viewId, accessLevel);
    }

    return {
      success: true,
      viewId: viewId,
      spreadsheetUrl: viewSpreadsheet.getUrl(),
      recordsShared: filteredData.length,
      columnsShared: headers,
      columnsHidden: sourceHeaders.length - headers.length,
      sharedWith: sharedWith,
      accessLevel: sharedWith ? accessLevel : '',
      shareError: shareError
    };
  } catch (error) {
    console.error('Error in createSmartView:', error);
    logSyncActivity(viewData.viewName || 'Unknown', '', 'Create', 'Error', 0, error.toString(), 0, 'Manual');
    return { success: false, error: error.toString() };
  }
}

function applyFilter(data, filterColumn, filterValue, filterType) {
  if (!data || data.length <= 1) return [];

  const headers = data[0];
  const columnIndex = headers.indexOf(filterColumn);

  if (columnIndex === -1) {
    throw new Error('Filter column not found: ' + filterColumn);
  }

  const filteredRows = [];
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    const cellValue = String(row[columnIndex] || '').toLowerCase();
    const filterVal = String(filterValue || '').toLowerCase();

    let matches = false;
    switch (filterType) {
      case 'equals':
        matches = cellValue === filterVal;
        break;
      case 'contains':
        matches = cellValue.includes(filterVal);
        break;
      case 'starts_with':
        matches = cellValue.startsWith(filterVal);
        break;
      case 'ends_with':
        matches = cellValue.endsWith(filterVal);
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

    if (matches) {
      filteredRows.push(row);
    }
  }

  return filteredRows;
}

function syncSmartView(viewId) {
  const startTime = new Date().getTime();
  try {
    const spreadsheet = getMasterSpreadsheet_();
    const configSheet = spreadsheet.getSheetByName('_ViewPort_Config');

    if (!configSheet) {
      return { success: false, error: 'ViewPort not configured.' };
    }

    // Find the view configuration
    const configData = configSheet.getDataRange().getValues();
    const viewRow = configData.find(row => row[0] === viewId);

    if (!viewRow) {
      return { success: false, error: 'View not found: ' + viewId };
    }

    const [, viewName, sourceSheetName, filterColumn, filterValue, filterType, sharedWith, viewSpreadsheetId, status] = viewRow;
    // Column 13 holds the columns this view is allowed to show. Views created
    // before column-level permissions existed leave it blank, meaning all.
    const includedColumns = viewRow.length > 12 ? viewRow[12] : '';

    if (status !== 'Active') {
      return { success: false, error: 'View is not active: ' + viewName };
    }

    // Update status to syncing
    updateViewStatus(viewId, 'Syncing');

    // Get source data
    const sourceSheet = spreadsheet.getSheetByName(sourceSheetName);
    if (!sourceSheet) {
      updateViewStatus(viewId, 'Error');
      return { success: false, error: 'Source sheet not found: ' + sourceSheetName };
    }

    const sourceData = sourceSheet.getDataRange().getValues();
    const sourceHeaders = sourceData[0];
    const columnIndexes = resolveColumnIndexes_(sourceHeaders, includedColumns);

    if (columnIndexes.length === 0) {
      updateViewStatus(viewId, 'Error');
      return { success: false, error: 'None of this view\'s columns exist in the source sheet any more.' };
    }

    const headers = columnIndexes.map(function (index) { return sourceHeaders[index]; });

    // Get view spreadsheet
    let viewSpreadsheet;
    try {
      viewSpreadsheet = SpreadsheetApp.openById(viewSpreadsheetId);
    } catch (error) {
      updateViewStatus(viewId, 'Error');
      return { success: false, error: 'Cannot access view spreadsheet: ' + error.toString() };
    }

    const viewSheet = viewSpreadsheet.getSheets()[0];

    // Clear existing data (except headers)
    if (viewSheet.getLastRow() > 1) {
      viewSheet.getRange(2, 1, viewSheet.getLastRow() - 1, viewSheet.getLastColumn()).clear();
    }

    // Rewrite the header row: the permitted column set decides its width, and a
    // stale wider header would misrepresent what the view contains.
    viewSheet.getRange(1, 1, 1, headers.length).setValues([headers]);

    // Apply filter, then drop the columns this view may not show
    const filteredData = projectColumns_(
      applyFilter(sourceData, filterColumn, filterValue, filterType),
      columnIndexes
    );

    if (filteredData.length > 0) {
      viewSheet.getRange(2, 1, filteredData.length, headers.length).setValues(filteredData);
    }

    // Update last sync time
    updateLastSync(viewId);
    updateViewStatus(viewId, 'Active');

    // Log the sync
    logSyncActivity(viewId, viewName, 'Sync', 'Success', filteredData.length, '', new Date().getTime() - startTime, 'Manual');

    return {
      success: true,
      recordsSynced: filteredData.length,
      lastSync: new Date()
    };
  } catch (error) {
    console.error('Error in syncSmartView:', error);
    updateViewStatus(viewId, 'Error');
    logSyncActivity(viewId, '', 'Sync', 'Error', 0, error.toString(), new Date().getTime() - startTime, 'Manual');
    return { success: false, error: error.toString() };
  }
}

function syncAllViews() {
  try {
    const spreadsheet = getMasterSpreadsheet_();
    const configSheet = spreadsheet.getSheetByName('_ViewPort_Config');

    if (!configSheet) {
      return { success: false, error: 'ViewPort not configured.' };
    }

    const configData = configSheet.getDataRange().getValues();
    const activeViews = configData.slice(1).filter(row => row[8] === 'Active');

    const results = [];
    for (const viewRow of activeViews) {
      const viewId = viewRow[0];
      const result = syncSmartView(viewId);
      results.push({ viewId, result });
    }

    const successCount = results.filter(r => r.result.success).length;
    const totalCount = results.length;

    return {
      success: true,
      message: `Synced ${successCount} of ${totalCount} views`,
      results: results
    };
  } catch (error) {
    console.error('Error in syncAllViews:', error);
    return { success: false, error: error.toString() };
  }
}

function getSmartViews() {
  try {
    const spreadsheet = getMasterSpreadsheet_();
    const configSheet = spreadsheet.getSheetByName('_ViewPort_Config');

    if (!configSheet) {
      return { success: false, error: 'ViewPort not configured.' };
    }

    const data = configSheet.getDataRange().getValues();
    const headers = data[0];
    const views = data.slice(1).map(row => {
      const view = {};
      headers.forEach((header, index) => {
        view[header] = row[index];
      });
      return view;
    });

    return { success: true, views: views };
  } catch (error) {
    console.error('Error in getSmartViews:', error);
    return { success: false, error: error.toString() };
  }
}

function deleteSmartView(viewId) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const configSheet = spreadsheet.getSheetByName('_ViewPort_Config');

    if (!configSheet) {
      return { success: false, error: 'ViewPort not configured.' };
    }

    // Find and delete the view
    const data = configSheet.getDataRange().getValues();
    const viewIndex = data.findIndex(row => row[0] === viewId);

    if (viewIndex === -1) {
      return { success: false, error: 'View not found.' };
    }

    const viewRow = data[viewIndex];
    const viewSpreadsheetId = String(viewRow[7] || '').trim();
    const viewName = String(viewRow[1] || '').trim();

    // The config sheet is only hidden, not protected: anyone who can edit the
    // master spreadsheet can retype column H. Before trashing anything, confirm
    // the file really is the view ViewPort created — its name must still match
    // the recorded view name.
    let trashed = false;
    let trashNote = '';

    if (!/^[A-Za-z0-9_-]+$/.test(viewSpreadsheetId)) {
      trashNote = 'Recorded spreadsheet ID is not a valid Drive file ID; nothing was trashed.';
    } else if (!viewName) {
      trashNote = 'The view has no recorded name to verify against; nothing was trashed.';
    } else {
      try {
        const viewFile = DriveApp.getFileById(viewSpreadsheetId);
        if (viewFile.getName() !== viewName) {
          trashNote = `Refused to trash file "${viewFile.getName()}": it does not match the recorded view name "${viewName}".`;
        } else {
          viewFile.setTrashed(true);
          trashed = true;
        }
      } catch (error) {
        trashNote = 'Could not open the view spreadsheet: ' + error.toString();
        console.warn('Could not delete view spreadsheet:', error);
      }
    }

    // Remove the configuration row
    configSheet.deleteRow(viewIndex + 1);

    // Log the deletion
    logSyncActivity(viewId, viewName, 'Delete', trashed ? 'Success' : 'Partial', 0, trashNote, 0, 'Manual');

    return {
      success: true,
      fileTrashed: trashed,
      message: trashed
        ? 'View removed and its spreadsheet moved to trash.'
        : 'View removed from ViewPort. ' + trashNote
    };
  } catch (error) {
    console.error('Error in deleteSmartView:', error);
    return { success: false, error: error.toString() };
  }
}

function updateViewStatus(viewId, status) {
  try {
    const spreadsheet = getMasterSpreadsheet_();
    const configSheet = spreadsheet.getSheetByName('_ViewPort_Config');

    const data = configSheet.getDataRange().getValues();
    const viewIndex = data.findIndex(row => row[0] === viewId);

    if (viewIndex !== -1) {
      configSheet.getRange(viewIndex + 1, 9).setValue(status);
    }
  } catch (error) {
    console.error('Error updating view status:', error);
  }
}

function updateLastSync(viewId) {
  try {
    const spreadsheet = getMasterSpreadsheet_();
    const configSheet = spreadsheet.getSheetByName('_ViewPort_Config');

    const data = configSheet.getDataRange().getValues();
    const viewIndex = data.findIndex(row => row[0] === viewId);

    if (viewIndex !== -1) {
      configSheet.getRange(viewIndex + 1, 11).setValue(new Date());
    }
  } catch (error) {
    console.error('Error updating last sync:', error);
  }
}

/**
 * Returns the most recent sync log entries, newest first, for the dashboard's
 * Recent Activity panel.
 */
function getRecentActivity(limit) {
  try {
    const spreadsheet = getMasterSpreadsheet_();
    const logSheet = spreadsheet.getSheetByName('_ViewPort_SyncLog');

    if (!logSheet) {
      return { success: true, activity: [] };
    }

    const lastRow = logSheet.getLastRow();
    if (lastRow <= 1) {
      return { success: true, activity: [] };
    }

    const max = limit && limit > 0 ? limit : 10;
    const startRow = Math.max(2, lastRow - max + 1);
    const rows = logSheet.getRange(startRow, 1, lastRow - startRow + 1, 9).getValues();

    const activity = rows.map(function (row) {
      const timestamp = row[0] instanceof Date ? row[0].toLocaleString() : String(row[0] || '');
      return {
        timestamp: timestamp,
        viewName: row[2],
        action: row[3],
        status: row[4],
        recordsSynced: row[5],
        errorMessage: row[6],
        triggerType: row[8]
      };
    }).reverse();

    return { success: true, activity: activity };

  } catch (error) {
    return { success: false, error: error.toString() };
  }
}

function logSyncActivity(viewId, viewName, action, status, recordsCount, errorMessage, duration, triggerType) {
  try {
    const spreadsheet = getMasterSpreadsheet_();
    const logSheet = spreadsheet.getSheetByName('_ViewPort_SyncLog');

    if (!logSheet) return;

    const logRow = [
      new Date(),
      viewId,
      viewName,
      action,
      status,
      recordsCount,
      errorMessage,
      duration,
      triggerType
    ];

    const lastRow = logSheet.getLastRow();
    logSheet.getRange(lastRow + 1, 1, 1, logRow.length).setValues([logRow]);

    // Keep only last 1000 log entries
    if (lastRow > 1000) {
      logSheet.deleteRows(2, lastRow - 1000);
    }
  } catch (error) {
    console.error('Error logging sync activity:', error);
  }
}

function recordUserAccess(userEmail, viewId, accessLevel) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const accessSheet = spreadsheet.getSheetByName('_ViewPort_UserAccess');

    if (!accessSheet) return;

    const accessRow = [
      userEmail,
      viewId,
      accessLevel,
      new Date(),
      '',
      'Active',
      ''
    ];

    const lastRow = accessSheet.getLastRow();
    accessSheet.getRange(lastRow + 1, 1, 1, accessRow.length).setValues([accessRow]);
  } catch (error) {
    console.error('Error recording user access:', error);
  }
}

function getAvailableSheets() {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheets = spreadsheet.getSheets();

    const sheetNames = sheets
      .filter(sheet => !sheet.getName().startsWith('_ViewPort_'))
      .map(sheet => sheet.getName());

    return { success: true, sheets: sheetNames };
  } catch (error) {
    console.error('Error getting available sheets:', error);
    return { success: false, error: error.toString() };
  }
}

function getSheetColumns(sheetName) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = spreadsheet.getSheetByName(sheetName);

    if (!sheet) {
      return { success: false, error: 'Sheet not found: ' + sheetName };
    }

    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    const columns = headers.filter(header => header !== '');

    return { success: true, columns: columns };
  } catch (error) {
    console.error('Error getting sheet columns:', error);
    return { success: false, error: error.toString() };
  }
}

function enableAutoSync() {
  try {
    // Delete existing triggers
    const triggers = ScriptApp.getProjectTriggers();
    triggers.forEach(trigger => {
      if (trigger.getHandlerFunction() === 'autoSyncViews') {
        ScriptApp.deleteTrigger(trigger);
      }
    });

    // Create new hourly trigger
    ScriptApp.newTrigger('autoSyncViews')
      .timeBased()
      .everyHours(1)
      .create();

    // Remember the master spreadsheet so trigger runs can find it
    getViewPortProperties_().setProperties({
      'auto_sync_enabled': 'true',
      'master_sheet_id': SpreadsheetApp.getActiveSpreadsheet().getId()
    });

    SpreadsheetApp.getUi().alert('Auto-sync enabled! Views will sync every hour.');
    return { success: true };
  } catch (error) {
    console.error('Error enabling auto sync:', error);
    SpreadsheetApp.getUi().alert('Failed to enable auto-sync: ' + error.toString());
    return { success: false, error: error.toString() };
  }
}

function disableAutoSync() {
  try {
    // Delete triggers
    const triggers = ScriptApp.getProjectTriggers();
    triggers.forEach(trigger => {
      if (trigger.getHandlerFunction() === 'autoSyncViews') {
        ScriptApp.deleteTrigger(trigger);
      }
    });

    // Update properties
    getViewPortProperties_().setProperty('auto_sync_enabled', 'false');

    SpreadsheetApp.getUi().alert('Auto-sync disabled.');
    return { success: true };
  } catch (error) {
    console.error('Error disabling auto sync:', error);
    return { success: false, error: error.toString() };
  }
}

function autoSyncViews() {
  try {
    const result = syncAllViews();
    logSyncActivity('ALL', 'Auto Sync', 'Auto Sync', result.success ? 'Success' : 'Error', 0, result.error || '', 0, 'Auto');

    // Update last sync time
    getViewPortProperties_().setProperty('last_sync', new Date().toString());
  } catch (error) {
    console.error('Error in autoSyncViews:', error);
    logSyncActivity('ALL', 'Auto Sync', 'Auto Sync', 'Error', 0, error.toString(), 0, 'Auto');
  }
}

/**
 * Scheduled distribution
 *
 * Syncs every active view on a schedule and then emails each recipient the link
 * to the views they already have access to. Distribution never grants access:
 * it only tells people about views they were already shared on, so the
 * view-only-by-default sharing rule is untouched.
 */

const DISTRIBUTION_HANDLER = 'distributeViewsTrigger';
const DISTRIBUTION_KEY = 'viewport_distribution';

/**
 * Clamps an hour of day, defaulting to 8.
 * @param {*} hour - Candidate hour
 * @return {number} Hour between 0 and 23
 */
function normaliseDistributionHour_(hour) {
  const parsed = parseInt(hour, 10);
  return (!isNaN(parsed) && parsed >= 0 && parsed <= 23) ? parsed : 8;
}

/**
 * Reads the distribution schedule for this document.
 * @return {Object} {enabled, frequency, hour}
 */
function getDistributionSchedule() {
  const defaults = { enabled: false, frequency: 'weekly', hour: 8 };

  try {
    const raw = getViewPortProperty_(DISTRIBUTION_KEY);
    if (!raw) return defaults;

    const stored = JSON.parse(raw);
    return {
      enabled: stored.enabled === true,
      frequency: ['daily', 'weekly', 'monthly'].indexOf(stored.frequency) !== -1 ? stored.frequency : 'weekly',
      hour: normaliseDistributionHour_(stored.hour)
    };
  } catch (error) {
    console.error('Error reading distribution schedule:', error);
    return defaults;
  }
}

/**
 * Turns scheduled distribution on or off. Exactly one trigger for the handler
 * exists at a time.
 * @param {Object} config - {enabled, frequency, hour}
 * @return {Object} Result object
 */
function scheduleViewDistribution(config) {
  try {
    const options = config || {};
    const enabled = options.enabled === true;
    const frequency = ['daily', 'weekly', 'monthly'].indexOf(options.frequency) !== -1 ? options.frequency : 'weekly';
    const hour = normaliseDistributionHour_(options.hour);

    ScriptApp.getProjectTriggers().forEach(function (trigger) {
      if (trigger.getHandlerFunction() === DISTRIBUTION_HANDLER) {
        ScriptApp.deleteTrigger(trigger);
      }
    });

    if (enabled) {
      if (frequency === 'daily') {
        ScriptApp.newTrigger(DISTRIBUTION_HANDLER).timeBased().everyDays(1).atHour(hour).create();
      } else if (frequency === 'monthly') {
        ScriptApp.newTrigger(DISTRIBUTION_HANDLER).timeBased().onMonthDay(1).atHour(hour).create();
      } else {
        ScriptApp.newTrigger(DISTRIBUTION_HANDLER).timeBased().everyWeeks(1).onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(hour).create();
      }
    }

    const properties = getViewPortProperties_();
    properties.setProperty(DISTRIBUTION_KEY, JSON.stringify({ enabled: enabled, frequency: frequency, hour: hour }));

    // A trigger run has no active spreadsheet, so remember which one to open.
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) properties.setProperty('master_sheet_id', active.getId());

    return {
      success: true,
      enabled: enabled,
      message: enabled
        ? `Views will be synced and distributed ${frequency} at ${hour}:00 in this spreadsheet's time zone.`
        : 'Scheduled distribution turned off.'
    };

  } catch (error) {
    console.error('Error scheduling view distribution:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Syncs every active view and emails each recipient a list of the views they
 * have access to, with links.
 * @param {boolean} [syncFirst] - Whether to sync before sending (default true)
 * @return {Object} Result object
 */
function distributeViews(syncFirst) {
  try {
    if (syncFirst !== false) {
      syncAllViews();
    }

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
        try {
          url = SpreadsheetApp.openById(viewSpreadsheetId).getUrl();
        } catch (error) {
          console.warn('Could not read the URL of view ' + view['View ID'] + ':', error);
        }
      }

      if (!byRecipient[recipient]) byRecipient[recipient] = [];
      byRecipient[recipient].push({
        name: String(view['View Name'] || view['View ID']),
        url: url,
        columns: String(view['Included Columns'] || 'All columns'),
        lastSync: String(view['Last Sync'] || '')
      });
    });

    const recipients = Object.keys(byRecipient);
    let sent = 0;
    const failures = [];

    recipients.forEach(function (recipient) {
      const items = byRecipient[recipient];

      // Plain text: nothing here is interpreted as markup, so view names taken
      // from the sheet cannot inject anything into the message.
      const lines = [
        'Your ViewPort views have been refreshed.',
        ''
      ];

      items.forEach(function (item) {
        lines.push('- ' + item.name);
        lines.push('  Columns: ' + item.columns);
        if (item.url) lines.push('  Link: ' + item.url);
        lines.push('');
      });

      lines.push('You are receiving this because these views are shared with you.');
      lines.push('--');
      lines.push('Automated message from ViewPort.');

      try {
        MailApp.sendEmail(recipient, `ViewPort: ${items.length} view${items.length === 1 ? '' : 's'} refreshed`, lines.join('\n'));
        sent++;
      } catch (error) {
        failures.push(recipient + ': ' + error.toString());
      }
    });

    logSyncActivity('ALL', 'Distribution', 'Distribute', failures.length ? 'Partial' : 'Success', sent, failures.join('; '), 0, 'Manual');

    return {
      success: true,
      recipientCount: recipients.length,
      emailsSent: sent,
      failures: failures,
      message: recipients.length === 0
        ? 'No active view has a recipient to send to, so nothing was emailed.'
        : `Sent ${sent} of ${recipients.length} distribution email(s).`
    };

  } catch (error) {
    console.error('Error distributing views:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Time-driven handler for scheduled distribution.
 */
function distributeViewsTrigger() {
  try {
    const schedule = getDistributionSchedule();
    if (!schedule.enabled) return;

    const result = distributeViews(true);
    logSyncActivity('ALL', 'Distribution', 'Distribute', result.success ? 'Success' : 'Error', result.emailsSent || 0, result.error || '', 0, 'Auto');
  } catch (error) {
    console.error('Error in distributeViewsTrigger:', error);
    logSyncActivity('ALL', 'Distribution', 'Distribute', 'Error', 0, error.toString(), 0, 'Auto');
  }
}

function getSystemStatus() {
  try {
    const autoSyncEnabled = getViewPortProperty_('auto_sync_enabled') === 'true';
    const lastSync = getViewPortProperty_('last_sync');

    const viewsResult = getSmartViews();
    const totalViews = viewsResult.success ? viewsResult.views.length : 0;
    const activeViews = viewsResult.success ? viewsResult.views.filter(v => v.Status === 'Active').length : 0;

    return {
      success: true,
      status: {
        autoSyncEnabled,
        lastSync,
        totalViews,
        activeViews,
        masterSheetId: getViewPortProperty_('master_sheet_id')
      }
    };
  } catch (error) {
    console.error('Error getting system status:', error);
    return { success: false, error: error.toString() };
  }
}

/**
 * Menu wrapper for syncAllViews.
 *
 * syncAllViews is a sidebar API function: it hands a result object back to
 * google.script.run. Wired straight to a menu item that object went nowhere,
 * so clicking "Sync All Views" did nothing the user could see, including
 * when it failed. This reports the outcome either way.
 */
function syncAllViewsFromMenu() {
  var ui = SpreadsheetApp.getUi();
  var result;

  try {
    result = syncAllViews();
  } catch (error) {
    ui.alert('Sync All Views', 'That did not finish: ' + (error && error.message ? error.message : error), ui.ButtonSet.OK);
    return;
  }

  // A declined confirmation is the user's own answer, not something to report back at them.
  if (result && result.cancelled) return;

  if (result && result.success === false) {
    ui.alert('Sync All Views', String(result.error || result.message || 'That did not complete.'), ui.ButtonSet.OK);
    return;
  }

  var note = result && (result.message || result.summary);
  ui.alert('Sync All Views', String(note || 'Done.'), ui.ButtonSet.OK);
}


/**
 * The timezone the user is actually looking at.
 *
 * Session.getScriptTimeZone() returns whatever the manifest pins, which is one
 * fixed zone for everyone. Rendering a date with it shows the wrong time to
 * every user outside that zone, and near midnight the wrong DAY — a wrong
 * invoice date, a wrong due date. The spreadsheet's own timezone is the one the
 * user set and the one the sheet displays, so dates are rendered in that.
 *
 * The script zone is used only where there is no active spreadsheet at all (an
 * installable trigger, an API execution), because nothing better exists there.
 */
function userTimeZone_() {
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (ss) return ss.getSpreadsheetTimeZone();
  } catch (error) {
    // no active spreadsheet; fall back below
  }
  return Session.getScriptTimeZone();
}
