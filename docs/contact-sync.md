# Connect an address book

Based syncs the people in the workspace with the address books you enable. The Based server must be running
and your devices must sync with that server. No paid model is required.

## Setup

Open **People → ⋯ → Sync contacts…**, or filter **Connections** by Contacts.
Choosing a contact-only connection does not set up mail or calendar.

- **iCloud Contacts**. Enter the Apple Account email and an [app-specific password](https://support.apple.com/en-us/102654).
  If an iCloud calendar account is already linked, you can instead enable its contact sync directly in People.
  Use one connection per address book to avoid duplicate sync.
- **Infomaniak Contacts**. Use the Infomaniak account email and an app password created in
  [Infomaniak Manager](https://manager.infomaniak.com/). Based starts CardDAV discovery at
  [sync.infomaniak.com](https://sync.infomaniak.com/). Select the address book when several are offered.
- **Outlook Contacts** (Outlook.com, Hotmail, Microsoft 365). Based shows a short code, you enter it on Microsoft's page and sign in there
  ([device authorization](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-device-code)). There is no secret and no redirect
  address, so it works on every server. Microsoft needs one app registration: in [Microsoft Entra](https://entra.microsoft.com/) register an app
  for work, school and personal accounts and turn on **Allow public client flows**. Put its ID on the server as `BASED_MICROSOFT_CLIENT_ID`
  (the ID is not a secret) or choose **Set up Microsoft manually** to enter it. With a configured server, choose
  **Sign in with Microsoft**. Based syncs the main contacts folder through Microsoft Graph (`Contacts.ReadWrite`).
- **Fastmail Contacts**. Account email and an app password. With Fastmail Mail and Calendar connected, choose Manage → Enable contact sync instead.
- **Other contacts account**. Nextcloud, mailbox.org and any other CardDAV server over HTTPS. The server name is enough for Nextcloud: Based tries
  `/.well-known/carddav` and `/remote.php/dav/`. The password is sent only to the server you entered. After a rejected password Based stops trying.
- **Google Contacts**. Choose **Sign in with Google**. Based can reuse the app registration already configured on the
  server or used by a connected Gmail account. You grant access to contacts separately.
  Google's CardDAV and People API [accept OAuth only](https://developers.google.com/people/carddav), so an app password does not work here.
  If Google sign-in is missing, ask your server operator to [configure it once](mail-google.md#google-client-für-einen-eigenen-server).
  For manual setup, choose **Set up Google manually** and [enable the People API](https://console.cloud.google.com/apis/library/people.googleapis.com).
  Configure the consent screen and add your address as a test user if the app is in testing.
  Create an OAuth client of type **Web application**. Copy the redirect address displayed by Based exactly
  into the authorized redirect URIs. Use HTTPS or localhost. The browser opening the consent page must be
  able to reach this address on the same server. A loopback address works only on that computer.
  Enter the client ID and client secret in Based, sign in and grant access to Contacts and email identity.
  The server exchanges a short-lived code using PKCE and requests offline access.
  [Google OAuth setup](https://developers.google.com/identity/protocols/oauth2/web-server).

The first address book starts syncing right away unless you turn that off in the form. Every further one starts paused:
check the account name and chosen book in People, then choose **Turn on**.
The first sync can copy people with phone numbers or email addresses to the remote account. If you enable
multiple accounts, contacts imported from one may also be copied to another. Keep sync paused if those
accounts must stay separate. Review suggestions and duplicates in People before connecting a second book.

## Changes and deletions

The first run links entries by a unique email or full number. People who only share a name stay separate.
Review possible duplicates when local and international number formats differ. Later runs compare the last common version of each field.
Changes can flow both ways for name, primary phone, primary email, company and job title. Simultaneous edits
to the same field favor the remote book. Additional phone and email entries are preserved when updating Google.
Google uses a paginated snapshot of saved contacts. A timeout or interrupted page stops that sync.

Use **Sync now** to refresh immediately. Automatic sync runs every five minutes and after workspace changes.
On newly added contact-only accounts, even one deletion is held for review. Open **People → ⋯ →
Sync contacts…** to see the counts. Approval applies only to that set of changes. Existing calendar-linked
CardDAV connections keep their previous protection against bulk deletions.

Use **Pause sync** to keep the mapping, or **Disconnect** in Connections to remove the stored login and mapping.
Neither action deletes the existing people or remote contacts. To revoke Google's authorization at its source,
also remove the app from your Google account. Reconnect if your provider revokes an app password or refresh token.

## Open files and agent access

**People → Import and export** works without a server. Import a CSV or a vCard file from an address book.
Based recognizes Google CSV's numbered email and phone columns and takes the first populated value of each.

**LinkedIn:** request your own data on LinkedIn (Settings → Data privacy → Get a copy of your data → Connections) and import
`Connections.csv` with **Import people…**. Since 20 December 2026 the file reportedly holds only name, profile link and the
date you connected. A person you already have gets the profile link when exactly one person has that name; other
connections are added, and a second import skips them. Based never signs in to LinkedIn and never opens profiles by
itself.

Select **Export vCards** to download all active people in one file, or open a person and select
**Export vCard** to download just that contact. **Export people** produces a CSV with archived contacts too.
The files include name, primary number and email, company, role and LinkedIn URL. A CSV also contains a
last-contact date and archive indicator for reference. Importing a file does not recreate activity history,
notes, photos, birthdays, additional addresses or relationships.

Agents with database access can use `crm_search` to find a person, `crm_get` for details or a vCard
(`format: "vcard"`), and `person_context` to prepare for a conversation. When several people match,
the agent needs a specific person ID. Private note contents appear in person context only when shared
with agents. A vCard excludes personal notes. With permission to edit, `crm_save` can create or change a
person, including a contact initially known only by phone number. A synced account can pick up those edits
on its next run.

## Server notes

Contact mappings and field snapshots live in the private server file beside the database, e.g. `based.contacts.json`.
The contact-only password or OAuth refresh credentials are encrypted with the separate `based.contacts.key` file.
Protect both files and the database. Ordinary contact fields in the mapping file are plaintext. Status endpoints
do not send passwords, client secrets or tokens to other devices. The address book integration does not grant an
agent credentials.

Owner routes use `/contacts/v1/sync` for status, `PUT /contacts/v1/sync/:id` for activation and
`POST /contacts/v1/sync/:id/run` for manual sync. Connection setup uses the `/contacts/v1/sources/` prefix with
`carddav`, `google/start`, `google/finish`, `microsoft/start`, `microsoft/finish`, and `DELETE :id`. The Google redirect returns to the existing
`/oauth/callback` route. Contact account routes are unavailable through the public sharing gateway.
