# ViewPort

**Author:** [Isreal Oyarinde](https://github.com/Primus-Izzy)

## 1. Summary

ViewPort is a Google Sheets add-on that allows you to share specific slices of your data with different users without creating multiple copies of your spreadsheet. It provides a simple way to create "smart views" of your data that are essentially filtered versions of the master sheet. Each user is given a link to their own personal view, and they can only see the data that you have authorized them to see.

## 2. Core Features

*   **Smart View Creation:**
    *   Create a new smart view by defining a set of filter criteria (e.g., "show all rows where the 'Owner' column is 'john@example.com'").
    *   Each smart view is a separate, new spreadsheet that is automatically generated and shared with the specified user.
*   **Column-Level Permissions:**
    *   Choose which columns a view includes. Columns you leave out are never written into the generated spreadsheet at all — they are not hidden there, they are absent — so a recipient has nothing to unhide.
    *   The chosen column list is stored with the view and is re-applied on every sync, including the header row, so a column added to the master sheet does not leak into an existing restricted view.
    *   Selecting nothing means every column, which is how views behaved before this option existed; existing views keep that behaviour.
*   **Automatic Syncing:**
    *   The data in the smart views is automatically kept in sync with the master sheet.
    *   You can set the sync to run on a schedule (e.g., every hour) or trigger it manually.
*   **Scheduled Distribution:**
    *   Sync every active view daily, weekly (Mondays) or monthly (the 1st) at an hour you choose, interpreted in this spreadsheet's time zone, then email each recipient the links to the views already shared with them.
    *   Distribution never grants access to anyone: it only notifies people who are already on a view's Shared With address.
*   **Access Control:**
    *   Sharing is optional and defaults to **view only**. Comment and edit access must be selected deliberately, and every share requires an explicit confirmation naming the recipient and the access level before the view is created.
    *   Leave the email blank to create a view without sharing it at all.
    *   Easily manage who has access to each smart view.
    *   Revoke access to a smart view at any time.
    *   Deleting a view only trashes the generated spreadsheet if its Drive file name still matches the recorded view name, so a tampered ID in the hidden `_ViewPort_Config` sheet cannot be used to trash an unrelated file.

## 3. Technical Stack

*   **Backend:** Google Apps Script, using the `Drive` API and time-driven triggers.
*   **Frontend:** A sidebar built with HTML Service for creating and managing smart views.
*   **Data Storage:** The configuration for each smart view will be stored in `PropertiesService`.

## 4. Implementation Roadmap

### Phase 1: Manual View Creation (MVP)
*   Implement the core functionality of creating a smart view.
*   The user will manually define the filter criteria and the user to share the view with.
*   The script will create a new spreadsheet, apply the filter, and share it with the user.

### Phase 2: Automatic Syncing
*   Add the ability to schedule automatic syncing of the smart views.
*   Use time-driven triggers to run the sync process.

### Phase 3: User-Specific Views
*   Create a more advanced workflow where the smart view is automatically filtered based on the user who is viewing it.
*   This would require a more complex setup, possibly involving a web app.

### Phase 4: Bi-Directional Sync
*   Allow users to edit the data in their smart views and have the changes synced back to the master sheet.
*   This would require careful implementation to avoid data conflicts.

## 5. Market and Competition

*   **Target Audience:** Project managers, team leads, and anyone who needs to share a subset of data with different stakeholders.
*   **Key Competitors:** While there are some third-party tools that offer similar functionality, ViewPort provides a simple and free solution that is deeply integrated with Google Sheets.
*   **Competitive Advantage:**
    *   **Simplicity:** Easy to set up and use.
    *   **No External Servers:** All data remains within the user's Google account.
    *   **Cost-Effective:** A free alternative to paid data-sharing solutions.

## 6. Go-To-Market Strategy

*   **Positioning:** "Share your data, not your spreadsheet."
*   **Distribution:** Publish on the Google Workspace Marketplace.
*   **Content:** Create tutorials on how to use ViewPort for common use cases, such as sharing project tasks with individual team members.

## 7. Technical Feasibility and Quotas

*   The application is technically feasible using Google Apps Script.
*   **Quotas to consider:**
    *   **Drive API usage:** The number of spreadsheets that can be created and shared is limited.
    *   **Triggers:** The number of time-driven triggers is limited.
    *   **Script runtime:** The sync process could be slow for large datasets.
