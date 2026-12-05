# Client Management Portal

The Admin Panel uses React, Redux Toolkit, Tailwind CSS, Node.js, Express, Mongoose, MongoDB, Redis, BullMQ, Socket.IO, CASL, JWT and bcrypt. It includes staff authentication and RBAC, scoped client and project management, services, tasks, work tracking, files and documents, approvals, calendar and meetings, group messages, requests and support, reports, notifications, audit history, team workload, settings, and a configurable dashboard. Redis-backed queues and multi-node Socket.IO are enabled when `REDIS_URL` is configured; the existing MongoDB scheduler remains the local fallback.

API documentation is available at `/api/docs`. SMTP and ImageKit are optional integrations configured with the variables in `backend/.env.example`. The frontend package includes the shared application stack for TanStack Table, React Hook Form with Zod, react-dropzone, FullCalendar, dnd-kit, Sonner, date-fns and Tiptap so feature screens can migrate incrementally without another dependency change.

The Client Panel and client sign-in, finance and billing, AI features, and production deployment are not part of this build.

## Run locally

Use Node.js 24 and MongoDB Community Server for Windows. Start the local MongoDB service with `npm run db:local:up`.

From the workspace root, install dependencies and copy the backend environment template:

```powershell
npm ci
Copy-Item backend/.env.example backend/.env
```

If PowerShell blocks `npm`, run this once in PowerShell, then open a new terminal:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

## Local development database

The local development profile uses the MongoDB Windows service at `127.0.0.1:27017` and the `client_management_dev` database. Start or check the service and verify a MongoDB ping with:

```powershell
npm run db:local:up
npm run db:check
```

To stop the Windows service, run `Stop-Service MongoDB` from an Administrator PowerShell. No Docker or Redis service is required for local scheduling; task recurrence and meeting reminders use the MongoDB-backed scheduler.

To switch back to Atlas, restore the saved environment values with `Copy-Item backend/.env.atlas.backup backend/.env`, then allow your current public IP in Atlas Network Access. Keep `.env` and backup files private and out of Git.

Set `ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` in your shell or temporarily in `backend/.env`. Use a unique temporary password with 12 to 128 characters, then run:

```powershell
npm run setup:admin -w backend
npm run dev
```

Remove the bootstrap password from your environment after setup. Open [the Admin Panel](http://localhost:5180) and sign in with the bootstrap account. Change the temporary password when prompted.

The root `npm run dev` command starts the frontend and backend in the current terminal. Server output is written to `.dev/frontend.log` and `.dev/backend.log`; the normal terminal output stays brief. Press Ctrl+C to stop both services. Use these commands to manage development:

```powershell
npm run dev
npm run dev:stop
npm run dev:logs
npm run dev:verbose
```

If a previous instance started by this project is still running, the dev command stops it before starting fresh. It does not terminate unrelated programs that use ports 5180 or 5000. The workspace-specific commands `npm run dev -w frontend` and `npm run dev -w backend` remain available for running either service on its own.

Add clients and projects in their respective directories. In **Team Management**, create a staff account, then select **Manage** to assign its role and access. In Project Management, staff need an assignment to both the project and its client. In **Settings**, edit the default Staff role or create additional staff roles.

## Service Management

- Open **Service Management → Reusable plans** to create a catalog plan. Each deliverable has its own daily, weekly, or monthly frequency, target, evidence requirement, and approval requirement.
- In **Assigned services**, choose a client or project and either select a reusable plan or create a custom one. Reusable plans are copied when assigned. Later template edits affect future assignments.
- Assignments start as internal. A role needs the separate **share** permission to mark an assigned service for future client visibility. Staff still need the matching client or project assignment.
- Cookie-based refresh and logout require the exact `CLIENT_URL` origin. Sessions rotated before replay tracking may require users to sign in again once.

## Client Management

- The directory uses backend counts and server-side search/filtering, saved views, configurable columns, permission-aware bulk actions, and pagination. Portfolio Analytics uses scoped API data and reports historical measures as unavailable when the backend has no stored history.
- The five-step create flow covers Company, Contacts, Ownership, Services & Onboarding, and Review. Client 360 groups the existing client data into Overview, Company, Delivery, Operations, Relationship, Action Center, and Activity, including scoped services, projects, tasks, work, documents, meetings, requests, contracts, onboarding, assets, and health.
- The **view internal notes** permission controls note access. Editing notes also requires **edit**. Notes are always internal.
- Archiving preserves the profile and activity history and removes the client from active pickers. Archived names and email addresses remain reserved to prevent duplicate records.

## Project Management

- Search projects or filter by status, client, and assigned staff. A project's client is selected at creation so existing assignments and service links stay associated with the correct client.
- Use the Milestones tab to set dates and order the work. The server calculates progress and overdue status. Completing a project with unfinished milestones requires explicit confirmation.
- Project deliverables can reference named deliverables from accessible service plans. The Tasks and Reports tabs open project-scoped workspaces.
- The **view internal notes** permission controls access to project notes. Editing notes also requires **edit**. Projects, milestones, and deliverables start as internal. Archived projects keep their records and activity history.

## Task Management

- Create and assign tasks within an authorized client or project. Tasks support subtasks, priority, status, optional deadlines, and an extra-work flag.
- Recurring parent tasks support daily, weekly, and monthly schedules. The MongoDB scheduler materializes each occurrence idempotently.
- The API calculates overdue status from the deadline and task status. Completed tasks and tasks without a deadline are not overdue.
- Staff task access uses the existing role permissions and client/project assignment scope.

## Work Tracker

- Log service delivery by client or project for SEO, GMB, ads, social, blogs, or other work. Entries include quantity, performance metrics, optional extra work, and evidence files.
- Work entries inherit the service's evidence and approval requirements. Review flows through internal review and, when configured, a staff-recorded external client decision.
- GMB review/reply completion is stored as Yes, No, or Not applicable. Non-GMB entries must use Not applicable.
- Entries are internal by default. A role with the separate Work Tracker **share** permission can mark an entry as shared. Editing/archive actions follow the configured role permissions and assignment scope.

## Files & Deliverables

- Upload private files and add new versions. Uploads are limited to 8 MB and accepted file types are checked against their contents; PDF, PNG, JPEG, GIF, and WebP can be previewed.
- Preview and download requests verify both the user's module permission and client/project assignment before returning the stored version.
- Files start internal. A separate **share** permission controls the future client-sharing flag. A new version returns the file to internal status until reviewed and shared again.

## Documents

- Store agreements, proposals, and reference documents at client or project scope. The client profile's Documents tab lists documents for that client and its assigned projects, and upload destinations are limited to those same scopes.
- Documents use the same private, versioned, type-checked storage and permission-checked preview/download behavior as Files & Deliverables.

## Approvals

- Work requiring review moves through internal approval first. Services configured for client approval then wait for a staff member to record the response received outside the portal.
- Request changes and external client decisions require a note. Each transition records the actor, time, decision, note, and evidence snapshot in the review history.
- Approval permissions and client/project assignment scope control who can review or record a decision. No client sign-in is used.

## Calendar

- View the month agenda across all assigned clients or filter to one client. The feed combines calendar events, task deadlines, project deadlines and milestones/deliverables, and meetings.
- Calendar entries and generated feed items are filtered by the module's view permission and the user's client/project assignments.

## Meetings

- Schedule meetings with an external HTTP(S) link, organizer, and assigned staff participants. Participants can self-report joining; only the organizer can mark the meeting complete.
- The MongoDB-backed scheduler queues reminders for 20, 15, and 10 minutes before start, at start, then every minute until each participant confirms joining. Reminder job keys are unique; claims are atomic, retries are bounded, and notifications are idempotent.

## Messages

- Create client or project group conversations with assigned staff. Direct messages are not supported.
- Members can read and post messages, attach scoped files, and receive in-app notifications. Admins can manage group participants.

## Requests & Support

- Track client/project requests with an owner and status, exchange staff responses, and convert accepted requests into tasks.
- Conversion is idempotent: repeating it returns the task already created for that request.

## Reports & Analytics

- Generate periodic delivery reports from service targets, logged work, approval state, extra work, and performance metrics.
- Regenerate reports as internal drafts, publish or unpublish them, and export CSV. The project Reports tab is scoped to that project.

## Team, Settings, and Notifications

- Team Management includes client/project assignments and workload visibility for open, overdue, and completed tasks, owned requests, and project assignments.
- Settings includes editable role permissions, service configurations, notification preferences, and audit history.
- In-app notifications are scoped to their recipient and the relevant module permissions.

## Dashboard

- Shows assigned pending tasks, project overview, upcoming deadlines, approvals awaiting action, and upcoming meetings based on available role permissions and assignment scope.
- Staff see their assigned tasks and participating meetings. Each user can choose which available dashboard sections to show; that preference is stored in the browser.

## Structure

- `frontend/src/features/` contains the React sign-in flow, protected workspace, directories, team tools, dashboard, and operational screens.
- `frontend/src/api/` contains the HTTP client and session refresh logic.
- `backend/src/features/operations/` contains the scoped admin workflows, private file handling, reporting, and MongoDB-backed scheduler.
- `backend/src/security/` contains password hashing, permission checks, assignment filters, and auditing.
- `backend/src/db/` creates MongoDB indexes and seeds the Admin and Staff roles.
- `backend/test/` contains HTTP integration tests against a disposable MongoDB process.

## Checks

```powershell
npm run lint
npm test
npm run build
```

MongoDB integration tests use a disposable local process. The first test dependency installation may download a MongoDB binary.

Deploy the frontend and proxy `/api` to Express on the same HTTPS origin. Set `NODE_ENV=production` for secure cookies and set `CLIENT_URL` to that origin. If Express is behind a controlled HTTP proxy, configure `TRUST_PROXY_HOPS` to the exact number of trusted hops so the sign-in rate limiter and audit record the correct IP.

## Demo data and UI screenshots

Use a non-production MongoDB database and an existing active Admin account to seed clearly marked demo records. Running the command again updates those same records; the clean option deletes only records owned by this seed, including generated service schedules and tasks:

```powershell
npm run seed:demo -w backend
npm run seed:demo -w backend -- --clean
```

For Admin Panel screenshots, start the app, then set `SHOTS_EMAIL` and `SHOTS_PASSWORD` in the current shell to an Admin account and run:

```powershell
npm exec -- playwright install chromium
$env:SHOTS_EMAIL = "admin@example.com"
$env:SHOTS_PASSWORD = "your-admin-password"
npm run shots
```

The screenshots are saved under `docs/audit/screens/`. Each Admin module is captured at 1440 by 900. Client Management, Project Management, Service Management, Task Management and Work Tracker are additionally captured at 1440, 1024, 768 and 390 pixels, and the command stops if those pages create horizontal page overflow. Client Management's directory, portfolio analytics, creation wizard and profile also receive captures at 1920, 1440, 1366, 1024 and 768 pixels. The command requires the frontend and backend to be running and does not add or invent data.
