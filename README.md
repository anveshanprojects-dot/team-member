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
- Realtime in-app notifications include unread counts, history, read/delete actions, timestamps, and conversation navigation.
- Browser push notifications use Firebase Cloud Messaging and a service worker, with per-account device tokens, device management, and invalid-token cleanup.
- One-to-one audio and video calls use WebRTC media and a separate, authenticated Socket.IO signaling service. The call service is optional until deployed and configured.
- Notification preferences cover in-app alerts, direct messages, browser push, message sounds, group activity, message previews, muted conversations, and Do Not Disturb.
- Chat history shows an unread divider and message loading skeletons; connection status reflects the Realtime channel state.
- Messages appear optimistically while sending. Realtime refreshes only changed messages, with a five-second active-chat sync as a fallback if a Realtime event is missed.
- Responsive desktop and mobile layouts.
- On mobile, pull down past the indicator at the top of the chat list or message history and release to reload the entire website.

## Requirements

- Node.js 22 or newer
- A Supabase project

## Setup

1. Install dependencies:

   ```sh
   npm install
   ```

2. In your Supabase project, open **SQL Editor**, paste the contents of [`supabase/schema.sql`](./supabase/schema.sql), and run it using a project owner account.

   If email/password login works but Anveshan Chat shows a database setup screen or a `PGRST205` error, the Auth service is connected but the app tables have not been installed. Run this SQL step against the same Supabase project configured in `.env`, then use **Retry database connection** in the app.

   Apply [`supabase/migrations/20261216000000_team_admin_and_public_groups.sql`](./supabase/migrations/20261216000000_team_admin_and_public_groups.sql), [`supabase/migrations/20261217000000_per_user_archived_chats.sql`](./supabase/migrations/20261217000000_per_user_archived_chats.sql), [`supabase/migrations/20261221000000_notification_preferences_and_web_push.sql`](./supabase/migrations/20261221000000_notification_preferences_and_web_push.sql), and [`supabase/migrations/20261223000000_message_notifications_and_device_management.sql`](./supabase/migrations/20261223000000_message_notifications_and_device_management.sql) after the base schema for both fresh and existing projects. If the existing database is already installed, do not rerun the full schema; also apply [`supabase/migrations/20261119000000_chat_performance_and_message_pins.sql`](./supabase/migrations/20261119000000_chat_performance_and_message_pins.sql) and [`supabase/migrations/20261120000000_users_delete_own_notifications.sql`](./supabase/migrations/20261120000000_users_delete_own_notifications.sql) if they have not already been applied. The migrations are additive and preserve existing messages, groups, and notification history.

3. Install the Supabase CLI, authenticate, link your project, and deploy the Edge Functions:

   ```sh
   supabase login
   supabase link --project-ref your-project-ref
   supabase functions deploy username-login --no-verify-jwt
   supabase functions deploy delete-account
   supabase functions deploy admin-manage-user
   supabase functions deploy manage-push-subscription
   supabase functions deploy notification-push --no-verify-jwt
   supabase functions deploy publish-notification
   ```

   The functions use Supabase's `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` environment values. The service-role key stays server-side in the Edge Functions and must never be added to the frontend. The username-login function delegates password verification to Supabase Auth; the delete-account, admin-manage-user, manage-push-subscription, and publish-notification functions require the caller's authenticated JWT. `notification-push` accepts only signed database-webhook requests and must be configured with a private webhook secret.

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
   VITE_FIREBASE_API_KEY=your-firebase-web-api-key
   VITE_FIREBASE_PROJECT_ID=your-firebase-project-id
   VITE_FIREBASE_MESSAGING_SENDER_ID=your-firebase-sender-id
   VITE_FIREBASE_APP_ID=your-firebase-web-app-id
   VITE_FIREBASE_VAPID_KEY=your-web-push-vapid-public-key
   VITE_CALL_SIGNALING_URL=https://your-call-service.example.com
   VITE_CALL_RINGTONE_URL=
   ```

   The Firebase web configuration and VAPID public key are intended for the frontend. Never add a Firebase service-account private key, Supabase `service_role` key, or webhook secret to these `VITE_` variables or any frontend file.

6. Start the development server:

   ```sh
   npm run dev
   ```

7. Create an account and follow the verification email. For local testing, email confirmation can be configured under Supabase Authentication settings.

## Configuration and deployment

Run `npm run build` to generate the static site in `dist/`. Deploy `dist/` to any static host (for example, Vercel, Netlify, or Cloudflare Pages), set the `VITE_SUPABASE_*`, `VITE_FIREBASE_*`, and `VITE_CALL_SIGNALING_URL` build variables in the host, deploy the Edge Functions, and configure the Supabase Site URL and redirect allow list to your production domain. The host should serve `index.html` for the root route.

### Firebase browser push notifications

1. In Firebase Console, create or select the project, add a Web app, and enable Firebase Cloud Messaging. In **Cloud Messaging → Web configuration**, create a Web Push key pair (VAPID key). Add the Firebase web app's API key, project ID, messaging sender ID, app ID, and VAPID public key as the five `VITE_FIREBASE_*` build variables above. These values are public web-app configuration; do not put a service-account key in Vite variables.
2. Create a Firebase service account with permission to send Firebase Cloud Messaging messages. In Supabase Edge Function secrets, set `FCM_SERVICE_ACCOUNT_JSON` to the complete service-account JSON, `APP_SITE_URL=https://shishirgtm.com.np`, and `NOTIFICATION_WEBHOOK_SECRET` to a long random secret. Use the Supabase Dashboard's Edge Function secrets page or supply the complete one-line JSON securely with `supabase secrets set`; do not commit the service-account JSON or webhook secret.
3. In Supabase **Database → Webhooks**, create an `INSERT` webhook for `public.notifications` targeting `https://<project-ref>.supabase.co/functions/v1/notification-push`. Send the database webhook's standard record payload and add the request header `x-notification-webhook-secret` with the same secret value as `NOTIFICATION_WEBHOOK_SECRET`. This server-to-server webhook is what sends messages while a browser is closed; the endpoint does not accept unauthenticated browser requests.
4. Deploy the site over HTTPS. On a signed-in device, open **Settings → Notifications → Enable notifications** and accept the browser prompt. Permission is requested only after this explicit action; if previously denied, change the browser's site permission first. A separate `push_subscriptions` record is maintained for each device; the notification settings page lists devices and lets you remove other registered devices. Signing out unregisters the current device, and FCM `UNREGISTERED` responses remove expired tokens.
5. Test with two accounts/devices: enable push on multiple devices, send private and group messages while the recipient is backgrounded, and verify in-app updates, unread count, read/delete actions, navigation, group mute, Do Not Disturb, and preview privacy. Also test a denied browser permission (it should not reprompt), sign-out/sign-in token cleanup, and an expired token in a non-production Firebase project. Confirm the webhook is active and inspect Edge Function logs if delivery fails. The service worker is [`public/firebase-messaging-sw.js`](./public/firebase-messaging-sw.js).

### Message actions

The chat UI includes message replies, multi-conversation forwarding, copy, emoji reactions, shared pins, delivery/read details, and per-user message deletion. Before deploying a version that includes these actions, apply [`supabase/migrations/20261229000000_whatsapp_message_actions.sql`](./supabase/migrations/20261229000000_whatsapp_message_actions.sql) to the existing Supabase project using the Supabase SQL Editor. This migration adds delivery timestamps, recipient-only message hides, and authenticated deletion functions without dropping or rewriting existing messages. Delete for everyone is limited to the message sender within 15 minutes; Delete for me hides a message only for the signed-in user.

### Audio and video calling

Calling adds a separate Node.js signaling service; the existing static-site workflow and Supabase schema/authentication remain unchanged. The service uses authenticated Supabase sessions, authorizes calls only between accepted contacts who have not blocked one another, and keeps call state and temporary SDP/ICE signaling in memory only. Do not add a calling migration or a second database.

1. Deploy [`signaling/`](./signaling/) to a Node.js 22+ host that supports long-lived WebSocket connections. GitHub Pages and other static hosts cannot run this server. The included [`render.yaml`](./render.yaml) is a Render Blueprint; connect the repository in Render, choose **New → Blueprint**, and supply the prompted environment secrets in Render's dashboard. The blueprint uses a paid always-on service plan; check the current price before creating it. Alternatively, configure the same root directory and commands manually on another Node host. Install and start locally from `signaling/` with `npm ci`, `npm test`, and `npm start`.
2. Set the signaling service's environment variables in the host's secret/configuration manager. Copy [`signaling/.env.example`](./signaling/.env.example) as a checklist. `SUPABASE_URL` identifies the existing project; `SUPABASE_SERVICE_ROLE_KEY` is required **only on the server** to validate signed-in user tokens and check friendship and block rows. Never put the service-role key in the frontend, Git, client environment variables, logs, or this repository. Restrict `WEB_ORIGINS` to the exact HTTPS website origin(s).
3. Configure HTTPS and WSS at the Node host or reverse proxy, and forward `X-Forwarded-Proto: https` to the service. Assign a hostname such as `calls.shishirgtm.com.np`, set that URL as `VITE_CALL_SIGNALING_URL` in the website host's **build-time** environment, and redeploy the static site. For GitHub Pages, add the URL as the repository Actions variable `VITE_CALL_SIGNALING_URL`; calls stay disabled when it is absent. `VITE_CALL_RINGTONE_URL` is an optional browser-accessible audio URL; otherwise the app generates a short ringtone.
4. STUN is configured by default. For networks that block direct connectivity, configure a coturn-compatible TURN service and set `TURN_URL`, optional `TURN_URL_TLS`, `TURN_SHARED_SECRET`, and `TURN_TTL_SECONDS` on the signaling host. The server creates short-lived per-user TURN credentials using coturn's REST shared-secret mechanism; keep the TTL at least as long as your maximum call duration (the default is three hours). Keep the TURN shared secret server-side; configure relay-only tests with your provider's documented TURN ports and firewall rules.
5. Test with two authenticated friend accounts in separate browsers/devices: verify invitation, accept, decline, missed timeout, microphone/camera permissions and controls, camera switch, disconnect/recovery, and confirm the selected ICE candidate pair is relayed when testing TURN (for example, in `chrome://webrtc-internals` or the browser's WebRTC diagnostics). `npm test` in `signaling/` covers server-side credential and signaling-input checks; it does not replace real two-device media, browser-permission, or TURN testing.

Media is protected by WebRTC DTLS-SRTP. The signaling service relays temporary SDP and ICE candidates, but never receives the raw media stream or stores private media keys or recordings. The in-call safety code is derived from the two peers' DTLS certificate fingerprints; compare it with the other person over a separate trusted channel to detect signaling interception. Clicking the confirmation button records only the local device's confirmation and does **not** prove the other participant checked it. This project does not claim independently verified end-to-end encryption or persistent identity-key verification. Calls require HTTPS/WSS, a trusted signaling host, and properly configured TURN for restrictive networks.

The browser must be open and connected to receive an incoming call; closed or offline accounts are reported as unavailable. Incoming-call push wake-up and call history are not implemented.

The database continues to generate notifications from the existing server-side message, friend-request, and group-membership triggers. Friend-request acceptance now also creates an activity notification. Notification rows cannot be inserted by ordinary authenticated clients; additional account or system announcements must be created by trusted server-side code, after validating the event and recipient. Notification preferences and token rows use RLS; FCM credentials and token registration are handled by Edge Functions.

The authenticated `publish-notification` Edge Function provides those additional event producers: a conversation admin can publish a `group_announcement` to that group's members, and a trusted platform admin can publish an `account` or `system` notification to one account. Supply a client-generated UUID `event_id` for retry-safe duplicate prevention. For example, call it with `{ event_id, type: 'group_announcement', conversation_id, title, body }`; admin-only events additionally require `user_id`. The function checks caller permissions and each recipient's group, mute, and Do Not Disturb preferences before inserting rows.

### Search indexing

The site includes a canonical URL, descriptive page and social metadata, WebApplication structured data, `robots.txt`, and `sitemap.xml` for its public home page. After deployment, submit `https://shishirgtm.com.np/sitemap.xml` in Google Search Console and verify the domain there. Search ranking and timing are determined by search engines and cannot be guaranteed.

### Cloudflare Pages

Use the project root as the **Root directory**, `npm run build` as the **Build command**, and `dist` as the **Build output directory**. In the Pages project settings, add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, all five `VITE_FIREBASE_*` web configuration variables, and `VITE_CALL_SIGNALING_URL` as build environment variables for Production (and Preview if needed). Vite embeds these values during the build, so trigger a new deployment whenever they change. Do not rely on the local `.env` file; it is excluded from deployment.

The deployed branch must include `index.html`, `package.json`, `package-lock.json`, and the complete `src/` directory, including the case-sensitive paths `src/main.jsx`, `src/App.jsx`, and `src/styles.css`. If Cloudflare reports that `/src/main.jsx` cannot be resolved while the local build succeeds, check that the latest commit includes these files and that the Pages root directory points to this project root.

### GitHub Pages

The included GitHub Actions workflow automatically builds and deploys the app when a commit is pushed to `main` or `master`—including commits made by uploading files through GitHub. Upload the project source (not `node_modules`, `.env`, or `dist`) and keep the frontend `package.json`, `package-lock.json`, and `index.html` together in the repository root or in one uploaded project folder. The workflow selects the app package by its `build` script and frontend files, and can move root-level `App.jsx`, `main.jsx`, and `styles.css` into `src/` when needed.

Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and the five `VITE_FIREBASE_*` values as repository Actions secrets under **Settings → Secrets and variables → Actions**. Add `VITE_CALL_SIGNALING_URL` as an Actions **variable** (not a secret); calling remains disabled if it is unset. Set **Settings → Pages → Build and deployment → Source** to **GitHub Actions**. This site is served from the custom domain root, so Vite uses `base: '/'` and generates `/assets/...` URLs. Add the production site URL to the Supabase Auth site's URL and redirect allow list.

The project SQL installs the database tables, indexes, profile/signup triggers, private username lookup table for the Edge Function, RPCs, notifications, storage buckets, realtime publication entries, and row-level security policies. The latest notification migration adds a separate direct-message preference, device labels/management, a partial unread index, and full replica identity so Realtime updates can distinguish a read-state change from push-delivery metadata updates. Review and test schema changes in a non-production Supabase project before deploying them to production.

The GitHub Pages workflow builds only the frontend; it does not apply SQL migrations or deploy Supabase Edge Functions. Keep the complete `supabase/schema.sql`, `supabase/migrations/`, and `supabase/functions/` directories in the source repository, apply each new migration to the linked Supabase project, and deploy the functions using the CLI commands above. Backend changes must be applied to the linked Supabase project separately from the frontend deployment.

## Notes and current boundaries

- Supabase must be configured before the app can authenticate or access data. The source does not include credentials or a hosted backend.
- Email verification and reset delivery depend on the Supabase Auth provider and SMTP configuration.
- Google sign-in requires the Google provider and OAuth redirect URLs to be configured in Supabase; it is not available until then.
- Group invitations are reported as notifications; accepting or declining invitations remains part of the existing group membership workflow.
- Private attachment downloads use short-lived signed URLs and Storage RLS; chat files are not publicly readable.
- Platform admin actions are available only after the additive admin migration, Edge Function deployment, and trusted app-metadata assignment above. Per-user archives require the archive migration listed in Setup.
- Audio/video calling requires deploying the separate `signaling/` service, configuring the frontend URL, and completing real two-device and TURN verification. Existing voice messages and audio/video file attachments remain messaging features.
- Add rate limits and production email controls in Supabase Auth, configure backups, and validate deployment redirect URLs before launch.
