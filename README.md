# ProjectMate

**Find your people. Build better projects.**

ProjectMate helps university students find project groups for their courses — or create their own group, add the teammates they already have, and recruit the rest.

> A student needs teammates → explores groups → requests to join → gets invited → accepts → becomes a member.
> Or: creates a group → adds existing groupmates → publishes it → manages incoming requests.

---

## Contents

1. [Features](#features)
2. [Tech stack](#tech-stack)
3. [Project structure](#project-structure)
4. [How the rules work](#how-the-rules-work)
5. [Local development](#local-development)
6. [Supabase setup](#supabase-setup)
7. [Email setup](#email-setup)
8. [GitHub setup](#github-setup)
9. [Render deployment](#render-deployment)
10. [Environment variables](#environment-variables)
11. [Testing](#testing)
12. [Maintaining courses, terms, faculty and supervisors](#maintaining-courses-terms-faculty-and-supervisors)
13. [API reference](#api-reference)
14. [Troubleshooting](#troubleshooting)
15. [Known limitations](#known-limitations)

---

## Features

- **Accounts:** sign up with a UIU email (`name@bscse.uiu.ac.bd`) and password, confirm a 6-digit code sent to that inbox, then enter Student ID, name, department and batch. Log in with email + password, and reset a forgotten password with an emailed code. Edit the profile and add a photo later.
- **Explore:** browse recruiting groups by course and semester, with a load-more list and a friendly empty state ("Create Your Own Group").
- **Create groups:** name, course, semester, maximum team size (capped per course), existing groupmates (no account needed), project importance, preferred faculty (multiple), preferred FYDP supervisors (FYDP only), private project idea, private WhatsApp number.
- **Two-step joining:** request → creator approves (an invitation that reserves a seat for 48 h) → student accepts → member. Joining one group automatically cancels the student's other requests and invitations for the same course and semester.
- **Automatic Student ID matching:** groupmates added by Student ID are linked to their account the moment they register with that ID.
- **Privacy:** the project idea is visible only to the creator until shared. The WhatsApp number and member Student IDs are visible only to members.
- **Automatic archiving:** when a group is full, or after 3 unique reports (configurable). Creators can archive manually. Groups are never deleted.
- **In-app notifications** for every important event, with unread badges.
- **Liquid Glass UI:** frosted surfaces, soft pastel light, an orange accent (`#F26F21`) used sparingly, mobile-first with an iOS-style tab bar, `prefers-reduced-motion` respected.

## Tech stack

| Layer    | Technology                                                                     |
| -------- | ------------------------------------------------------------------------------ |
| Frontend | HTML5, CSS3, vanilla JavaScript (ES modules), Fetch API, inline Lucide icons   |
| Backend  | Node.js (≥ 20), Express 5, REST API                                            |
| Database | Supabase PostgreSQL (`pg`), sessions stored in Postgres (`connect-pg-simple`)  |
| Email    | Gmail through Nodemailer, or Brevo's HTTPS API, for sign-up and reset codes     |
| Files    | Supabase Storage for profile pictures (`@supabase/supabase-js`, `multer`)      |
| Security | `bcrypt`, `express-session`, `helmet`, `express-rate-limit`                    |
| Hosting  | One Render web service serving both the API and the frontend                  |
| Tests    | Node's built-in test runner, `supertest`, real PostgreSQL via `embedded-postgres` |

## Project structure

```
projectmate/
├── server.js                  # Entry: validate config → migrate → start server + expiry job
├── src/
│   ├── app.js                 # Express app: security, sessions, API routes, static pages
│   ├── config/index.js        # All environment variables, validated at startup
│   ├── db/
│   │   ├── pool.js            # Postgres pool + withTransaction() helper
│   │   └── migrate.js         # Applies supabase/migrations/*.sql, runs seed.sql
│   ├── middleware/            # auth guards, rate limits/origin check, error handler
│   ├── routes/                # Thin HTTP handlers (auth, profile, catalog, groups, requests, notifications)
│   ├── services/              # Business rules
│   │   ├── membership.js      # Locking, capacity, archiving, Student ID linking (shared rules)
│   │   ├── groups.js          # Discovery, details/privacy, create, edit, members, reports
│   │   ├── requests.js        # Join requests, invitations, expiry
│   │   ├── signup.js          # Email → code → details, then the account is created
│   │   ├── students.js        # Login, profile
│   │   ├── passwordReset.js   # Forgotten password: emailed code + new password
│   │   ├── emailCodes.js      # Code rules shared by sign-up and password reset
│   │   ├── mailer.js          # Sends the emails
│   │   ├── notifications.js   # In-app notifications
│   │   ├── catalog.js         # Courses, terms, faculty, supervisors
│   │   └── storage.js         # Supabase Storage uploads (with image signature checks)
│   └── utils/                 # HttpError, input validation
├── public/                    # Frontend (served by Express)
│   ├── *.html                 # login, register, complete-profile, dashboard, group,
│   │                          # create-group, my-groups, my-requests, notifications, profile, 404
│   ├── css/                   # main.css (tokens/layout), components.css, responsive.css
│   ├── js/                    # api.js, app.js (shell), ui.js, icons.js, cards.js + one file per page
│   └── assets/                # logo.svg, footer photos (see public/assets/README.md)
├── supabase/
│   ├── migrations/            # 001_initial_schema.sql, 002_email_verification.sql,
│   │                          # 003_password_reset.sql, 004_app_role_policies.sql,
│   │                          # 005_real_courses_and_faculty.sql
│   └── seed.sql
├── tests/                     # Automated API + concurrency tests
├── .env.example
└── package.json
```

## How the rules work

### Status values

| Table / column                    | Values                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `groups.status`                   | `open`, `archived`                                                                                      |
| `groups.archive_reason`           | `FULL`, `REPORT_THRESHOLD`, `MANUAL`, `CREATOR_LEFT`                                                    |
| `groups.project_importance`       | `just_pass`, `balanced`, `high_quality`                                                                 |
| `group_members.membership_status` | `active`, `left`, `removed` (creator removed a wrongly entered, unregistered member)                     |
| `group_members.user_id`           | set = confirmed member with an account; `NULL` = manually added groupmate without an account (yet)       |
| `join_requests.status`            | `pending`, `invited`, `accepted`, `declined`, `invitation_declined`, `withdrawn`, `cancelled`, `expired` |

A join request is **never** a membership. Memberships live only in `group_members`.

### One group per course per semester

A partial unique index guarantees that a Student ID can be `active` in only **one** group for a given course + term:

```sql
CREATE UNIQUE INDEX group_members_one_group_per_course_term
  ON group_members (course_id, term_id, student_id) WHERE membership_status = 'active';
```

Accepting invitations, adding members and creating groups all run in PostgreSQL transactions with a fixed lock order (student advisory lock → group row → request rows), so concurrent actions never deadlock and never double-book a student. The automated tests fire simultaneous requests at a real database to prove this.

### Capacity

- The creator counts as a member. `maximum_members` includes everyone and cannot exceed the course's `maximum_group_size`.
- Seats taken = active members + **unexpired** invitations. When seats taken reach the maximum, the group stops accepting requests and disappears from Explore.
- When **confirmed members** reach the maximum, the group is archived with reason `FULL`.
- An invitation that is declined or expires releases its seat immediately, and recruitment resumes.

> **Design decision:** the spec asks both to archive a group when members + reservations reach the maximum *and* to release a reserved seat when an invitation is declined or expires, while never reopening archived groups. Those two can't both hold. ProjectMate therefore *closes recruitment* while seats are reserved, and *archives* only once the team is actually complete. This way a declined invitation never strands a group with an empty seat.

### Invitations

Approving a request sets `invitation_expires_at = now() + INVITATION_EXPIRY_HOURS` (default 48). Expired invitations stop counting toward capacity right away. A background job, which runs at startup and every 5 minutes, also marks them `expired` and notifies both sides.

### Archiving

- **Full:** automatic, as above.
- **Reports:** a student can report a group once. When `REPORT_THRESHOLD` (default 3) unique students have reported it, the group is archived with reason `REPORT_THRESHOLD`.
- **Manual:** the creator can archive at any time.
- **Creator leaves:** ownership can't be transferred, so the group is archived (`CREATOR_LEFT`).

Archiving cancels open requests and invitations (with notifications), hides the group from Explore and keeps all records. Members can still open the group. Archived groups never reopen automatically.

### Sign-up and email verification

1. **Email:** the address must end with `.uiu.ac.bd` (for example `name@bscse.uiu.ac.bd`). Plain `@uiu.ac.bd` addresses and `+` aliases are refused.
2. **Code:** 6 digits, valid for 10 minutes and 5 attempts. A new code can be requested after 60 seconds, up to 5 per hour and 10 per day per address.
3. **Details:** Student ID, full name, department and batch. Only now is the row in `students` created.

Each email and each Student ID can belong to one account. An unfinished sign-up is kept in `pending_signups` for 24 hours, tied to the browser that started it.

**Accounts from before email login** have no email, so they can no longer log in with their Student ID. Their owner signs up with a UIU email, enters the same Student ID and is asked for the old password. The email is then attached to the existing account, so groups and requests are kept. Browsers that are already logged in stay logged in until their session ends.

### Forgotten password

The student enters their email, then the emailed code and a new password. The code follows the same limits as sign-up. Changing the password logs the account out on every other device. The page answers the same way whether or not the address has an account.

An account without an email (see above) cannot use this. Its owner still needs the old password.

### Automatic Student ID matching

If a creator adds `Nabila · 011221300` and Nabila later registers with `011221300`, her account is linked to that membership automatically. If the account already exists, it is linked as soon as the creator adds it. Either way she gets a notification and can leave if it's a mistake. Matching is a convenience, **not identity verification**: the email is verified, but the Student ID is typed in by the student.

## Local development

**Prerequisites:** Node.js 20 or newer (`node -v`) and a PostgreSQL database. The simplest option is your Supabase project's database (see [Supabase setup](#supabase-setup)). A local PostgreSQL 14+ also works.

```bash
# 1. Install dependencies
npm install

# 2. Create your environment file and fill it in
cp .env.example .env
#    - DATABASE_URL: Supabase "Session pooler" string (or a local Postgres URL)
#    - DATABASE_SSL=true for Supabase, false for local Postgres
#    - SESSION_SECRET: any long random string
#    - SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY: optional locally (needed for photo uploads)
#    - EMAIL_FROM / GMAIL_APP_PASSWORD: optional locally (without them, codes are printed in the terminal)

# 3. Start the app (auto-applies migrations; seeds an empty database)
npm run dev        # restarts on file changes
# or
npm start
```

Open http://localhost:3000. Create an account (the code appears in the terminal if email isn't configured) and create a group.

Database commands, which run against `DATABASE_URL`:

```bash
npm run db:migrate   # apply pending migrations only
npm run db:seed      # apply migrations, then (re)run seed.sql — safe to repeat
```

## Supabase setup

### 1. Create the project

1. Sign in at https://supabase.com and click **New project**.
2. Choose a name (e.g. `projectmate`), set a strong **database password** (save it in a password manager) and pick the region closest to your students. For Bangladesh, Singapore (`ap-southeast-1`) is a good choice.
3. Wait for the project to finish provisioning.

### 2. Get the database connection string (use the pooler)

Render's servers connect over IPv4, and Supabase's direct database host is IPv6-only. So use **Supavisor's Session pooler**, which supports IPv4 and suits a long-running Node server:

1. In your project, click **Connect** (top bar).
2. Choose **Session pooler** (port `5432`). The string looks like:
   ```
   postgresql://postgres.<project-ref>:[YOUR-PASSWORD]@aws-0-<region>.pooler.supabase.com:5432/postgres
   ```
3. Replace `[YOUR-PASSWORD]` with your database password. If the password contains special characters such as `@ # / ?`, URL-encode them (or pick a password with only letters and digits).
4. This is your `DATABASE_URL`. Keep `DATABASE_SSL=true`.

> Don't use the *Transaction pooler* (port 6543). It's meant for serverless functions. ProjectMate is a persistent server with its own small connection pool (`DATABASE_POOL_MAX=5`).

### 3. Run migrations and seed data

Pick **one** option:

- **Automatic (recommended):** do nothing. Each time the server starts it applies pending migrations, and it loads `seed.sql` the first time, when the `courses` table is empty.
- **From your computer:** set `DATABASE_URL` in `.env`, then run `npm run db:seed`.
- **SQL Editor:** in Supabase open **SQL Editor → New query**, paste the contents of `supabase/migrations/001_initial_schema.sql`, click **Run**, then do the same with `002_email_verification.sql`, `003_password_reset.sql`, `004_app_role_policies.sql`, `005_real_courses_and_faculty.sql` and `supabase/seed.sql`. All files are idempotent, so running them again is harmless.

The migration enables **Row Level Security** on every table with no policies. That blocks access through Supabase's public REST API keys. Only the Node.js server, which connects as the table owner, can read or write data.

### 4. Create the profile picture bucket

1. Go to **Storage → New bucket**.
2. Name: `profile-pictures` (or match `SUPABASE_STORAGE_BUCKET`).
3. Turn **Public bucket** on, so profile photos can be displayed with a plain URL.
4. Optional but recommended: in the bucket settings, set **file size limit** to `2 MB` and **allowed MIME types** to `image/jpeg, image/png, image/webp`.

### 5. Storage policies

No extra policies are needed, and you should **not** add INSERT/UPDATE/DELETE policies for the `anon` or `authenticated` roles:

- **Reading:** a public bucket serves files to anyone who has the URL.
- **Writing:** only the ProjectMate server uploads, using the service-role key, which bypasses storage policies. With no write policies, nobody else can upload or delete files through Supabase's API.

The server also checks every upload: maximum 2 MB, and the file's actual bytes must be a JPG, PNG or WebP image.

### 6. Collect the environment variables

| Variable                    | Where to find it                                                                  |
| --------------------------- | --------------------------------------------------------------------------------- |
| `DATABASE_URL`              | **Connect → Session pooler** (step 2)                                             |
| `SUPABASE_URL`              | **Project Settings → Data API** (or API) → Project URL, e.g. `https://abcd.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | **Project Settings → API Keys** → `service_role` secret (or a new secret key)     |
| `SUPABASE_STORAGE_BUCKET`   | the bucket name from step 4 (`profile-pictures`)                                  |

> The service-role key bypasses all security. Put it **only** in `.env` and in Render's environment settings. Never commit it, and never put it in frontend code.

## Email setup

Sign-up and password reset codes are sent from a Gmail account. No domain is needed, and Gmail allows about 500 emails per day.

1. Choose the Gmail account codes should come from. A separate account for the project is safest. Its address is your `EMAIL_FROM`.
2. In that Google account, turn on **2-Step Verification**.
3. Create an [app password](https://myaccount.google.com/apppasswords). This is your `GMAIL_APP_PASSWORD`. Treat it like a password.

**Alternative: Brevo.** Use this if you own a domain, or if your host blocks SMTP (Render's free plan does). Authenticate your domain in [Brevo](https://www.brevo.com), set `EMAIL_FROM` to an address on it, and set `BREVO_API_KEY` instead of `GMAIL_APP_PASSWORD`. If both are set, Gmail is used.

Before announcing the site, sign up once with a real UIU address and check that the code arrives in the inbox.

## Vercel deployment

The live site runs on Vercel, which redeploys on every push to `main`. `vercel.json` sets the region and bundles the pages with the server.

- **Environment variables:** set the values from [Render deployment](#render-deployment) under **Settings → Environment Variables**, then redeploy. A running deployment does not pick up changed variables. Without `SUPABASE_SERVICE_ROLE_KEY`, only photo uploads are disabled.
- **Migrations do not run on Vercel.** Before merging a change that adds a file to `supabase/migrations/`, run that file in Supabase's SQL Editor.
- **Database user:** the live site connects as `groupmate_app`, which can read and write rows but cannot change tables. Every new table needs a `groupmate_app_all` policy; see `004_app_role_policies.sql`.
- **Expired invitations** free their seat straight away, but the background job that notifies people about them does not run on Vercel.

## GitHub setup

### 1. Create the repository

1. Sign in at https://github.com and click **New repository**.
2. Name it `projectmate`. Choose **Public** (needed for the "Star this project" link to work for everyone) or Private.
3. **Don't** add a README, `.gitignore` or licence (this project already has them). Click **Create repository**.

### 2. Upload the project

From the project folder:

```bash
git init
git add .
git status                 # double-check: .env and node_modules must NOT be listed
git commit -m "Initial commit: ProjectMate"
git branch -M main
git remote add origin https://github.com/<your-username>/projectmate.git
git push -u origin main
```

The included `.gitignore` keeps `.env`, `node_modules/` and logs out of Git. **Never commit `.env`, database passwords or service-role keys.** If you ever do, rotate them in Supabase immediately: reset the database password, or roll the key.

### 3. Push future changes

```bash
git add .
git commit -m "Describe what you changed"
git push
```

Render redeploys automatically after every push to `main` (see below).

### 4. Connect the repository to Render

This happens in the next section. Render asks for access to your GitHub account the first time you create a service. Grant access to the `projectmate` repository (or all repositories).

## Render deployment

### 1. Create a Render account

Sign up at https://render.com. Signing up **with GitHub** makes connecting the repository easiest.

### 2. Create the web service

1. Click **New → Web Service**.
2. Pick **Build and deploy from a Git repository**, connect GitHub if asked, and select your `projectmate` repository.
3. Configure:

| Setting        | Value                                                           |
| -------------- | --------------------------------------------------------------- |
| Name           | `projectmate` (gives you `https://projectmate.onrender.com`)     |
| Region         | Closest to your Supabase region (e.g. Singapore)                |
| Branch         | `main`                                                          |
| Runtime        | **Node**                                                        |
| Build Command  | `npm ci --omit=dev`                                             |
| Start Command  | `npm start`                                                     |
| Instance type  | Free works for trying it out. A paid instance avoids cold starts. |

### 3. Environment variables

Under **Environment → Add Environment Variable**, add:

| Key                         | Value                                                     |
| --------------------------- | --------------------------------------------------------- |
| `NODE_ENV`                  | `production`                                              |
| `DATABASE_URL`              | Supabase Session pooler string                            |
| `DATABASE_SSL`              | `true`                                                    |
| `SESSION_SECRET`            | a random string of 32+ characters (see below)             |
| `SUPABASE_URL`              | your project URL                                          |
| `SUPABASE_SERVICE_ROLE_KEY` | your service-role key                                     |
| `SUPABASE_STORAGE_BUCKET`   | `profile-pictures`                                        |
| `BREVO_API_KEY`             | your Brevo API key (Render's free plan blocks Gmail)      |
| `EMAIL_FROM`                | the address codes are sent from                           |
| `GITHUB_REPO_URL`           | `https://github.com/<your-username>/projectmate` (optional) |

Generate a session secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Don't set `PORT`: Render provides it. Optional tuning: `REPORT_THRESHOLD`, `INVITATION_EXPIRY_HOURS`, `DATABASE_POOL_MAX`, `MAX_UPLOAD_MB`, `SESSION_MAX_AGE_DAYS`.

### 4. Deploy

Click **Create Web Service**. The first deploy installs dependencies, starts the server, applies migrations and seeds the reference data. When the logs show `ProjectMate is running…`, open your `onrender.com` URL.

Optionally set **Settings → Health Check Path** to `/api/health`.

### 5. Automatic deploys

**Auto-Deploy** is on by default: every `git push` to `main` triggers a new deploy. HTTPS is provided automatically, and the app sets secure, HttpOnly, SameSite cookies in production.

### 6. Custom domain (optional)

1. In the service, open **Settings → Custom Domains → Add Custom Domain** and enter e.g. `projectmate.example.edu`.
2. At your DNS provider, create the `CNAME` record Render shows you (pointing at `projectmate.onrender.com`).
3. Wait for verification. Render issues the HTTPS certificate automatically.

### 7. Troubleshooting a deploy

See [Troubleshooting](#troubleshooting). The **Logs** tab shows startup errors. Missing configuration produces a clear list of what to add.

## Environment variables

| Variable                    | Required          | Default            | Purpose                                                              |
| --------------------------- | ----------------- | ------------------ | -------------------------------------------------------------------- |
| `PORT`                      | no                | `3000`             | HTTP port (Render sets it).                                          |
| `NODE_ENV`                  | yes in prod       | `development`      | `production` enables secure cookies and strict config checks.        |
| `DATABASE_URL`              | **yes**           | —                  | PostgreSQL connection string (Supabase Session pooler).              |
| `DATABASE_SSL`              | no                | `true` in prod     | Encrypt the DB connection (required by Supabase).                    |
| `DATABASE_POOL_MAX`         | no                | `5`                | Max DB connections held by the server.                               |
| `SESSION_SECRET`            | **yes in prod**   | dev-only value     | Signs session cookies. 32+ random characters.                        |
| `SESSION_MAX_AGE_DAYS`      | no                | `7`                | How long a login lasts.                                              |
| `SUPABASE_URL`              | for photos        | —                  | Supabase project URL (Storage).                                      |
| `SUPABASE_SERVICE_ROLE_KEY` | for photos        | —                  | Server-only key used to upload profile pictures.                     |
| `SUPABASE_STORAGE_BUCKET`   | no                | `profile-pictures` | Public bucket for profile pictures.                                  |
| `MAX_UPLOAD_MB`             | no                | `2`                | Max profile picture size.                                            |
| `GMAIL_APP_PASSWORD`        | for email         | —                  | Sends codes from the Gmail account in `EMAIL_FROM`.                  |
| `BREVO_API_KEY`             | instead of Gmail  | —                  | Sends codes through Brevo. Needs a domain you own.                   |
| `EMAIL_FROM`                | for email         | —                  | Sender address. If email is not set up: codes are printed locally, sign-up and reset are disabled in production. |
| `EMAIL_FROM_NAME`           | no                | `ProjectMate`      | Sender name shown in the inbox.                                      |
| `GITHUB_REPO_URL`           | no                | —                  | Shows "Star this project on GitHub" in the footer; hidden if empty.  |
| `REPORT_THRESHOLD`          | no                | `3`                | Unique reports that auto-archive a group.                            |
| `INVITATION_EXPIRY_HOURS`   | no                | `48`               | Hours a student has to accept an invitation.                         |

The server refuses to start in production without `DATABASE_URL` and a 32+ character `SESSION_SECRET`, and it prints exactly what is missing. Without `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, photo uploads are disabled. Without `EMAIL_FROM` and `GMAIL_APP_PASSWORD` (or `BREVO_API_KEY`) it starts, but nobody can sign up or reset a password. Only `GITHUB_REPO_URL`, `REPORT_THRESHOLD`, `INVITATION_EXPIRY_HOURS` and `MAX_UPLOAD_MB` are ever sent to the browser (via `/api/config`).

## Testing

```bash
npm test
```

No setup is needed. The runner starts a temporary **real PostgreSQL 17** server (the `embedded-postgres` dev dependency), applies the migration and seed, runs every test file, and cleans up. To use your own disposable database instead:

```bash
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/projectmate_test npm test
```

> Tests **delete all data** in the target database, so the database name must contain `test`.

Run a single file with `npm test -- requests` (matches part of the file name).

What is covered (68 tests):

| File                   | Scenarios                                                                                                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth.test.js`         | email domain rules, verification codes (attempts, expiry, resend limits), sign-up steps, duplicate emails/IDs, connecting older accounts, password reset, password hashing, login, wrong password, logout, profile editing, protected endpoints, page redirects, CSRF origin check |
| `groups.test.js`       | regular + FYDP groups, faculty multi-select, supervisors only for FYDP, unregistered members, creator auto-added, capacity rules, private idea + sharing, WhatsApp privacy, creator-only edits, listings, leaving |
| `requests.test.js`     | request + notification, duplicates, decline, approve/invite, decline invitation, accept, other same-course requests cancelled, multiple courses, one group per course/term, withdraw, expiry releases capacity, over-approval blocked |
| `matching.test.js`     | unlinked members, linking on registration, no duplicates, restrictions on linked accounts, linking existing accounts, leaving                                   |
| `archiving.test.js`    | FULL archive (via invitations and manual adds), report threshold, duplicate reports, manual archive, archived groups refuse requests/invitations                 |
| `concurrency.test.js`  | simultaneous double-accept, simultaneous manual adds, simultaneous approvals for the last seat, accept vs add race, database-level uniqueness                   |
| `security.test.js`     | idea/WhatsApp hidden from outsiders and invitees, creator-only request management, ID tampering, no password hashes in responses, no secrets in frontend files, security headers, image upload validation, invalid IDs |

## Maintaining courses, terms, faculty and supervisors

Reference data lives in the database. Edit it in **Supabase → Table Editor**:

- **Add a course:** insert into `courses` (`course_name`, `maximum_group_size`, `is_fydp`, `active_status = true`). `course_code` is an optional short name such as `DBMS`, shown as a label.
- **Start a new semester:** insert into `academic_terms` (`term_name` such as `Summer 2027`, plus `start_date`). Set old terms to `active_status = false`. The dashboard pre-selects the most recent active term that has started.
- **Faculty and supervisors:** insert into `faculties`, and into `supervisors` (optionally linking `faculty_id`).
- **Retire something:** set `active_status = false` instead of deleting, so existing groups keep their history.

`seed.sql` holds the UIU CSE and EEE courses, with at most 5 members per group, and the UIU faculty list. Every faculty member is also listed as a possible FYDP supervisor; set `active_status = false` in `supervisors` for anyone who does not supervise.

The browser loads this data from `/api/catalog`, so nothing needs to change in the frontend.

## API reference

All endpoints return JSON. Errors look like `{ "error": "Friendly message", "code": "MACHINE_CODE" }`. Everything except auth, config and health requires a session cookie. Group endpoints also require a completed profile.

| Method & path                          | Who                 | Description                                         |
| -------------------------------------- | ------------------- | --------------------------------------------------- |
| `GET /api/auth/signup`                 | visitor             | Current sign-up step (`email`, `code`, `details`)   |
| `POST /api/auth/signup/start`          | visitor             | `{ email, password, confirmPassword }`, emails a code |
| `POST /api/auth/signup/resend`         | visitor             | Email a new code                                    |
| `POST /api/auth/signup/verify`         | visitor             | `{ code }`                                          |
| `POST /api/auth/signup/complete`       | verified visitor    | `{ studentId, fullName, department, batch, currentPassword? }`, creates the account |
| `POST /api/auth/login`                 | visitor             | `{ email, password }`                               |
| `POST /api/auth/password/forgot`       | visitor             | `{ email }`, emails a reset code. `GET` returns the current step |
| `POST /api/auth/password/reset`        | visitor             | `{ code, password, confirmPassword }`, logs in      |
| `POST /api/auth/logout`                | student             | End the session                                     |
| `GET /api/auth/me`                     | student             | Current user + unread notification count            |
| `GET /api/profile` · `PUT /api/profile`| student             | View / update `{ fullName, department, batch }`     |
| `POST /api/profile/picture`            | student             | Multipart field `picture` (JPG/PNG/WebP, ≤ 2 MB)    |
| `DELETE /api/profile/picture`          | student             | Remove the photo                                    |
| `GET /api/catalog`                     | student             | Courses, terms, faculty, supervisors in one call    |
| `GET /api/courses` · `/terms` · `/faculties` · `/supervisors` | student | Individual lists                      |
| `GET /api/groups?courseId&termId&limit&offset` | student     | Recruiting groups (public fields only)              |
| `POST /api/groups`                     | student             | Create a group                                      |
| `GET /api/groups/:id`                  | student             | Details. Private fields only for members.           |
| `PUT /api/groups/:id`                  | creator             | Edit (partial updates allowed)                      |
| `POST /api/groups/:id/members`         | creator             | `{ members: [{ name, studentId }] }`                |
| `DELETE /api/groups/:id/members/:memberId` | creator         | Remove an unregistered, manually added entry        |
| `POST /api/groups/:id/share-idea`      | creator             | `{ shared: true \| false }`                         |
| `POST /api/groups/:id/archive`         | creator             | Manual archive                                      |
| `POST /api/groups/:id/leave`           | member              | Leave (creator leaving archives the group)          |
| `POST /api/groups/:id/report`          | student             | `{ reason }`, once per student                      |
| `GET /api/my-groups`                   | student             | Active memberships                                  |
| `POST /api/groups/:id/request`         | student             | `{ introductionMessage? }`                          |
| `GET /api/groups/:id/requests`         | creator             | Pending requests + outstanding invitations          |
| `POST /api/requests/:id/approve`       | creator             | Send an invitation (reserves a seat)                |
| `POST /api/requests/:id/decline`       | creator             | Decline a request                                   |
| `POST /api/requests/:id/withdraw`      | requester           | Withdraw a pending request                          |
| `POST /api/invitations/:id/accept`     | invitee             | Become a member                                     |
| `POST /api/invitations/:id/decline`    | invitee             | Release the seat                                    |
| `GET /api/my-requests`                 | student             | `{ invitations, pending, previous }`                |
| `GET /api/notifications?before=`       | student             | Newest first, 30 per page                           |
| `GET /api/notifications/unread-count`  | student             | Badge count                                         |
| `POST /api/notifications/:id/read` · `/read-all` | student   | Mark as read                                        |
| `GET /api/config` · `GET /api/health`  | anyone              | Public settings · health check                      |

## Troubleshooting

| Symptom                                                    | Fix                                                                                                                                         |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `ProjectMate cannot start because of missing configuration` | Add the listed variables (Render → Environment) and redeploy.                                                                              |
| `ENOTFOUND` / `ENETUNREACH` / connection timeout            | You're using the direct `db.<ref>.supabase.co` host. Switch `DATABASE_URL` to the **Session pooler** string.                                |
| `password authentication failed`                            | Wrong database password, or special characters not URL-encoded. Reset the password in Supabase → Database settings if needed.               |
| `self-signed certificate in certificate chain`              | Make sure `DATABASE_SSL=true`. The app removes `sslmode` from the URL and uses its own SSL settings.                                        |
| `no pg_hba.conf entry ... no encryption`                    | SSL is off. Set `DATABASE_SSL=true`.                                                                                                        |
| `Max client connections reached` / `too many connections`   | Lower `DATABASE_POOL_MAX` (e.g. `3`), especially when running locally and on Render at the same time.                                       |
| Logged out immediately after logging in on Render           | Make sure `NODE_ENV=production` and that you open the `https://` URL (secure cookies need HTTPS).                                           |
| "Profile picture uploads are not configured"                | Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.                                                                                         |
| "Email is not configured on this server yet"                | Set `EMAIL_FROM` and `GMAIL_APP_PASSWORD`, then redeploy.                                                                                    |
| "We could not send the email right now"                     | See the `[mailer]` line in the logs. Usually a wrong `GMAIL_APP_PASSWORD`, or one made for a different account than `EMAIL_FROM`.           |
| Codes don't arrive                                          | Check spam, and the Sent folder of the Gmail account. Gmail stops at about 500 emails per day.                                              |
| Photo uploads fail with a storage error                     | The bucket name must match `SUPABASE_STORAGE_BUCKET`, and the bucket must be **Public**.                                                    |
| First request after a while is slow                         | Render's free instances sleep when idle and take a moment to wake up. A paid instance avoids this.                                          |
| No courses in the dropdown                                  | Seed data missing: run `npm run db:seed` or paste `supabase/seed.sql` into the SQL editor. Check that `active_status` is `true`.             |
| Footer shows initials instead of photos                     | Add `public/assets/ashique-iqbal.jpg` and `public/assets/ali-arman-jayed.jpg`.                                                              |

## Known limitations

- **Student IDs are not checked against university records.** Every account has a verified UIU email, but a student could still type someone else's unused ID, and a creator can add any ID to their group. Exact-ID matching is a convenience feature, not proof of identity. Students linked by mistake can leave the group.
- **No admin dashboard.** Reports archive groups automatically. Reference data is edited in Supabase.
- **No email, SMS, push or WhatsApp notifications.** Email is used only for sign-up and password reset codes. Notifications are in-app only (the badge refreshes every minute).
- **No ownership transfer.** A creator who wants to stop managing a group archives it, or leaves (which archives it).
- **Archived groups never reopen automatically** in Version 1.0, even if a member later leaves.
- **Supabase's TLS certificate isn't pinned.** The database connection is encrypted, but the CA isn't verified, which is the common setup on Render.

---

**Idea by** Md. Ashique Iqbal · **Developer** Md. Ali Arman Jayed
