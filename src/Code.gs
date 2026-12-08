function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('ViewPort')
    .addItem('Open Dashboard', 'showSidebar')
    .addItem('Setup Smart Views', 'setupSmartViews')
    .addItem('Sync All Views', 'syncAllViews')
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

function setupSmartViews() {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();

    // Setup Views Configuration sheet
    setupViewsConfigSheet();

    // Setup Sync Log sheet
    setupSyncLogSheet();

    // Setup User Access sheet
    setupUserAccessSheet();

    // Initialize properties
    const properties = PropertiesService.getScriptProperties();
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
    'Created Date', 'Last Sync', 'Notes'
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

    // Generate view ID
    const viewId = 'VIEW-' + Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyyMMdd-HHmmss');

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

    // Copy headers from source sheet
    const sourceData = sourceSheet.getDataRange().getValues();
    const headers = sourceData[0];
    viewSheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    viewSheet.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#607D8B').setFontColor('white');

    // Apply filter and copy data
    const filteredData = applyFilter(sourceData, viewData.filterColumn, viewData.filterValue, viewData.filterType);

    if (filteredData.length > 0) {
      viewSheet.getRange(2, 1, filteredData.length, headers.length).setValues(filteredData);
    }

    // Share the view with specified user
    try {
      DriveApp.getFileById(viewSheetId).addEditor(viewData.sharedWith);
    } catch (shareError) {
      console.warn('Could not share with user:', shareError);
    }

    // Record the view configuration
    const configRow = [
      viewId,
      viewData.viewName,
      viewData.sourceSheet,
      viewData.filterColumn,
      viewData.filterValue,
      viewData.filterType,
      viewData.sharedWith,
      viewSheetId,
      'Active',
      new Date(),
      new Date(),
      viewData.notes || ''
    ];

    const lastRow = configSheet.getLastRow();
    configSheet.getRange(lastRow + 1, 1, 1, configRow.length).setValues([configRow]);

    // Log the creation
    logSyncActivity(viewId, viewData.viewName, 'Create', 'Success', filteredData.length, '', new Date().getTime() - startTime, 'Manual');

    // Record user access
    recordUserAccess(viewData.sharedWith, viewId, 'edit');

    return {
      success: true,
      viewId: viewId,
      spreadsheetUrl: viewSpreadsheet.getUrl(),
      recordsShared: filteredData.length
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
  try {
    const startTime = new Date().getTime();
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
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
    const headers = sourceData[0];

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

    // Apply filter and update data
    const filteredData = applyFilter(sourceData, filterColumn, filterValue, filterType);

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
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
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
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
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
    const viewSpreadsheetId = viewRow[7];
    const viewName = viewRow[1];

    // Try to delete the view spreadsheet
    try {
      DriveApp.getFileById(viewSpreadsheetId).setTrashed(true);
    } catch (error) {
      console.warn('Could not delete view spreadsheet:', error);
    }

    // Remove the configuration row
    configSheet.deleteRow(viewIndex + 1);

    // Log the deletion
    logSyncActivity(viewId, viewName, 'Delete', 'Success', 0, '', 0, 'Manual');

    return { success: true };
  } catch (error) {
    console.error('Error in deleteSmartView:', error);
    return { success: false, error: error.toString() };
  }
}

function updateViewStatus(viewId, status) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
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
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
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

function logSyncActivity(viewId, viewName, action, status, recordsCount, errorMessage, duration, triggerType) {
  try {
    const spreadsheet = SpreadsheetApp.getActiveSpreadsheet();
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

    // Update properties
    PropertiesService.getScriptProperties().setProperty('auto_sync_enabled', 'true');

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
    PropertiesService.getScriptProperties().setProperty('auto_sync_enabled', 'false');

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
    PropertiesService.getScriptProperties().setProperty('last_sync', new Date().toString());
  } catch (error) {
    console.error('Error in autoSyncViews:', error);
    logSyncActivity('ALL', 'Auto Sync', 'Auto Sync', 'Error', 0, error.toString(), 0, 'Auto');
  }
}

function getSystemStatus() {
  try {
    const properties = PropertiesService.getScriptProperties();
    const autoSyncEnabled = properties.getProperty('auto_sync_enabled') === 'true';
    const lastSync = properties.getProperty('last_sync');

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
        masterSheetId: properties.getProperty('master_sheet_id')
      }
    };
  } catch (error) {
    console.error('Error getting system status:', error);
    return { success: false, error: error.toString() };
  }
}