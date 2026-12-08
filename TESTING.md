# ViewPort test report

Version 1.1.0, 2026-12-08. No reviewed version of ViewPort existed before this one, so this is a
full review of the owner's latest ViewPort (the August 2026 remediation in `/home/user/gsheet/ViewPort`),
checked against the January original and ADDON-GUIDE.md. Line numbers refer to the owner's
`Code.gs` / `sidebar.html` as received.

## What the owner's version had already fixed (kept)

- `startTime` ReferenceError in `createSmartView` / `syncSmartView` (it masked every sync error).
- Sharing is optional, defaults to view only and needs an explicit confirmation naming the recipient
  and access level (`shareConfirmed`); the original always added an editor.
- Configuration moved from Script Properties to Document Properties; `getMasterSpreadsheet_` opens
  the master by stored id for time-driven triggers.
- `deleteSmartView` refuses to trash a file whose name does not match the recorded view name.
- Recent Activity panel populated (`getRecentActivity`); XSS: values are passed through `escapeHtml`.
- New features, all kept: column-level permissions (chosen columns re-applied on every sync),
  scheduled distribution (daily / weekly / monthly email through `MailApp`), `onInstall`, the menu
  wrapper `syncAllViewsFromMenu`, `userTimeZone_` using the spreadsheet's zone.

## How it was tested

| Suite | Command | Result |
|---|---|---|
| Static checks (syntax, sidebar/server wiring, menu handlers, Apps Script API typecheck, manifest scopes, XSS heuristics) | `npm test`, `npm run check` | 0 errors, 0 warnings |
| Runtime smoke tests (loads, menu in every auth mode, every menu item runs) | `npm test` | pass |
| Unit tests (`test/viewport.test.mjs`, mock Apps Script runtime) | `npm test` | 18 tests, all pass |
| Browser tests (`test-ui/ui.test.mjs`: every visible button; `test-ui/viewport-flows.test.mjs`: 300 px sidebar, create a restricted shared view with the confirmation, hostile view name, list, sync, revoke, delete, auto-sync on and off, distribution schedule, Distribute Now, dashboard Sync All) | `npm run test:ui` | 3 tests, all pass |

`npm test`: 31 tests, 31 pass, 0 fail. `npm run test:ui`: 3 tests, 3 pass, 0 fail.

The owner's checkers (`/home/user/gsheet/tools`, run on the final `src/`): `addon`, `wiring`, `smoke`,
`ux`, `xss`, `honesty`, `callgraph`, `scopes`, `apisig`, `run`, `idtest`, `crud`, `formula`,
`injection`, `undo`, `finance`, `logic`, `tz`, `locale`, `silent`, `stub`, `dead`, `blast` all report
0 findings (`crud` reports that its generic input was rejected by the form validation, which is the
intended behaviour; the unit tests create views with real input).
Scope: ViewPort asks for `drive.file`, not the restricted `drive` scope. Every DriveApp call
(`getFileById`, `addViewer`/`addEditor`/`addCommenter`, the matching removals, `setTrashed`) acts on a
view spreadsheet ViewPort created, which is what `drive.file` covers; the other add-ons in this
collection that share or trash their own files (Calcuvoice, InvoiceFlow, QuizFlow, PeopleFlow,
ProgressFlow) do the same. Google's reference could not be reached from this environment, so manual
check 13 confirms it on a real account before publishing. Both checkers accept `drive.file`.

### Unit tests

1. Setup creates three hidden sheets, keeps the user on their sheet, and running it again keeps views and logs.
2. Setup (and creating a view) never overwrites a `_ViewPort_Config` sheet it did not create.
3. A created view holds only the matching rows and chosen columns, as text (a view name, cell text,
   note and header starting with "=" never become formulas), with an ownership note; no sharing without an email.
4. All seven filter types, a zero cell, dates compared as yyyy-MM-dd and a numeric header.
5. Invalid input (unknown column, empty column choice, empty name, missing or internal source sheet,
   non-numeric greater-than value, unknown filter type) is refused before any spreadsheet is created.
6. Sharing needs the confirmation, accepts a single valid address, defaults to view only and honors comment and edit.
7. `getSmartViews`, `syncSmartView`, `getRecentActivity` and `getSystemStatus` reach the sidebar as plain data (no Dates) with the spreadsheet's time zone.
8. Before setup the lists are empty and reading does not create sheets; empty sheet has no columns.
9. Sync refreshes data and a narrowed column list removes the stale header cells.
10. A column added later reaches an all-columns view but not a restricted view.
11. Sync, delete and revoke leave alone a spreadsheet that is not a ViewPort view (tampered id).
12. A view made by the previous version is recognised by name and header and gets the ownership note.
13. Delete trashes only the verified view; revoke removes the recipient and keeps the view.
14. Auto-sync: one trigger per spreadsheet, a trigger run only acts for triggers ViewPort registered, last sync in the spreadsheet's zone, disable removes it.
15. Scheduled distribution: one trigger in the spreadsheet's time zone, emails only recipients of active views, plain text.
16. Distribution with nobody to email sends nothing.
17. Menu items give feedback (setup, sync, enable, disable) and the sidebar opens.
18. `onOpen` in `AuthMode.NONE` builds the menu; the manifest time zone is `Etc/UTC`.

## Bugs found in the owner's version (all fixed)

| # | Owner location | Symptom | Fix |
|---|---|---|---|
| 1 | Code.gs:177, 229, 262 | Running "Setup Smart Views" a second time cleared the config, log and access sheets: every view was forgotten (their spreadsheets orphaned in Drive) and the properties reset. Same for a user's own sheet with one of these names. | Sheets are created if missing and topped up with missing headers, never cleared; a same-named sheet ViewPort did not create stops setup with a message. Covered by tests 1 and 2. |
| 2 | Code.gs:535 | Sync cleared the first sheet of whatever spreadsheet the id in the hidden, editable config sheet pointed to: a tampered id wiped any spreadsheet the user could open. | Before clearing, the view must carry ViewPort's ownership note in A1 (or, for views made by 1.0, match recorded file name and first header, and then get the note). Test 11. |
| 3 | Code.gs:535-540 | Sync cleared only rows 2+, so a header cell of a column removed from the view stayed visible. | The view sheet is cleared whole and rewritten. Test 9. |
| 4 | Code.gs:388-389, 562, 722 | Config rows hold Dates and `getSmartViews` / `syncSmartView` returned them, so the Manage Views tab and every sync result reached the sidebar as `null` (the sidebar then threw). | Dates are formatted in the spreadsheet's time zone before leaving the server. Test 7. |
| 5 | Code.gs:752, 919 | Activity timestamps and last sync used the server's locale/zone (`toLocaleString`, `Date.toString`). | Formatted in the spreadsheet's time zone; the last-sync time is stored as ISO text. |
| 6 | Code.gs:29-66 | Config and "master id" lived in Document Properties with nothing recording which spreadsheet a trigger served, so auto-sync and distribution depended on the document Apps Script treats as active when a trigger runs; the "legacy" fallback also copied values from Script Properties (shared by all users and documents). | State lives in User Properties keyed by spreadsheet id; triggers carry their spreadsheet in a registry keyed by trigger id; the Script Properties fallback is gone. Test 14. |
| 7 | Code.gs:864-875, 984-988 | Enabling auto-sync or distribution deleted every trigger with that handler of the user (other spreadsheets too), and distribution triggers ran in the script's time zone while the UI said the spreadsheet's. | Only this spreadsheet's trigger is replaced (at most one per type); distribution uses `inTimezone(spreadsheet zone)`. Tests 14, 15. |
| 8 | Code.gs:318 | View ids came from the clock to the second: two views created in the same second collided. | A random suffix is added. |
| 9 | Code.gs:327-352 | The view spreadsheet was created before the filter column and the chosen columns were validated, so an error left a stray spreadsheet in Drive; a failure after creation did the same. | All input is validated first; a failure after creation trashes the file just created. Test 5. |
| 10 | Code.gs:378-395, 442-446 | Text starting with = + - @ (view name, filter value, notes, log messages, copied cell text, headers) was written as formulas in the master and in the shared view (a recipient would see formulas run). | `safeText_` on every written value. Test 3. |
| 11 | Code.gs:436 | `String(row[i] \|\| '')` turned a 0 into '' (filter "equals 0" matched nothing); dates were compared as `Date.toString()`; numeric headers never matched the chosen column name. | Null-safe text, dates as yyyy-MM-dd in the spreadsheet's zone, headers compared as text. Test 4. |
| 12 | Code.gs:386-391, 107 | "All columns" was stored as the full header list, so later columns never reached the view despite the documentation; a header containing "\|" broke the stored list. | Blank list = all columns; lists are stored as JSON (the old "a \| b" format is still read). Test 10. |
| 13 | Code.gs:851 | Selecting a source sheet with no data threw (`getRange(1, 1, 1, 0)`); date headers were returned as Dates. | Empty list; header text. Test 8. |
| 14 | Code.gs:299-301, 610-611 | Creating a view before running setup failed with "not configured" and the lists showed an error. | Setup runs automatically; lists are empty before setup. |
| 15 | Code.gs:632-695 | Deleting a view removed its row even when the file was not trashed, and a renamed file could never be trashed; there was no way to remove just the recipient ("Revoke access" was documented but only deletion existed). | `revokeViewAccess` (Revoke access button) removes the recipient and keeps the view; delete verifies the file by its note. Test 13. |
| 16 | Code.gs:1046-1050 | Distribution opened every view spreadsheet only to read its URL (slow, and opened files straight from the editable config). | URL built from the validated id. |
| 17 | Code.gs:572-603, 474-570 | No locking: a manual sync during an hourly sync could interleave writes to the config sheet. | `LockService.getUserLock()` around create, sync, delete, revoke, schedule and distribute. |
| 18 | Code.gs:861-890, 913-924 | Core functions (`enableAutoSync`, `setupSmartViews`) opened `SpreadsheetApp.getUi().alert` themselves, so the sidebar got a dialog on top of its own message and trigger code could not reuse them. | Core functions return results; the menu wrappers (`setupSmartViewsFromMenu`, `enableAutoSyncFromMenu`, `disableAutoSyncFromMenu`) alert. |
| 19 | sidebar.html:535 | `showTab` used the global `event`, which fails when a tab is opened from code and in some browsers. | Tabs marked by `data-tab`. |
| 20 | sidebar.html:810-812 | View ids and spreadsheet ids were put inside inline JavaScript strings after HTML-escaping; an id containing a quote (the config sheet is editable) escaped from the string. | `data-` attributes plus one delegated click handler. |
| 21 | sidebar.html:358 | "Sync All Views Now" on the dashboard had no message area, so the result was invisible. | `dashboard-message`. |
| 22 | sidebar.html:506 | "Distribute Now" emailed people immediately without a confirmation. | Lists the recipients and asks first (`getDistributionRecipients`). |
| 23 | sidebar.html (settings) | A failed status load left the Settings tab on "Loading". | Error shown. |
| 24 | appsscript.json | Time zone `Africa/Lagos` hard-coded; `setWidth(400)` although sidebars are always 300 px; tab labels forced horizontal scrolling at 300 px. | `Etc/UTC`, no width, tabs wrap, two-column rows stack on narrow widths. |

## Features: kept, added, removed

Kept (all of the owner's): column-level permissions, scheduled distribution, view-only default and
confirmation, delete verification, recent activity, `onInstall`, menu wrapper for Sync All Views.
Added: Revoke access, automatic setup, ownership verification before any sync/delete/revoke,
per-user-and-spreadsheet triggers, confirmation before Distribute Now, user lock.
Removed: nothing. The menu items now call wrappers with the same captions.

## Known limitations

- `drive.file` reaches only files ViewPort created, so a view spreadsheet copied or made by hand
  cannot be shared or deleted by ViewPort. If manual check 13 shows DriveApp refusing a call under
  `drive.file`, the fallback is the restricted `drive` scope, which needs Google's security assessment.
- The hidden config sheet is not protected; the recorded spreadsheet id can be edited by anyone who
  can edit the master. ViewPort checks the ownership note (or the legacy name and header) before it
  changes a view, but distribution emails go to the "Shared With" address in that sheet.
- A view's spreadsheet is overwritten on every sync: edits made in a view are lost. A recipient with
  edit access who deletes the A1 note makes ViewPort refuse to sync that view (it reports why).
- Sharing a view with an address that has no Google account uses Drive's invitation by email.
- Auto-sync and distribution run for the user who enabled them, with that user's quotas.

## Mock runtime differences found (worked around in the tests)

- `File.addCommenter` is not recorded in `rt.state.sharing` (viewers and editors are); the comment
  level is checked through the access sheet.
- `File.removeViewer/removeCommenter/removeEditor` are no-ops in the mock, so the removal of the
  Drive permission itself is only checked by the manual checklist; the test checks the config and
  access records and that the calls do not throw.
- Strings starting with "=" in a fixture spreadsheet become formulas; fixtures use a leading
  apostrophe like a user typing text.
- Time-driven triggers cannot be run with no active spreadsheet in the mock; the handlers are called
  with a trigger event (`triggerUid`) while a spreadsheet is open. The no-spreadsheet path
  (`openById` of the registered id) is only checked manually.

## Manual checklist (real Google Sheets)

1. Install a test deployment; Extensions > ViewPort appears, also before authorizing. Authorizing
   shows five scopes (Sheets, Drive, mail, triggers, UI).
2. On a sheet with headers and a few rows, create a view (Owner equals one address) with no email:
   a new spreadsheet appears in Drive, with only the matching rows and an A1 note "ViewPort view ...".
3. Create another with two chosen columns and an email address, access "View only": the confirmation
   names the recipient and level; the recipient (a second account) can open it but not edit; the
   excluded columns are absent (not hidden).
4. Add a row to the master, click Sync Now: the view updates; a column added to the master reaches
   an all-columns view but not the restricted one.
5. Type text starting with = into the master and sync: the view shows it as text.
6. Manage Views > Revoke access: the second account loses access; Delete moves the view's
   spreadsheet to the trash.
7. Edit the hidden config sheet's spreadsheet id to another of your spreadsheets and click Sync Now
   or Delete: that spreadsheet is untouched and an error explains why.
8. Run Setup Smart Views twice: views are still listed afterwards. Make your own sheet named
   `_ViewPort_Config` in another spreadsheet and run setup: it stops with a message.
9. Settings: Enable Auto-Sync, check Apps Script > Triggers shows one hourly trigger; enable it
   again (still one); disable it (none). Set distribution to daily at an hour in a spreadsheet
   whose time zone is not UTC: the trigger runs at that hour in that zone. Distribute Now asks for
   confirmation and the recipient gets a plain-text email with the link.
10. A time-driven run (wait for the hourly trigger or run `autoSyncViews` from the trigger) updates
    the views and logs "Auto" in Recent Activity with times in the spreadsheet's time zone.
11. Every menu item gives a message (Sync All Views with no views says "Synced 0 of 0 views").
12. The sidebar at 300 px has no horizontal scrolling.
13. With the `drive.file` scope: create a shared view for a second account (it can open the view), revoke it (it can no longer open it), delete the view (its spreadsheet is in your Drive trash).
