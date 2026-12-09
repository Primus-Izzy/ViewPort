# Publishing ViewPort on the Google Workspace Marketplace

This guide takes ViewPort from this repository to a public listing on the
[Google Workspace Marketplace](https://workspace.google.com/marketplace). Steps 1 to 3 are done once
per Google account; the rest once per add-on. Google's reference:
[Publish an add-on](https://developers.google.com/workspace/add-ons/how-tos/publish-add-on-overview),
[Configure the Marketplace SDK](https://developers.google.com/workspace/marketplace/enable-configure-sdk),
[Create a store listing](https://developers.google.com/workspace/marketplace/create-listing).

**OAuth verification needed:** yes, sensitive-scope verification (free; Google asks for a demo video and it typically takes up to about 10 days).
Check the classification Google shows for each scope on the consent screen's Data Access page; it is authoritative.

## 1. Prepare your computer (once)

1. Install [Node.js](https://nodejs.org) 22 or later and [Git](https://git-scm.com).
2. Turn on the Apps Script API for your Google account: <https://script.google.com/home/usersettings>.
3. In this folder: `npm install`, then `npm run deploy -- login` (opens a browser to sign in).

## 2. Website and domain (once for all add-ons)

The listing needs a homepage, privacy policy, terms of service and support URL. They are already
written for ViewPort and served by GitHub Pages:

| Page | URL |
|---|---|
| Homepage | https://primus-izzy.github.io/ViewPort/ |
| Privacy policy | https://primus-izzy.github.io/ViewPort/privacy.html |
| Terms of service | https://primus-izzy.github.io/ViewPort/terms.html |
| Support | https://github.com/Primus-Izzy/ViewPort/issues |

They are published from the `Primus-Izzy.github.io` repository (Settings > Pages > Deploy from
branch `main`, folder `/`). For the OAuth consent screen, Google must see that you own the domain:
in [Google Search Console](https://search.google.com/search-console) add the URL-prefix property
`https://primus-izzy.github.io/`, choose *HTML file* verification, and put the downloaded file in `publish/site-extra/` of
the GSheet-Addons repository (the website is rebuilt from that repository each time it is published,
so a file committed straight to `Primus-Izzy.github.io` would be removed). Once the website has been
published again with the file, press Verify. One verification covers all add-ons.

## 3. Create the Apps Script project

```bash
npm run deploy -- setup
npm run deploy -- push
```

`setup` creates a standalone Apps Script project called "ViewPort" and writes `.clasp.json`
(keep it; it is ignored by git). To try the add-on before publishing: `npm run deploy -- open`, then
in the Apps Script editor **Deploy > Test deployments > Install**, open any spreadsheet and use
**Extensions > ViewPort**.

## 4. Google Cloud project

1. In the [Google Cloud console](https://console.cloud.google.com/projectcreate) create a project
   named `viewport`. Note its **project number** (Dashboard).
   Publishing needs this *standard* project; the default one Apps Script creates cannot be used.
2. In the Apps Script editor: **Project Settings > Google Cloud Platform (GCP) Project > Change
   project**, paste the project number, and confirm.

## 5. OAuth consent screen (Google Auth Platform)

In the Cloud console open **Google Auth Platform** (formerly *OAuth consent screen*):

- **Branding**: App name `ViewPort` (50 characters max, must not contain "Google"); user support
  email; app logo `docs/assets/logo-120.png`; app homepage, privacy policy and terms links from the
  table above; authorized domain `primus-izzy.github.io`; developer contact email.
- **Audience**: User type **External**, then **Publish app** so the status is *In production* (an app
  left in *Testing* or set to *Internal* is a common rejection reason).
- **Data access**: add exactly these scopes (the same list as `src/appsscript.json`):

| Scope | What users see | Justification to paste |
|---|---|---|
| `https://www.googleapis.com/auth/spreadsheets` | View and manage your spreadsheets in Google Drive | Reads the source sheets of the spreadsheet you use ViewPort in, creates the view spreadsheets, and opens them again to refresh their data. Needed because the views are separate spreadsheets (the current-spreadsheet-only scope cannot create or open other files). |
| `https://www.googleapis.com/auth/script.container.ui` | Display and run third-party web content in prompts and sidebars inside Google applications | Shows the ViewPort menu and sidebar inside Google Sheets. |
| `https://www.googleapis.com/auth/script.scriptapp` | Allow the add-on to run when you are not present (triggers) | Creates and removes the time-driven triggers for hourly auto-sync and scheduled distribution (at most one of each per user and spreadsheet). |
| `https://www.googleapis.com/auth/drive.file` | See, edit, create, and delete only the specific Google Drive files the add-on uses | Shares a view spreadsheet with the person you choose at the access level you confirm, removes that access on request, and moves a view's spreadsheet to the trash when you delete the view. This scope reaches only files ViewPort created, and ViewPort checks that a view is its own before each change. |
| `https://www.googleapis.com/auth/script.send_mail` | Send email as you | Sends the scheduled or on-demand distribution email, from your own account, to the recipients of views you have already shared. Plain text with links; no attachments. |

- **Verification**: submit the app for verification. Record a short screen video (unlisted YouTube
  link) that shows installing ViewPort, the consent screen with the scopes above, and each feature
  that uses them.
  You can configure the Marketplace listing while verification is pending, but cannot publish until
  it is approved.

## 6. Google Workspace Marketplace SDK

1. **APIs & Services > Library**: enable **Google Workspace Marketplace SDK**.
2. Create a version to publish:
   ```bash
   npm run deploy -- release "ViewPort 1.1.0"
   ```
   It prints the **Script ID** and **version number**.
3. Marketplace SDK > **App Configuration**:
   - App visibility: **Public**. This choice is permanent.
   - Installation settings: Individual + Admin install.
   - App integration: **Google Workspace add-on > Editor add-on > Sheets add-on**: enter the Script
     ID and the version number.
   - OAuth scopes: the same scopes as in step 5.
   - Developer information: name, website `https://primus-izzy.github.io/ViewPort/`, email.
4. Marketplace SDK > **Store Listing**:

| Field | Value |
|---|---|
| App name | ViewPort |
| Short description (200 characters max) | Create smart views of a master sheet: filtered copies with only the columns you choose, shared view-only on request, kept in sync automatically and emailed on a schedule. |
| Detailed description | the `description` text in `marketplace.json` (copy below) |
| Category | Administration & management |
| Application icon 128x128 | `docs/assets/icon-128.png` |
| Application icon 32x32 | `docs/assets/icon-32.png` |
| Card banner 220x140 | `docs/assets/banner-220x140.png` |
| Screenshots (1280x800) | `docs/assets/screenshot-1.png`; add real screenshots from your own spreadsheets too |
| Terms of service URL | https://primus-izzy.github.io/ViewPort/terms.html |
| Privacy policy URL | https://primus-izzy.github.io/ViewPort/privacy.html |
| Support URL | https://github.com/Primus-Izzy/ViewPort/issues |

Detailed description to paste:

```text
ViewPort lets you share part of a spreadsheet without sharing all of it. You define a smart view with a filter (for example, rows where Owner equals ana@example.com) and, if you like, the columns it may show. ViewPort writes the matching rows into a new spreadsheet that it creates in your Drive. Columns you leave out are never written there, so nobody can unhide them.\n\nSharing is optional and defaults to view only. Comment or edit access has to be chosen on purpose, and every share asks you to confirm the recipient and access level first. You can remove a recipient's access later without deleting the view.\n\nViews can be synced by hand, every hour with auto-sync, or on a daily, weekly or monthly schedule at an hour you choose in the spreadsheet's time zone. Scheduled distribution emails each recipient the links to the views already shared with them; it never grants access to anyone new.\n\nThe configuration, sync log and access records are kept in three hidden sheets of your spreadsheet. ViewPort never overwrites a sheet or file it did not create: before it refreshes, clears or trashes a view it checks that the file is the view it made.

Features:
- Smart views: filtered copies of a sheet in their own spreadsheets (equals, contains, starts with, ends with, not equals, greater than, less than)
- Column-level permissions: columns you leave out are never written into a view
- Optional sharing, view only by default, with an explicit confirmation before anything is shared
- Remove a recipient's access without deleting the view
- Manual sync, hourly auto-sync, or scheduled daily, weekly or monthly distribution by email
- Dashboard with system status and recent activity; hidden sheets keep the configuration and log
- Safe by design: copied text is never turned into formulas and files ViewPort did not create are never changed or trashed

How to use:
1. Open Extensions > ViewPort > Open Dashboard (Setup Smart Views creates the hidden sheets; creating a view does it automatically).
2. On Create View, choose the source sheet, the filter, and optionally the columns to include.
3. Optionally enter an email address and an access level (view only is recommended) and confirm the share.
4. On Manage Views, sync, open, remove access or delete a view.
5. On Settings, turn on hourly auto-sync or set a daily, weekly or monthly distribution schedule.
6. Extensions > ViewPort > Sync All Views refreshes every active view at once.

ViewPort is free and open source: https://github.com/Primus-Izzy/ViewPort
```

5. Press **Publish**. Google reviews the listing (and the OAuth verification if needed) and emails
   you the result.

## 7. Releasing updates

```bash
npm test && npm run test:ui
npm run deploy -- release "What changed"
```

Then change the version number on the Marketplace SDK **App Configuration** page and save. Do not
create a new *deployment* for updates; editor add-ons are published by version number.
