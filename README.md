# ViewPort

Share a filtered slice of a Google Sheet, with only the columns you choose, without sharing the sheet.

**Author:** [Isreal Oyarinde](https://github.com/Primus-Izzy) ·
Repository: https://github.com/Primus-Izzy/ViewPort ·
Website: https://primus-izzy.github.io/ViewPort/

## Features

- **Smart views.** A view is a filter on a source sheet (equals, contains, starts with, ends with,
  not equals, greater than, less than, on one column). ViewPort writes the matching rows into a new
  spreadsheet that it creates in your Drive, so the master stays private.
- **Column-level permissions.** Choose which columns a view includes. Columns you leave out are never
  written into the view (they are absent, not hidden). The list is re-applied on every sync. Choose
  nothing for every column; then columns added to the master later flow into the view.
- **Optional sharing, view only by default.** Enter an email address to share the view; comment and
  edit access must be chosen on purpose and every share asks you to confirm the recipient and level.
  Leave the email blank to create an unshared view. Remove a recipient later with **Revoke access**.
- **Syncing.** Sync one view or all of them by hand, or switch on hourly auto-sync. Views are
  overwritten on every sync.
- **Scheduled distribution.** Daily, weekly (Mondays) or monthly (the 1st) at an hour you choose in
  the spreadsheet's time zone: ViewPort syncs every active view and emails each recipient the links
  to the views already shared with them (plain text, from your account). It never grants access.
- **Dashboard** with the number of views, auto-sync state, last sync and recent activity.
- **Safe by design.** Text that starts with `=`, `+`, `-` or `@` is copied as text, never as a
  formula. ViewPort only clears, refreshes, revokes or trashes spreadsheets it created (it checks an
  ownership note in the view) and never overwrites a sheet of yours.

Configuration, the sync log and access records are kept in three hidden sheets
(`_ViewPort_Config`, `_ViewPort_SyncLog`, `_ViewPort_UserAccess`). Per-user settings (auto-sync flag,
schedule, trigger ids) are in your user properties.

## Install

**Google Workspace Marketplace:** coming soon.

### Try it from source

**a) Without any tools**

1. Create a Google Sheets spreadsheet and open **Extensions > Apps Script**.
2. In **Project Settings**, tick **Show "appsscript.json" manifest file in editor**.
3. For each file in [`src/`](src/), create a file with the same name in the editor and paste its
   contents: `Code.gs` (script file), `sidebar.html` (HTML file) and replace `appsscript.json`.
4. Save, reload the spreadsheet and open **Extensions > ViewPort** (the first run asks you to
   authorize the add-on).

**b) With [clasp](https://github.com/google/clasp)** (turn on the Apps Script API at
https://script.google.com/home/usersettings first)

```bash
npm install
npm run deploy -- login
npm run deploy -- setup
npm run deploy -- push
```

Then, in the Apps Script editor (`npm run deploy -- open`), choose **Deploy > Test deployments >
Install** and open the test spreadsheet.

## Usage

1. Open **Extensions > ViewPort > Open Dashboard**. (**Setup Smart Views** creates the hidden sheets;
   creating the first view does it for you, and running it again keeps everything.)
2. **Create View:** name it, pick the source sheet (the first row must hold headers), the filter
   column, type and value, and optionally the columns to include (Ctrl or Cmd to pick several).
3. Optionally enter an email and an access level, then **Create Smart View** and confirm the share.
4. **Manage Views:** **Sync Now**, **Open View**, **Revoke access** or **Delete** (moves the view's
   spreadsheet to the trash).
5. **Settings:** turn hourly auto-sync on or off; set the distribution schedule; **Distribute Now**
   syncs and emails the recipients after a confirmation.
6. **Extensions > ViewPort > Sync All Views** refreshes every active view from the menu.

## Permissions

| Scope | Why |
|---|---|
| `https://www.googleapis.com/auth/spreadsheets` | Read the source sheets, create the view spreadsheets and open them again to refresh them (the current-spreadsheet-only scope cannot create or open other files). |
| `https://www.googleapis.com/auth/script.container.ui` | Show the ViewPort menu and sidebar. |
| `https://www.googleapis.com/auth/script.scriptapp` | Create and remove the time-driven triggers for auto-sync and scheduled distribution (one of each per user and spreadsheet). |
| `https://www.googleapis.com/auth/drive.file` | Share a view with the address you confirm, remove that access, and trash a view's spreadsheet when you delete the view. This scope reaches only files ViewPort created; it cannot see the rest of your Drive. |
| `https://www.googleapis.com/auth/script.send_mail` | Send the distribution emails from your account to recipients of views you already shared. |

## Privacy

Data stays in your Google account. A view's rows are copied into a spreadsheet in your Drive, and if
you share it, that spreadsheet is shared with the address you entered; that is the only way data
leaves your master spreadsheet. Distribution emails contain view names, columns, the last sync time
and a link, and go only to addresses a view is already shared with. No external service is called and
no analytics are collected. The hidden sheets record view names, filters, recipients' email
addresses and the sync log.

## Development

```bash
npm install
npm test          # static checks, runtime smoke tests and unit tests (node:test)
npm run test:ui   # renders the sidebar in headless Chromium (needs: npx playwright install chromium)
npm run check     # readable static-check report
```

- `src/`: the add-on (`Code.gs`, `sidebar.html`, `appsscript.json`)
- `test/`: unit tests (`viewport.test.mjs`) plus the shared static and smoke tests
- `test-ui/`: browser tests (`ui.test.mjs`, `viewport-flows.test.mjs`)
- `tools/`: mock Apps Script runtime, static checker, browser harness and the clasp deploy helper
- `specs/`: the original design documents

See [TESTING.md](TESTING.md) for the test report and [CHANGELOG.md](CHANGELOG.md) for changes.

## Contributing

Issues and pull requests are welcome on
[GitHub](https://github.com/Primus-Izzy/ViewPort/issues). Please run `npm test` and
`npm run test:ui` before opening a pull request.

## License

[MIT](LICENSE)
