# Cross-module consistency audit

## Scope

Reviewed Client Management, Project Management, Service Management, Task Management, Work Tracker and the shared portal shell for the Prompt 3 hardening requirements. The prior module audit notes are in `client-management.md`, `project-management.md`, `service-management.md` and `task-management.md`. The Work Tracker changes are in `work-tracker.md`. Prompt references under `ui-reference-images/` and `docs/UI_REBUILD_SPEC.md` are not present in this checkout; comparison therefore uses the user-supplied screenshots and existing design tokens/components.

## Changes in this pass

| Concern                         | Existing behavior                                                                                                         | Change in this pass                                                                                                                                                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unexpected render errors        | A thrown render error could blank the portal.                                                                             | Added a generic app error boundary with recovery links and a test; it does not expose stack traces.                                                                                                                                                   |
| Denied and unknown URLs         | An unavailable route could redirect without explaining the result.                                                        | The shell now renders an explicit access-restricted screen for known, disallowed module routes and a not-found screen for unknown routes. Direct API calls remain governed by backend authorization.                                                  |
| Modal keyboard behavior         | Shared modal focus handling was not consistently trapping and restoring focus.                                            | Shared `Modal` now traps Tab navigation, focuses a control on open, restores prior focus on close, and ignores Escape events handled by nested dialogs. The callback is stabilized to prevent focus being reset on rerenders.                         |
| Dirty form dismissal            | Several primary create/edit surfaces could be closed after edits without confirmation.                                    | Added guarded discard handling to client creation/edit/profile and business brief, project creation/edit, reusable service plan create/edit, service assignment, task create/edit/reassignment, generic task/work record editing, and new work entry. |
| Work Tracker                    | Paged approval results were treated as a bare array; work-entry limits were too permissive.                               | Fixed paged rendering and aligned frontend/server validation to 24 hours, with backward compatibility for nullable legacy values.                                                                                                                     |
| Accessibility regression checks | No automated axe suite covered each module screen.                                                                        | Added axe-core checks to the main Client, Project, Service, Task and Work Tracker screen tests.                                                                                                                                                       |
| Permission matrix regression    | Existing tests covered individual permissions/scopes but not a compact cross-module matrix.                               | Added backend admin/manager/limited-role API coverage and frontend permitted-navigation/direct-route checks.                                                                                                                                          |
| Responsive verification         | Screenshot automation checked Client Management at several widths; the other modules were only captured at desktop width. | Screenshot automation now captures all five modules at 1440, 1024, 768 and 390 pixels and checks document-level horizontal overflow. It requires an authenticated running app to execute.                                                             |

## States and authorization

- Shared data loading uses `frontend/src/components/useResource.js`; it exposes pending and a user-safe error message. A caller must render an error notice and supply a revision/retry action to retry. That usage is inconsistent across nested panels, so this does not establish that every panel has a loading skeleton, empty state and retry control.
- `frontend/src/components/AppErrorBoundary.jsx` covers render exceptions. `frontend/src/features/shell/Portal.jsx` covers browser-side forbidden and not-found routes. Session expiry is handled by the existing auth client/session flow. These screens do not replace backend permission or resource-scope checks.
- Backend route guards and assignment scoping remain authoritative. The added `backend/test/module-permission-matrix.test.js` verifies admin access, a manager constrained to assigned client/project data and a limited user receiving audited 403 responses for Client, Project, Service, Task and Work Tracker APIs.
- The matrix does not prove every individual route, export, aggregate filter and nested resource endpoint against every role. Existing feature suites remain important and should be extended where route coverage is absent.

## Forms and accessibility

- The shared `useAction` prevents repeat submission while an action is pending and exposes server failure handling. The shared input helpers focus their first invalid field when passed field errors. Tests added here cover primary forms and modal focus behavior, but not every nested client extension, stakeholder/owner action, project risk, service plan/assignment variant, record edit, work correction, approval decision, or inline setting form. Those remain candidates for dirty-state and error-mapping audit.
- Axe checks now cover one representative main screen per module. They do not certify every tab, open drawer/modal, chart state or responsive viewport against WCAG 2.1 AA. Console canvas warnings from chart testing in jsdom are environment limitations, not browser verification.
- Tables use shared semantic table headers and scroll wrappers in the covered screens; chart text alternatives and pill contrast still need manual review on all chart/status variants.

## Responsive, performance, security and data integrity

- The screenshot runner now performs 1440/1024/768/390 width checks for the five modules, but captures were not run unless the app, database and screenshot login are available. Automated unit tests cannot establish actual browser rendering or absence of browser-console errors.
- Existing route-level lazy loading and chart lazy imports were retained. The final build output is the source of bundle measurements. No warning limit is raised and no required chart is removed.
- No new file upload or rich-text rendering path was introduced. Existing file type/size, private access and sanitization behavior was not changed. This pass did not conduct a full penetration test or independently inspect every route's rate-limit and audit coverage.
- The work-hour constraint is validated in Zod and in the UI. Date-only timezone handling, all status/priority vocabularies, upload MIME/content sniffing, all filter indexes and all aggregate query plans were not exhaustively reviewed or changed in this pass.

## Known gaps

1. Browser screenshots and real 100%-zoom rendering checks require a running authenticated app and valid local connection; they are not implied by unit tests.
2. Reference folders are not checked in, limiting repeatable screenshot comparison.
3. Automated accessibility coverage is representative rather than exhaustive across every tab, modal, drawer, chart and viewport.
4. Dirty-close protection and field-level server error mapping have not been verified on every nested edit form; see the list above.
5. Permission tests cover core module APIs and assigned client/project boundaries, not every route/query/export permutation.
6. Build bundle chunk warnings may persist; the final build output must be reviewed rather than suppressing them.
