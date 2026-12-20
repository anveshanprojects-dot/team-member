# Anveshan Chat

A responsive real-time messaging application built with React, Vite, Supabase Auth, Postgres, Realtime, and Storage.

## What is implemented

- Email/password sign-up and sign-in; sign-in accepts email or username. Supabase Auth handles password hashing, persistent sessions, verification, logout, and password reset.
- Google sign-in through Supabase OAuth when the Google provider is enabled and configured in the Supabase project.
- Unique usernames and generated Anveshan IDs; search for users from the workspace search bar, subject to account privacy.
- Search results include a profile preview populated only from the privacy-aware `search_profiles` RPC.
- Profile photos can be repositioned and zoomed in a circular crop before upload; profile and group avatar images are saved as square 640×640 to 1080×1080 JPG, PNG, or WebP files.
- Settings opens in a separate browser tab as a full-page view, with a back-to-chat control.
- Direct messages can start with any discoverable user. Friend requests can be sent, accepted, and rejected from search results and person details; accepted requests create contacts for both users.
- Friends can be unfriended from People, search results, and person details. Chats can be removed from your inbox without deleting the other participant’s history; leaving a group removes you from that group.
- Pinned and recent conversation sections; pinned chats are saved per user in the current browser.
- Per-user archived chats; archives are persisted in Supabase and remain private to the member who archived them.
- Realtime text messages, typing indicators, replies, message editing/deletion, reactions, forwarding, pinning, copy, read receipts, and unread counters, with older history loaded in pages.
- Voice messages can be recorded, previewed, discarded, and sent; recipients can play them in the conversation.
- Password reset links let users securely set and confirm a new password.
- A Groups navigation section lists group conversations; groups can be created with selected friends and an optional group photo. Group admins can update the photo and add existing friends from the group details panel.
- Private groups are invite-only; public groups are discoverable by signed-in users and can be joined directly. Group admins can update group details and membership.
- A protected platform admin console provides account blocking, group visibility/deletion controls, platform statistics, and report review after the admin migration is applied and an admin is assigned.
- Private chat-file uploads and public profile photos, with size/type restrictions and Storage policies.
- An in-chat gallery for up to 100 most recent shared images, with private signed downloads.
- Realtime activity notifications update the activity list and badge without interrupting the chat; optional browser notifications are silent.
- Optional short notification chime can be enabled or muted in Settings; notification IDs are deduplicated.
- Chat history shows an unread divider and message loading skeletons; connection status reflects the Realtime channel state.
- Messages appear optimistically while sending. Realtime refreshes only changed messages, with a five-second active-chat sync as a fallback if a Realtime event is missed.
- Responsive desktop and mobile layouts.
- On mobile, pull down past the indicator at the top of the chat list or message history and release to reload the entire website.

## Requirements

- Node.js 20 or newer
- A Supabase project

## Setup

1. Install dependencies:

   ```sh
   npm install
   ```

2. In your Supabase project, open **SQL Editor**, paste the contents of [`supabase/schema.sql`](./supabase/schema.sql), and run it using a project owner account.

   If email/password login works but Anveshan Chat shows a database setup screen or a `PGRST205` error, the Auth service is connected but the app tables have not been installed. Run this SQL step against the same Supabase project configured in `.env`, then use **Retry database connection** in the app.

   Apply [`supabase/migrations/20261216000000_team_admin_and_public_groups.sql`](./supabase/migrations/20261216000000_team_admin_and_public_groups.sql) and [`supabase/migrations/20261217000000_per_user_archived_chats.sql`](./supabase/migrations/20261217000000_per_user_archived_chats.sql) after the base schema for both fresh and existing projects. If the existing database is already installed, do not rerun the full schema; also apply [`supabase/migrations/20261119000000_chat_performance_and_message_pins.sql`](./supabase/migrations/20261119000000_chat_performance_and_message_pins.sql) and [`supabase/migrations/20261120000000_users_delete_own_notifications.sql`](./supabase/migrations/20261120000000_users_delete_own_notifications.sql) if they have not already been applied. The migrations are additive and preserve existing messages and groups.

3. Install the Supabase CLI, authenticate, link your project, and deploy the Edge Functions:

   ```sh
   supabase login
   supabase link --project-ref your-project-ref
   supabase functions deploy username-login --no-verify-jwt
   supabase functions deploy delete-account
   supabase functions deploy admin-manage-user
   ```

   The functions use Supabase's `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` environment values. The service-role key stays server-side in the Edge Functions and must never be added to the frontend. The username-login function delegates password verification to Supabase Auth; the delete-account and admin-manage-user functions require the caller's authenticated JWT.

   To enable the admin console, assign the `platform_role` in the user's trusted Supabase app metadata from SQL Editor, replacing the email with an existing account:

   ```sql
   update auth.users
   set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"platform_role":"admin"}'::jsonb
   where lower(email) = lower('admin@example.com');
   ```

   The query should update exactly one account. The user must sign out and back in to refresh the signed app-metadata claim. Never grant platform admin using editable user metadata or a frontend-only flag.

4. In **Authentication → URL Configuration**, set the Site URL to your local or deployed application URL and add that URL to the redirect allow list. Configure an email provider and SMTP for production verification and password reset mail.
   To enable Google sign-in, enable the Google provider in **Authentication → Providers**, set its OAuth client credentials, and configure the Supabase callback URL with the Google OAuth client. The app uses the configured Supabase redirect flow and reports provider errors if Google sign-in is unavailable.
5. Copy `.env.example` to `.env` and set your project URL and **anon/publishable** key:

   ```env
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=your-supabase-anon-key
   ```

   Never use a Supabase `service_role` key in this frontend.

6. Start the development server:

   ```sh
   npm run dev
   ```

7. Create an account and follow the verification email. For local testing, email confirmation can be configured under Supabase Authentication settings.

## Configuration and deployment

Run `npm run build` to generate the static site in `dist/`. Deploy `dist/` to any static host (for example, Vercel, Netlify, or Cloudflare Pages), set the two `VITE_SUPABASE_*` environment variables in the host, deploy all three Edge Functions, and configure the Supabase Site URL and redirect allow list to your production domain. The host should serve `index.html` for the root route.

### Search indexing

The site includes a canonical URL, descriptive page and social metadata, WebApplication structured data, `robots.txt`, and `sitemap.xml` for its public home page. After deployment, submit `https://shishirgtm.com.np/sitemap.xml` in Google Search Console and verify the domain there. Search ranking and timing are determined by search engines and cannot be guaranteed.

### Cloudflare Pages

Use the project root as the **Root directory**, `npm run build` as the **Build command**, and `dist` as the **Build output directory**. In the Pages project settings, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as build environment variables for the Production environment (and Preview if needed). Vite embeds these values during the build, so trigger a new deployment whenever they change. Do not rely on the local `.env` file; it is excluded from deployment.

The deployed branch must include `index.html`, `package.json`, `package-lock.json`, and the complete `src/` directory, including the case-sensitive paths `src/main.jsx`, `src/App.jsx`, and `src/styles.css`. If Cloudflare reports that `/src/main.jsx` cannot be resolved while the local build succeeds, check that the latest commit includes these files and that the Pages root directory points to this project root.

### GitHub Pages

The included GitHub Actions workflow automatically builds and deploys the app when a commit is pushed to `main` or `master`—including commits made by uploading files through GitHub. Upload the project source (not `node_modules`, `.env`, or `dist`) and keep the frontend `package.json`, `package-lock.json`, and `index.html` together in the repository root or in one uploaded project folder. The workflow selects the app package by its `build` script and frontend files, and can move root-level `App.jsx`, `main.jsx`, and `styles.css` into `src/` when needed.

Add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as repository Actions secrets under **Settings → Secrets and variables → Actions**. Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. The build uses the correct asset path for a project page (for example, `owner.github.io/repository/`) or a user/organization page (`owner.github.io/`).

For this deployment, the custom domain serves the app from its root. The workflow sets `PAGES_CUSTOM_DOMAIN` to `true`, so Vite emits `/assets/...` URLs. Configure the custom domain in **Settings → Pages** and point Cloudflare DNS to GitHub Pages. Use the domain root URL; `/team-member/` is not an app route. To deploy only at the standard project-page URL instead, set `PAGES_CUSTOM_DOMAIN` to `false` in the workflow so Vite uses `/<repository>/`. Add the production domain to the Supabase Auth site's URL and redirect allow list.

The project SQL installs the database tables, indexes, profile/signup triggers, private username lookup table for the Edge Function, RPCs, notifications, storage buckets, realtime publication entries, and row-level security policies. Review and test schema changes in a non-production Supabase project before deploying them to production.

## Notes and current boundaries

- Supabase must be configured before the app can authenticate or access data. The source does not include credentials or a hosted backend.
- Email verification and reset delivery depend on the Supabase Auth provider and SMTP configuration.
- Google sign-in requires the Google provider and OAuth redirect URLs to be configured in Supabase; it is not available until then.
- Browser notifications work while the app is open and permission is granted; background Web Push notifications and a separate accept/decline flow for group invitations are not exposed in this initial UI.
- Private attachment downloads use short-lived signed URLs and Storage RLS; chat files are not publicly readable.
- Platform admin actions are available only after the additive admin migration, Edge Function deployment, and trusted app-metadata assignment above. Per-user archives require the archive migration listed in Setup.
- This app has no audio/video calling or WebRTC. Existing voice messages and audio/video file attachments are messaging features and are retained.
- Add rate limits and production email controls in Supabase Auth, configure backups, and validate deployment redirect URLs before launch.
