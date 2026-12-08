# Changelog

## 1.1.0 - 2026-12-08

### Fixed

- Running Setup Smart Views twice no longer erases every view, log and access record; a sheet with
  one of the `_ViewPort_*` names that ViewPort did not create is never overwritten.
- Syncing, deleting or removing access never touches a spreadsheet that ViewPort did not create: the
  view must carry ViewPort's ownership note (views made by 1.0 are recognised by name and header).
  Before, an edited spreadsheet id in the hidden config sheet could make a sync clear any
  spreadsheet the user could open.
- The Manage Views tab and sync results no longer arrive as `null` in the sidebar (Dates were
  returned); dates and times use the spreadsheet's time zone.
- Auto-sync and scheduled distribution work when run by their time-driven triggers (state is kept in
  per-user properties, not Document Properties), keep one trigger per user and spreadsheet without
  deleting the triggers of other spreadsheets, and run at the chosen hour in the spreadsheet's time
  zone.
- Text starting with =, +, - or @ is stored and copied as text, never as a formula (view names,
  filter values, notes, log messages, copied cells and headers).
- A filter of "equals 0" works, dates and numeric headers can be filtered, and views with the same
  creation second no longer share an id.
- Invalid input is refused before a spreadsheet is created, so no stray files are left in Drive.
- A sync removes header cells of columns that are no longer permitted; "all columns" views follow
  new columns, restricted views do not.
- Choosing an empty source sheet no longer throws; creating a view before setup works.
- The `startTime` ReferenceError that hid every sync error (fixed in the owner's build, kept).
- The sidebar no longer breaks on a view id with a quote in it, shows the result of "Sync All Views
  Now" on the dashboard, and fits 300 px.

### Added

- Column-level permissions: choose the columns a view includes; the others are never written into it.
- Sharing is optional, view-only by default, and needs an explicit confirmation (the original
  always added an editor).
- Scheduled distribution: daily, weekly or monthly sync plus an email with the links to each
  recipient (never grants access).
- Recent Activity panel on the dashboard, `onInstall`, and a menu wrapper that reports the outcome
  of Sync All Views.
- Revoke access: removes a recipient's access to a view without deleting it.
- Confirmation (listing the recipients) before Distribute Now.
- Setup runs automatically when the first view is created; concurrent runs are serialised with a
  user lock.

### Changed

- Menu items Setup Smart Views, Enable Auto Sync and Disable Auto Sync report through menu wrappers;
  the underlying functions return results for the sidebar.
- Manifest time zone is `Etc/UTC`; no hard-coded zone anywhere.
- Configuration lives in the spreadsheet's hidden sheets and the user's own properties instead of
  Script Properties (shared by every user and document).
- Drive access is limited to `drive.file` (only the spreadsheets ViewPort created) instead of the full `drive` scope.

### Removed

- Nothing.

## 1.0.0

- Original release.
