# Chikobot Firebase Web Server

The pages in `public/` are hosted by Firebase Hosting. They use Firebase
Authentication and Realtime Database directly; the ESP32 is a Firebase client
and does not expose a robot-control HTTP server. The ESP32 retains a small
access-point page at `/` solely for entering Wi-Fi credentials when it cannot
connect to a configured network.
The dashboard adapts to phone, tablet, and desktop widths and automatically
follows the device's light or dark appearance setting.
The public landing page is at `/`; use **Open dashboard** to sign in and
manage a robot at `/dashboard`.

### Shared page-header and status design rule

Every web page keeps the Chikobot identity row consistent: the same brand mark,
title, and `.chiko-account-actions` user-menu control. Only the contextual
navigation beneath that row changes to match the current page (for example,
landing-page sections, shop tools, or dashboard modules). Reuse the
`.chiko-account-heading` and `.chiko-account-actions` structure and shared
styles in `public/site.css`; standalone pages use `public/site-account-menu.js`,
while dashboard pages get the same identity row from `public/cloud.js`.
Keep role-specific destinations distinct: shop administration links to
`/shop-admin.html` and super-user administration links to `/super-admin.html`.
Menu visibility is a convenience only; Firebase Database rules remain the
authorization boundary.

Contextual navigation and its status message share the `.chiko-dashboard-strip`
presentation. Use the `.chiko-account-heading` directly as the page header; do
not add a full-width portal wrapper around it. For dashboard-style navigation,
use this shared structure:

```html
<div class="chiko-dashboard-strip">
  <div class="chiko-dashboard-content">
    <nav class="chiko-nav" aria-label="Page navigation">
      <a href="/example" data-page="example">
        <span data-ui-icon="settings"></span>
        <span class="chiko-nav-label">Example</span>
      </a>
    </nav>
  </div>
  <span id="chiko-status-message" class="chiko-status-message" role="status"></span>
</div>
```

Load `public/icons.js` before `public/site-navigation.js`. Static `.chiko-nav`
elements are initialized automatically. For a navigation element created
dynamically, call `window.ChikoNavigation.bind(nav)` to mark the link matching
the current URL, or pass `{activePage: "example"}` when the route has an alias.
The shared `.chiko-nav` rules in `public/site.css` provide the dashboard's link
spacing, icon sizing, active state, and responsive icon-only layout. Keep each
page's own contextual links; do not create portal-specific navigation styling.

Load `public/site-layout.js` and `public/site-status.js` before the page
controller. `site-navigation.js` initializes static navigation, and
`cloud.js` binds its dynamically created dashboard navigation. `cloud.js`
creates the dashboard shell, while `site-account-menu.js` handles the
standalone account menu and layout binding. The layout helper observes strip
and account-heading size changes, maintains `--chiko-strip-height` and
`--chiko-sync-indicator-top`, and applies the shared docking state while
scrolling and resizing. Controllers that hide or reveal the dashboard shell
must call `window.ChikoLayout.refresh()`. Keep responsive fitting, docking
transitions, and reduced-motion behavior in `public/site.css`; do not add
page-specific resize, scroll, or docking implementations.

Controllers should publish status through their existing `role="status"`
elements and let `window.ChikoStatus.observe()` mirror and animate those
messages; do not implement page-specific pulse observers. This shared header,
layout, and status behavior is a website-wide design rule.

### Shared page component library

Use the reusable page components in `public/site.css` for the storefront,
community store, and administration pages. Start content with `.chiko-page`
and `.chiko-page-hero`; use `.chiko-panel`, `.chiko-stat-grid`,
`.chiko-toolbar`/`.chiko-control`, `.chiko-form`, `.chiko-button`,
`.chiko-list`/`.chiko-list-card`, `.chiko-badge`, `.chiko-feedback`,
`.chiko-empty`, and `.chiko-note` for repeated interface patterns. Use
`.visually-hidden` for labels that should remain available to assistive
technology without taking up visual space.

These components use the site's shared light/dark theme tokens and responsive
control sizing. Keep page-specific CSS limited to unique content layout and
small visual details; do not duplicate shared panel, form, card, badge, or
status styling in page-level style blocks.

### Robot storefront and administration

`/buy-robot` is a read-only catalog separate from the robot dashboard. It
is publicly available without signing in while the catalog is enabled and
maintenance mode is off; storefront orders are currently unavailable.
`/shop-admin` and `/super-admin` also require an existing dashboard sign-in and
do not provide standalone sign-in or account-creation forms. Shop
administrators can manage product listings, inventory, and
previously submitted order requests. `/shop-admin` provides searchable
inventory, low-stock thresholds, transactional stock adjustments, and
storefront availability controls.
`/super-admin` is a separate portal for user/robot status and access management.
Super-users can grant shop-admin access or super-user access to other accounts.
Authorized users also see role-specific portal links in the landing-page and
dashboard account menus.
The existing `/store` remains the community library for sharing Faces,
Actions, and Acts inside the robot dashboard.

Place public product media in `WebServer/public/assets/products`. Supported
image types are AVIF, GIF, JPEG, PNG, SVG, and WebP; supported video types are
MP4, OGG/OGV, and WebM. After adding or removing files, run
`node WebServer/generate-product-media-index.js` from the repository root and
deploy Hosting. The `Publish product media library` GitHub Actions workflow
does these steps automatically when media changes are pushed to `main`; the
shop-admin **Refresh media list** button reloads the published index after that
workflow completes. The generated index makes every supported file selectable
in the shop-admin product form; selected images and videos are previewed there
and shown on the public catalog. This folder is public, so do not store private
media in it.

To enable automatic publishing, add a repository Actions secret named
`FIREBASE_SERVICE_ACCOUNT_CHIKO_SERVER` containing a service-account JSON key
with Firebase Hosting deployment permissions. Keep the key only in GitHub
Actions secrets; never add it to the repository or browser code. The workflow
needs permission to push the generated media index commit to `main`.

The shop controls store two Boolean settings at
`/robotShop/storeSettings/catalogEnabled` and
`/robotShop/storeSettings/maintenanceMode`. A missing settings record keeps the
catalog open for existing deployments. The catalog is public when
**Show storefront catalog** is enabled; disabling it hides the catalog from
everyone. Enabling **Maintenance mode** shows a maintenance notice and takes
priority over catalog visibility. Shop admins retain product and inventory
access in either state. Database rules also block public catalog reads and
customer order creation while the storefront is closed.

Shop-admin product prices are entered and stored in SEK (öre in `priceCents`).
The public catalog detects a visitor's currency using the IP-based
`ipapi.co/currency/` endpoint and converts prices with the latest daily SEK
rates from ExchangeRate-API, rounding to a whole currency unit. The visitor's
IP address is sent to the country lookup service; the detected currency is
cached in that browser for six hours and rates until the provider's next update.
The catalog links to the rate provider as required by its free API terms.
Localized prices are display estimates only; the storefront does not accept
orders or payments. If lookup or rates fail, the catalog clearly reports the
issue and uses SEK when it can. Existing EUR, USD, and GBP products remain
readable; editing one converts its price to SEK using the current rate, and
saving migrates it.

#### Initial setup

1. Enable the sign-in provider(s) used by your dashboard accounts in Firebase
   Authentication for the `chiko-server` project. The shop portals reuse the
   dashboard's authenticated session.
2. Sign in at `/dashboard` with the account that will bootstrap administration.
   In Firebase Console, set `/users/{uid}/superUser` to Boolean `true` for that
   account. This is the one-time trusted bootstrap; after deployment, only
   existing super-users can grant or revoke shop and super-user access to
   other accounts from `/super-admin`. A user cannot change their own roles.
3. Regenerate and deploy the Realtime Database rules and Hosting pages from the
   repository root:

   ```text
   node WebServer/generate-database-rules.js
   node WebServer/generate-product-media-index.js
   firebase deploy --only hosting,database --project chiko-server --config WebServer/firebase.json
   ```

4. Open `/shop-admin`, add product name, description, SEK price, inventory,
   and a low-stock threshold, then leave **Show in the storefront
   catalog** checked and save. Use **Storefront controls** to hide the catalog
   temporarily or enable maintenance without changing product listings. Use
   inventory search/filters and stock adjustments to maintain stock. Hide
   individual sold-out or unavailable products by editing them and unchecking
   that option.
   The storefront currently does not accept orders. Existing order records
   remain visible in the admin inbox. Signed-in accounts are added to the
   directory when they visit the web app; user presence is based on active
   authenticated browser connections, while robot presence uses the firmware's
   recent `state/lastSeen` heartbeat.

Never put Admin SDK credentials or payment-provider secret keys in Hosting or
browser code. Existing Firebase Authentication `shopAdmin` custom claims
continue to grant shop access, but new access can be managed by super-users in
Realtime Database.

The storefront is currently catalog-only: it does not collect order requests or
payments. A future checkout flow can be added through a trusted Firebase Cloud
Function or Cloud Run service that creates checkout sessions, verifies provider
webhooks, reserves stock transactionally, and sends email/SMS order alerts.
Never mark an order paid until payment is confirmed with the provider.

The dashboard opens the Playground; its shared navigation and live robot status
remain available on every dashboard page. Joint calibration is under Settings.
Admins can use the Playground gear to assign arrows and rename or assign
shortcuts in place. Save applies the shared settings; Cancel discards edits.
Stop remains available while editing.
Playground double-tap assignments route any of the six sensor sides to a saved
Action, Act, or Face. Each Action can run its Loop routine 1–5 times (Enter and
Exit still run once), and Faces can repeat their loop animation phase 1–5 times.
Acts always run once. Each sensor side has its own Save button, so saving one
assignment preserves the other sides. The built-in defaults are shown for each
side and can be restored from its selector; assigning Back replaces its default
robot-ID view.
Uncheck an Action's trigger in its editor to remove its double-tap assignments;
assign it again from Playground to enable it.

### Playground responsive layout and 3D model

The Playground uses CSS grid areas in `public/remote.html`. At 850 pixels and
wider, Controls and Double-tap share the first row; the libraries sit below
Controls and Alarm sits below Double-tap. Below that breakpoint, the DOM order
stacks as Controls, Double-tap, Alarm, then libraries. iPhone Safari safe-area
padding is enabled with `viewport-fit=cover`; `100dvh` has a `100vh` fallback,
and mobile form text stays at least 16 pixels to prevent Safari's focus zoom.
On screens up to 520 pixels wide, the six sensor buttons move into rows above
and below the 3D viewer so their labels do not cover the model.

#### Double-tap 3D client functions

These functions live in the inline Playground script in `public/remote.html`.
The sensor order is Top, Bottom, Left, Right, Back, Front (indices 0–5).

| Function | Responsibility |
| --- | --- |
| `gestureInputValues(data)` | Returns the server-provided sensor names and defaults, or the built-in fallback list. |
| `gestureBindingValue(binding)` | Converts a binding to the select option key used by the assignment controls. |
| `focusGesturePreview(index, tap)` | Sets the camera preset, marks the matching sensor button selected, and optionally plays brief tap feedback. |
| `gestureTargetLabel(index, value)` | Resolves a binding into the target text shown on its 3D-view badge. |
| `updateGestureModelBadge(index, value)` | Updates a sensor badge's visible target, title, and accessible label. |
| `selectGestureAssignment(index, focus)` | Selects a sensor, shows its assignment row, focuses its selector, and points the camera at that side. |
| `gestureBindingForRow(row, index)` | Reads a row's target and loop count into the API binding shape. |
| `sameGestureBinding(left, right)` | Compares target type, target, and normalized loop count. |
| `updateGestureLoopControl(row, index)` | Enables loops only for Actions and Faces, applies online/editability state, and refreshes the badge/save state. |
| `updateGestureRowSaveState(row, index)` | Compares the row draft with the saved binding and enables Save only when online and changed. |
| `renderGestureAssignments()` | Builds the six assignment rows and options, showing only the currently selected sensor's editor. |
| `updateGestureRobotAvailability()` | Updates assignment editability when the shared robot freshness state changes. |
| `markGestureAssignmentsUnavailable(message)` | Clears stale assignment state and presents the supplied load/save error. |
| `reloadGestureAssignments()` | Loads and validates the six bindings, target lists, and live-state timestamp before rendering. |
| `saveGestureAssignment(index)` | Validates and saves one sensor binding, preserving other row drafts and reporting failures. |

The `chiko:robot-state` and `chiko:robot-state-error` listeners, plus the
five-second freshness check, update whether assignments can be edited. The
side-button and selector handlers keep the camera, selected row, and visible
badge target in sync.

#### Replacing or editing the 3D model

The Playground loads **`public/assets/bleebloop.glb`** from the `src` attribute
of `#gestureModel` in `public/remote.html`. Replace that exact file in place;
the browser does not load the source STL, OBJ, or 3MF files. Keep the filename
and path so Firebase Hosting continues to serve the asset without a code change.

Export a self-contained glTF 2.0 binary (`.glb`) with materials and textures
embedded. Preserve the current model orientation and proportions:

- glTF Y-up, centered near the origin, with the head above the two feet.
- The black screen faces the robot's front, toward negative Z; the two feet
  remain at the bottom.
- Keep roughly the existing 100-unit overall height and proportions so the
  camera framing and side badges remain appropriate.
- Preserve the leg/body/screen colors, correct outward normals, and the thin
  shell walls. Avoid mesh decimation that closes or collapses thin features.
- Keep the exported asset optimized for web loading; the current GLB is about
  4 MB and has roughly 230,000 triangles. Avoid external texture or buffer files.

If the replacement changes orientation, proportions, or the meaning of a
sensor side, update `gesturePreviewOrbits` and the six side buttons in
`remote.html` together. Validate the front screen and bottom feet, each side
camera preset, material appearance, and touch interaction in iOS Safari as
well as desktop browsers.

### Playground double-tap assignment API and firmware contract

#### Request path and endpoints

The assignment API is a client-side shim, not a robot HTTP endpoint or Cloud
Function. `public/remote.html` sends same-origin `fetch` requests;
`public/cloud.js` intercepts `/api/playground/gestures`, checks the selected
robot and signed-in user's access, then reads or writes Firebase Realtime
Database through the shared Firebase client. Firmware does not serve this API.
The ESP32 receives the changed Playground section through the common
`syncConfig` configuration flow.

`GET /api/playground/gestures` returns the six assignments and the available
targets:

```json
{
  "bindings": [
    {"type": 1, "target": "Wave", "loopCount": 3},
    {"type": 2, "target": "Celebrate", "loopCount": 1},
    {"type": 3, "target": 2, "loopCount": 2},
    {"type": 0, "target": "", "loopCount": 1},
    {"type": 0, "target": "", "loopCount": 1},
    {"type": 0, "target": "", "loopCount": 1}
  ],
  "supported": true,
  "online": true
}
```

The response also includes `inputs` (sensor names and built-in behavior),
`actions` and `acts` (names and `canModify` flags), `faces` (slot, name,
`canModify`, and whether the saved revision is synced to the robot), and
`lastSeen`. `supported` is true only when the robot advertises
`doubleTapBindingsVersion = 2`; `online` reflects the shared 45-second live
state freshness check.

`POST /api/playground/gestures` uses
`Content-Type: application/x-www-form-urlencoded`. The Playground saves one
sensor row at a time using these fields:

| Field | Contract |
| --- | --- |
| `index` | Sensor index as a string, `0`–`5` (Top, Bottom, Left, Right, Back, Front). |
| `binding` | JSON string containing one binding object. |

Example form values:

```text
index=0
binding={"type":1,"target":"Wave","loopCount":3}
```

For compatibility, the shim also accepts `bindings`, a JSON string containing
the complete six-item array. A successful response is
`{ "ok": true, "bindings": [...] }` with the normalized full map. Errors return
an `{ "error": "..." }` body; invalid indices or targets, unavailable or stale
firmware, unauthorized content changes, and unsynced Faces are rejected.
The row's Save control is enabled only for a changed assignment and reports
success or failure beside that sensor. Other unsaved rows remain drafts and
remain marked unsaved; saving one row does not submit those drafts. The row
controls share 44-pixel heights at desktop and mobile breakpoints, and reuse
the Playground's shared icon-save treatment and theme intent colors.

#### Binding and storage schema

The canonical map is stored under
`/robots/{robotId}/config/playground/doubleTapBindings`, indexed by sensor
order. Each record has `type`, an optional `target` for the built-in default,
and `loopCount`:

| `type` | `target` | `loopCount` behavior |
| --- | --- | --- |
| `0` | Empty or omitted. Run the built-in behavior for that sensor. | Normalized to `1`; no custom loop is run. |
| `1` | Saved Action name, 1–24 allowed characters. | Integer `1`–`5`; runs the Action's Loop routine this many times. Enter and Exit each run once. |
| `2` | Saved Act name, 1–24 allowed characters. | Always normalized to `1`; one complete Act playback. An Act's own step loop counts are unchanged. |
| `3` | Integer Face slot `0`–`5`. | Integer `1`–`5`; runs Entry once, the Face's Loop phase this many times, then Exit once. A Face without Loop frames proceeds from Entry to Exit. |

Missing `loopCount` on older records means one loop. New API writes include
the normalized value. Realtime Database Rules in
`WebServer/generate-database-rules.js` validate the six slots, target types,
target existence, Face slot range, and loop-count bounds; regenerate the
published `WebServer/database.rules.json` after changing those rules:

```text
node WebServer/generate-database-rules.js
```

The cloud shim checks firmware capability and state freshness, verifies
selected targets, enforces content ownership for non-admin members, and
requires the selected Face revision to be synced. It merges a one-row request
with the current map before writing the full map, so other sensor assignments
are preserved. Each successful write advances
`/robots/{robotId}/configRevision/playground` and queues a `syncConfig`
notification for the `playground` section. The robot's periodic revision
reconciliation recovers if a notification is missed.

#### Firmware application and shared libraries

Firmware advertises
`/robots/{robotId}/state/doubleTapBindingsVersion = 2`. The shared Firebase
state callback in `lib/chikobot/chikobot.cpp` publishes the capability; the
configuration callback applies the Playground section. A robot reporting a
lower or missing version cannot be configured with the loop-count API.

`lib/chiko_wifi/chiko_wifi_server.h` defines `WifiDoubleTapBinding`; its
implementation in `chiko_wifi_server.cpp` validates, serializes, and persists
the six bindings in Preferences (`chiko_tap` / `bindings`). The exported local
Playground configuration includes `loopCount`, and applying older configuration
without that field defaults it to one. The local Preferences v1 record is
migrated to v2 on read, preserving each existing assignment and setting its
loop count to one.

The shared firmware configuration interface is:

| API | Purpose |
| --- | --- |
| `exportWifiPlaygroundConfig(char* output, size_t outputCapacity)` | Serialize local Playground settings, including the six `doubleTapBindings`, to JSON. |
| `applyWifiPlaygroundConfig(const char* configJson)` | Validate and apply the cloud Playground section; omitted legacy loop counts default to one. |
| `getWifiDoubleTapBinding(uint8_t face, WifiDoubleTapBinding* binding)` | Read one validated sensor binding for runtime dispatch. |

`WifiDoubleTapBinding` contains `type`, the Action/Act `target`, `faceSlot`,
and `loopCount`. Invalid target references, out-of-range loop counts, and Acts
configured with a count other than one are rejected before bindings are saved.

Playback uses existing shared runtime components rather than a separate
double-tap runner:

- `lib/chiko_custom_actions`' Action runner receives the binding loop count.
  A finite Action playback runs Enter once, Loop 1–5 times, and Exit once.
- The shared `triggerCustomAction(index, gestureFace, loopCount)` runner in
  `lib/chikobot/chikobot.cpp` owns Action execution and stop behavior.
- `lib/chiko_painted_faces/face_animation.h` applies finite loop counts to the
  Face animation's Loop phase through `PaintedFaceAnimation::start(loopCount)`;
  its existing phase/timing machinery still owns frame progression and
  completion. A zero count retains the animation's existing indefinite-loop
  behavior for callers outside double-tap assignments; the assignment API only
  accepts finite counts from one to five.
- An Act is started through the normal Act runner once. The binding's count
  does not alter its configured step loop counts.
- Type `0` dispatches to the sensor's existing built-in behavior.

When adding related cloud-backed behavior, keep using the shared
`lib/chiko_firebase` configuration/state callbacks and revision notifications.
For browser freshness feedback, use the shared `chiko:robot-state` event and
`window.ChikoRobotState.isFresh()` rather than opening a feature-specific
Firebase state listener. The action editor's trigger toggle remains tied to
whether an Action is assigned; disabling it clears that Action's Playground
assignments.

Focused regression coverage is in
`test/playground_gesture_assignments_test.js`. Firebase Rules integration
coverage is in `test/direct_database_access_test.js` and runs only when a local
Realtime Database emulator is configured.

Admins can schedule up to eight alarms in Playground's Automation section.
Each alarm can repeat an Action's Loop one to five times or run a complete Act
once on selected days; the Runs field is disabled for Acts. Weekdays are
selected by default. Alarms repeat their playback until dismissed: after each
playback the robot waits 15 seconds for a double-tap before playing it again.
Alarm editing is available only on firmware that advertises alarm support, and
the Playground updates its sync status from the shared live robot-state stream.
Saving an alarm writes the full alarm list under `config/settings`, advances
the settings revision, and queues a `syncConfig` notification. The robot
applies that section and publishes its reported alarms; a periodic revision
check is the recovery path if the notification is missed. A pending status
means the live robot state does not yet match the saved alarm list; an
unavailable status means the robot state is stale or unreachable. For serial
diagnosis, use the PlatformIO monitor at 115200 baud and check firmware logs
for alarm-configuration rejection, applied-alarm count, configuration revision
read failures, or TLS waiting for valid NTP time.

### Alarm synchronization contract and diagnosis

#### User behavior and schedule rules

Only robot admins can edit or save alarm schedules. The alarm editor is
available when the selected robot reports `alarmVersion >= 2`. The editor can
hold up to eight alarms; each row has an enabled switch, display name, robot
local time, target, repeat days, and Save/Edit controls. Saving any row saves
the entire ordered list, not just that row. The Save control is enabled only
when the list differs from the last loaded copy. Removing the last row leaves a
Save control so the empty schedule can be persisted.

Alarm time uses 24-hour `HH:MM` in the robot's local timezone. The displayed
timezone is derived from the robot's `timezoneOffsetMinutes` and
`daylightOffsetMinutes`; new alarm times default to the current time in that
timezone. Firmware waits for valid local system time before checking schedule
entries. If the robot's clock has not synchronized, alarms cannot trigger
reliably.

`days` is a seven-bit mask with Sunday as bit 0: Sunday `1`, Monday `2`,
Tuesday `4`, Wednesday `8`, Thursday `16`, Friday `32`, Saturday `64`.
Weekdays default to `62`, weekends to `65`, and every day to `127`. At a
matching local hour and minute, firmware starts an enabled alarm only if its
day bit is set. It records that alarm as triggered for the local calendar day
so the minute poll does not start it again.

`runCount` is the Action's Loop iteration count for one playback, from 1 to 5.
Enter executes once before those loops and Exit once after them. An Act always
executes in full once per playback; its own step and nested Action settings
still apply, but the alarm Runs input is disabled for Acts. Older Act records
with a larger `runCount` are normalized to one by the web client and firmware.
After a playback the alarm enters a 15-second dismissal window. A double-tap
during that window dismisses the active alarm; without dismissal, playback
starts again after the window. Taps while the alarm is executing are consumed
by the alarm and do not invoke the configured double-tap action. Firmware runs
one alarm at a time and scans configured alarms in list order.

#### Data contract and API

The alarm endpoints are a client-side API shim, not a deployed HTTP server or
Cloud Function. `public/cloud.js` intercepts same-origin `/api/...` fetches and
uses the signed-in Firebase SDK against the currently selected robot. The
Playground in `public/remote.html` calls the shim with `fetch`.

The canonical schedule is stored at
`/robots/{robotId}/config/settings/alarms` as an ordered array:

| Field | Contract |
| --- | --- |
| `name` | Optional on older records; dashboard display name, trimmed, 1–32 characters. Defaults to `Alarm N`. Firmware does not use or report it. |
| `enabled` | Boolean. |
| `time` | Robot-local 24-hour time formatted as `HH:MM`. |
| `type` | `action` or `act`. |
| `target` | Saved Action or Act name, at most 24 characters. An enabled alarm must reference an existing target. A disabled alarm may have an empty target. |
| `runCount` | Integer 1–5 for Actions; stored and reported as `1` for Acts. |
| `days` | Integer mask 1–127; see the weekday bit values above. |

Example request value for `POST /api/playground/alarm`:

```json
{
  "alarms": [
    {
      "name": "Morning routine",
      "enabled": true,
      "time": "07:30",
      "type": "action",
      "target": "Wake up",
      "runCount": 3,
      "days": 62
    },
    {
      "name": "Evening routine",
      "enabled": true,
      "time": "20:00",
      "type": "act",
      "target": "Good night",
      "runCount": 1,
      "days": 127
    }
  ]
}
```

The request is form-encoded: the `alarms` field contains the JSON string. The
GET response includes `alarms`, timezone offsets, `actions`, `acts`,
`isAdmin`, `alarmSupported`, `settingsSync`, and `alarmSyncStatus`. Successful
POST returns `{ "ok": true, "settingsSync": "...", "alarmSyncStatus": "..." }`.
The shim returns an `{ "error": "..." }` body for failures: `400` for malformed
or invalid input, `403` for non-admin writes, and `409` when firmware does not
support alarm configuration. Database Rules independently validate authorized
writes and schedule shape; do not rely on client-side controls for validation.

For backwards compatibility the first entry is mirrored to legacy settings
fields `alarmEnabled`, `alarmTime`, `alarmType`, `alarmTarget`, and
`alarmRunCount`. With an empty list, these fields represent the disabled
default alarm. These fields do not replace the canonical `alarms` list.
`name` is dashboard metadata and deliberately does not participate in the
firmware schedule comparison.

#### Apply and playback implementation

Saving writes the full settings section, advances
`/robots/{robotId}/configRevision/settings`, and queues a `syncConfig`
notification. The robot also checks revisions periodically, which recovers
from a missed notification. The Firebase settings callback validates each
alarm's shape and checks that every enabled target exists before applying the
settings. Invalid alarm configuration is rejected; it is not partially applied.
Applying a changed schedule cancels any in-progress alarm playback.

Firmware advertises support as `/robots/{robotId}/state/alarmVersion = 2`.
Applied settings are exported in
`/robots/{robotId}/state/settings/alarms`; this report has executable schedule
fields but not display names. For an Act, firmware clamps the internal run
count to one when reading configuration, and the scheduler completes after
one full Action or Act playback. An Action's configured Loop count is handled
inside its playback by the shared Action runner.

The runtime has three phases: `Idle` scans the configured list for an enabled
alarm matching local weekday and minute; `Executing` runs the selected Action
or Act and waits for it to finish; `Waiting` accepts a double-tap dismissal or
starts another playback when its 15-second window expires. `days` uses the
`struct tm` weekday convention where Sunday is zero. The per-alarm
once-per-day guard is held in RAM and resets when firmware reboots, so a reboot
during a scheduled minute can allow that alarm to start again that day.
Only one alarm can own the playback state at a time. Avoid scheduling alarms
for the same minute: an alarm that is still ringing blocks later alarms until
it is dismissed, and those alarms may miss their scheduled minute.

The Playground reads the desired list through `/api/playground/alarm` and
rechecks the reported list on each `chiko:robot-state` event. Both the API and
page compare alarm count, order, and all six fields: `enabled`, `time`, `type`,
`target`, `runCount`, and numeric `days` bitmask. They report `synchronized`
only when these values match, `pending` when a fresh, alarm-capable robot
reports different or missing values, `unsupported` when `alarmVersion` is
below 2, and `unavailable` when `lastSeen` is absent or more than 45 seconds
away from the browser clock (older or future). `settingsSync` also checks
unrelated settings; use the alarm-specific `alarmSyncStatus` when diagnosing
this page.
Alarm display names are editable, saved with the desired alarm records, and
default to `Alarm N` for records created by older clients. Names are dashboard
metadata: firmware does not apply them, and they are intentionally excluded
from the executable schedule comparison. New alarm times default to the
current time in the robot's configured timezone and daylight offsets.
Alarm cards follow the shared dashboard visual system in `public/site.css`:
use theme tokens for surfaces, borders, and intent colors, plus icons from
`public/icons.js`. Edit and Done controls use the shared amber hover animation;
Done uses `data-intent="positive"` for its green success treatment. Delete uses
the shared danger-red hover state. Save icons remain neutral until alarm data
changes, then use the positive-green token. Do not introduce one-off button
colors. Keep icon-only controls accessible with descriptive labels, and
respect reduced-motion preferences.
Each card has a Save icon beside Edit/Done. It remains disabled until its alarm
data changes, then highlights. The API persists the complete ordered alarm
list, so any card's Save commits all current alarm edits. If the last alarm is
removed, a Save icon remains beside Add alarm so the empty list can be saved.
Enabled Save icons lift and brighten on hover; disabled ones use muted theme
colors and do not animate.
Realtime Database may omit an empty `alarms` array. The alarm-specific check
accepts that as an empty reported list only when the robot's legacy fields
explicitly report the disabled default alarm; missing or inconsistent state
continues to show pending.

For a persistent pending status, first verify that the dashboard has the
intended robot selected, then compare these Realtime Database values:

- Desired alarms: `/robots/{robotId}/config/settings/alarms`
- Robot-reported alarms: `/robots/{robotId}/state/settings/alarms`
- Firmware capability and heartbeat:
  `/robots/{robotId}/state/alarmVersion` and
  `/robots/{robotId}/state/lastSeen`
- Desired and applied settings revisions:
  `/robots/{robotId}/configRevision/settings` and
  `/robots/{robotId}/state/appliedConfigRevisions/settings`

The revision confirms that the section was processed; it does not replace the
field-by-field alarm comparison. If revisions differ, inspect the robot's
Firebase command stream and serial logs for TLS, configuration, or state-write
errors. If revisions match but alarm values differ, compare the two lists
field-by-field, including order and `days`. If both lists match while the page
still says pending, check `lastSeen`, the selected robot, and the loaded
`/cloud.js` version; hard-reload the Playground after deploying Hosting assets.
If only the reported `target` is garbled while the legacy `alarmTarget` looks
correct, inspect firmware JSON serialization: stack-backed character arrays
must be copied into the state document before the callback returns.
With the current page logic, `alarmVersion` below 2 displays `unsupported`,
not `pending`. If the database shows version 1 while the page says pending,
the page/API and inspected database record are using different robot-state
snapshots; verify the selected robot and reload before changing database rules.
The database rules grant robot-state reads to authorized robot users and writes
to the robot identity, so no alarm-specific rule or server-side function is
required.

Changes under `public/` require a Hosting deployment; changes to
`database.rules.json` require a Database Rules deployment. Firmware changes
must be built and installed separately. The `dashboard_shell_test.js` test
covers alarm saving and the API's synchronized, pending, unsupported, and
unavailable results.

The selected robot's firmware version appears in Settings. Older firmware
continues to display its previous identifier or reports it as unavailable.
Admins can enable or dim the status LED and disable its activity indication.
The single-color LED uses fixed patterns: continuous fast blinking for
access-point mode, grouped pulses for connection and low-battery warnings,
and slow pulses during startup or firmware installation.
Admins can toggle **Allow beta versions** and Settings checks for updates when
opened. The version selector offers the latest three release builds and, when
enabled, beta builds. Reinstalling or downgrading requires confirmation; older
firmware may not understand data written by newer firmware. The robot displays
download progress on its screen and verifies the HTTPS connection and image
SHA-256 before installing to the inactive OTA partition. Robots without
OTA-capable firmware or a compatible partition layout need a one-time USB/serial
update first. Historical-version installs require firmware that supports the
versioned OTA manifest path; older OTA firmware can still install the latest
published version. Serial logs report OTA download throughput and free heap
every ten seconds to help distinguish Wi-Fi/TLS delays from flash-write issues.
OTA uses the shared `ChikoSecureClient`, but certificate validation is
deliberately disabled on the manifest and firmware-download client instances.
The Firebase Hosting chain fails ESP certificate validation with an
unacceptable-signature-hash error, including when tested with the WR3
intermediate. This is scoped to OTA; Firebase authentication, commands, and
other traffic continue to use certificate validation. TLS still encrypts the
connection, but the robot cannot authenticate the server.

**Security warning:** the manifest SHA-256 check detects a binary that differs
from the manifest, but it does not authenticate the manifest. A network attacker
able to intercept OTA traffic can replace both and install arbitrary firmware.
Only update over a trusted network; do not use this workaround on public or
otherwise untrusted Wi-Fi. The OTA manifest is not digitally signed.

Requirements for an update to work remain: the robot must be connected to
Wi-Fi, have synchronized system time, receive a valid manifest and matching
firmware file, and have a compatible OTA partition. The manifest size and
SHA-256 must match the binary, and each image must fit the 0x330000-byte OTA
slot in the current 8 MB dual-app layout. A larger image requires more flash
capacity and a compatible dual-app partition table.

Reconsider this choice when Firebase serves a chain accepted by the ESP
certificate bundle, when OTA moves to a compatible HTTPS host, or before using
OTA on untrusted networks. Restore certificate validation when the chain is
fixed. Alternatively, add signed-manifest verification with a protected
publisher key before considering untrusted networks; the current SHA-256 check
alone is not authentication.

Each successful `chiko_main` build publishes a versioned image, immutable
version manifest, rolling channel catalog, and latest-version legacy manifest
under `public/firmware/`. Three binaries and manifests are retained per channel;
deploy Hosting after building to make them available.
If an installed image fails to boot, this OTA flow does not automatically roll
back, so retain a wired recovery path.
With compatible firmware, admins can edit the robot name in Robot information
and save it with Settings. A name change reconnects Wi-Fi and changes the
hotspot and hostname; servo idle timeout is configured under Motion limits.
Power-off and wake hold durations are configured separately. Holding the
physical power button for the configured off duration starts a cancellable
three-second countdown; the default wake hold is one second. Settings also
provide admin-only power-off, reboot, and settings reset controls. Settings
reset preserves saved Wi-Fi credentials, cloud pairing, actions, Acts, and
faces.
Idle servos can release the robot's posture; automatic wake can move the robot.
The shared joint control waits for the robot to
confirm a command and for its status to update; check the robot if confirmation
is uncertain.
The battery icon estimates charge linearly from 3.3 V (0%) to 4.2 V (100%),
clamped to that range. The estimate can be inaccurate under load or while
charging. The icon is red at 10% or below, yellow at 20% or below, and green
otherwise; the tooltip also shows measured voltage and charging state. Wi-Fi uses
one, two, or three arcs for weak (below -75 dBm), fair (-75 to -61 dBm), or
strong (-60 dBm and above) signal; unavailable and last-reported values are
identified in their accessible labels and tooltips. The joint-power icon shows
the reported state and is disabled while offline or awaiting confirmation.
Use the shared `chiko-brand` wordmark and icon from `public/brand.css` across
the site. The brand name is **Chikobot** and the icon's eyes are `#00b8e6`.
Editable standalone SVG artwork lives in `public/assets`: `brand.svg` and
`chikobot-title.svg` are the brand, `chevron.svg` is the disclosure marker,
and `icons/` contains individual controls and status icons. Reference an
icon's `#icon` group with `<use>` or `ChikoIcons.svg`; register new dynamic
icons in `public/icons.js`. Use `data-ui-icon` for shared decorative page and
section icons, `data-content-icon` for Faces, Actions and Acts, and
`button[data-icon]` for accessible icon-only controls. The brand and title
SVGs contain their own styling; other icon colors come from CSS and inherited
custom properties. Battery icons include empty plus ten 10% levels, with and
without charging; the displayed icon rounds to the nearest 10%, while the
tooltip retains the estimated percentage.

## Firebase setup

1. Select the Firebase project in `.firebaserc` (currently `chiko-server`).
2. Register a Web App in Firebase Console and enable **Authentication →
   Sign-in method → Email/Password** and **Google** for user accounts, and
   **Anonymous** for robot devices. Configure the Google provider's support
   email and add the dashboard domain to Authentication's authorized domains.
3. Users can create an email/password account or sign in with Google from the
   dashboard. The ESP32 uses a separate anonymous identity; do not put a
   person's email or password in the firmware. Account creation is public when
   Email/Password sign-in is enabled; configure Firebase's abuse protections
   and password policy for your deployment.
4. Create a Realtime Database. A signed-in user can claim an unclaimed robot
   once; admins create dashboard invitation codes for existing accounts.
5. In the repository root, copy
   `include/chiko_firebase_config.local.example.h` to
   `include/chiko_firebase_config.local.h`. Fill in the Web API key and
   Realtime Database URL. Keep this local file out of version control; it is
   not currently ignored by Git.
6. Build and upload the `chiko_main` PlatformIO environment, then configure the
   robot's Wi-Fi from its temporary access point. On its first successful
   Firebase connection, the ESP32 creates an anonymous Firebase identity and
   stores its UID and refresh token in NVS. The UID is the robot ID and remains
   stable across reboots.
7. By default, double-tap the robot's back to show its robot ID. Sign in to the
   hosted dashboard, choose **Add robot**, and enter that ID. A successfully
   claimed robot appears in the account's robot selector.
8. Deploy the site and database rules from this folder:

   ```sh
   firebase deploy --only hosting,database
   ```

### Local Hosting test environment

From this folder, start the Hosting, Authentication, and Realtime Database
emulators together:

```powershell
npx -y firebase-tools@latest emulators:start --only hosting,auth,database --project demo-chikobot
```

Open `http://127.0.0.1:5000`. The browser configuration automatically uses the
demo project and local Auth/Database emulators on `localhost` or `127.0.0.1`;
production Firebase is not contacted from that local origin. The Emulator UI
is available at `http://127.0.0.1:4000`. Stop the emulators with `Ctrl+C`.

**ID-only claiming is a bearer-credential flow:** anyone who sees an
unclaimed robot's ID can claim it first. Only show or share the ID with the
person who should own that robot. A claimed robot cannot be claimed by another
account.

Google sign-in uses a pop-up. If it is blocked, allow pop-ups for the
dashboard and try again. A robot belongs to the Firebase account that claimed
it; switching sign-in methods does not transfer ownership to a different
account. If Firebase reports that an email is already in use with another
provider, sign in with the existing method.

## Account profile

The **User** menu in the app header opens profile settings and sign out. A profile
can have a screen name and a custom illustrated avatar. Use **Create or edit
avatar** to choose skin tone, hair style and color, eye color, an accessory, and
a background; the avatar blinks occasionally and respects reduced-motion
preferences. Password changes are available for email/password accounts and
require the current password. Google account passwords remain managed by Google.
Profile and avatar data are private to the Firebase account. The Public Store
shows the screen name on listings the user publishes.

## Sharing a robot

The original owner is an admin and cannot be removed or demoted. In Settings,
admins create a time-limited invitation code and choose member or admin. Share
that code with the intended account. The recipient signs in, chooses
**Accept invitation** in the dashboard, enters the code, and the robot appears
automatically. No email address is used for sharing.

Admins can change settings and edit or delete everyone's creations. Members can
play content and create their own actions, Acts and faces, but can edit or delete
only their own. Existing creations without an author belong to the original
owner. Removing access does not delete the person's creations. Revoking an
invitation immediately removes its access. Legacy membership records continue
to work; remove legacy entries separately when revoking access.

## Public Store

Signed-in users can browse and rate shared Faces, Actions and Acts at `/store`,
even when they have not linked a robot. Listings use the screen name saved in
the author's profile and never show email addresses. The selected robot's
library lists all Faces, Actions and Acts the signed-in user created or last
modified, with a publish action for each item. Publishing makes a listing
available to all signed-in users immediately. Authors can remove their own
listings.

Import copies content into an available slot on the selected robot without
replacing existing items. Importing an Action also copies its referenced Faces;
importing an Act includes its required Actions and Faces and remaps those
references to the new slots. Face copies queue a robot synchronization command.
An import that fails after copying dependencies reports which content was
already copied. Ratings are one thumbs-up per signed-in account; the displayed
total is derived from vote records. Download and active-user totals are not
collected. The database uses pseudonymous Firebase UIDs for authorship and
per-account votes, which signed-in users can read. Email addresses are not
included in public listings.

The dashboard writes directly to Realtime Database. Rules enforce roles,
creation ownership, action and face limits, and atomic face revision changes.
The dashboard and firmware validate the compressed face encoding; database
rules cannot decode and verify its bitmap contents. Only share access with
trusted people: a user bypassing the dashboard can submit malformed compressed
frames, which the robot rejects during synchronization.
Cloud configuration parse failures log the JSON parser error, payload size,
and available heap without logging payload contents. An empty successful
configuration response is logged with HTTP status, Content-Length, and heap
metrics instead of being parsed as JSON. Transient config-read failures retry
with bounded backoff from 2 to 15 seconds. HTTPS body-read failures report the
buffer reservation or stream-read result, byte count, and heap available
immediately before reading. Responses with a known Content-Length are read in
512-byte chunks to avoid HTTPClient's temporary 4 KB receive-buffer allocation.
The robot retains only a 64-bit fingerprint of the last-applied configuration
instead of another full JSON copy, and publishes state immediately after
applying settings.
For initial sync and periodic reconciliation, firmware reads a shallow
Realtime Database section index and fetches each present section separately,
avoiding one large combined configuration response; this behavior requires no
Hosting-side change.
Configuration changes carry per-section revisions for settings, Actions, Acts
and Playground. The dashboard sends a lightweight `syncConfig` notification on
the existing command stream after updating a revision, so the robot fetches the
changed section without opening a second TLS stream. Revision polling every 15
seconds and full reconciliation every minute recover missed notifications and
older dashboard writes. Settings and Playground writes update their data and
revision atomically; Action and Act transactions publish the revision after the
content write and retry transient revision/notification failures. The firmware
publishes applied section revisions in robot state, and the Actions and Acts
pages each show one floating, collection-level sync indicator. Unavailable or
stale robot state is not shown as synchronized. If an existing collection has
no revision marker, its status check creates one and queues a normal sync.

### Migration from the earlier backend

Back up the database before migrating. Build and install the new firmware on
each robot first, then wait for it to connect and publish its capabilities.
Disable or delete any previously deployed management endpoint before deploying
Hosting and database rules together; this causes a brief interruption in
management operations during the cutover. The dashboard refuses to change
actions, Acts or faces until the corresponding new firmware is connected.
Act step faces require firmware that publishes Act-face support to save. The
selected face must synchronize to the robot before the Act can be run.
An admin's first action or Act change upgrades that robot's collections;
members must wait for an admin to make this change. Existing actions, Acts,
faces and legacy memberships remain in place. Action and Act slots can become
sparse; the new firmware and dashboard compact them in the same order. Deleted
faces leave revisioned tombstones so offline copies can be removed safely.

Deploying Hosting and rules does not remove an old deployed management endpoint.
An administrator must remove it separately from the cloud project; its
privileged writes bypass the new authorization and revision checks.
Do not flash or deploy the isolated test build, which uses a local build counter.

To test account sharing locally, start the Authentication and Realtime Database
emulators for the `demo-chikobot` project. With their default
ports, run the following from the repository root in PowerShell:

```powershell
$env:FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9099'
$env:FIREBASE_DATABASE_EMULATOR_HOST = '127.0.0.1:9000'
$env:CHIKO_DATABASE_NAMESPACE = 'demo-chikobot'
node --test --test-concurrency=1 test\auth_flow_test.js test\database_access_test.js test\direct_database_access_test.js
```

The tests load the local database rules and replace their named test robots in
the emulator. Never point them at a production service. They exercise account
creation, invitation-code acceptance and revocation; they do not verify a real
Google consent pop-up or the production provider configuration.

Rules are generated from `generate-database-rules.js`; run
`node WebServer\generate-database-rules.js` from the repository root after
changing the generator, and test the resulting rules before deployment.

The `chiko_main` PlatformIO environment explicitly adds the ESP32 framework's
`Networking` library and resolves its `Network.h` include directory at build
time. This works around the current framework package omitting that transitive
include path from its Wi-Fi library build.

## Firmware build versions

The `chiko_main` build assigns `xyyyymmddzzzz`: `x` is `a`, `b`, or `r`
(alpha, beta, release), the date is UTC, and `zzzz` is a daily sequence from
0001 to 9999 shared across all three channels. Set `custom_release_channel`
in `platformio.ini`. All builders must use the same writable Git remote,
configured by `custom_counter_remote` (default `origin`).

Every non-clean PlatformIO invocation reserves a number before building; a
failed or interrupted build can leave a gap. Builders atomically advance a
dedicated `chiko-build-counter/YYYYMMDD` branch on that remote. The counter
commits contain an empty tree and counter metadata, not firmware source.
Network access and permission to create and update these branches are required;
the build fails rather than inventing a potentially duplicate number when the
remote is unavailable, protected, or the daily sequence is exhausted.
Build hosts must have accurate clocks. For an isolated test only,
`CHIKO_BUILD_COUNTER_REMOTE` can point to a separate Git remote; its builds
must not be distributed because their numbers are not globally coordinated.

The firmware uses the 8 MB flash partition layout to fit cloud support. When
switching from the default 4 MB layout, the NVS partition remains in place,
but the OTA and filesystem partitions move; back up any data stored there
before uploading.

The browser app configuration is in `public/firebase-config.js`; its
`databaseURL` must match the Realtime Database URL shown in Firebase Console,
including the region. Firebase Web
API keys identify the project and are public; Realtime Database rules and
Authentication protect the data. Restrict the key to the Firebase APIs and
website referrers in Google Cloud Console if desired. The pages load the
Firebase SDK from Firebase Hosting.

## Data model

- `/robots/{robotId}/ownerUid`: set once when a signed-in user claims the robot
- `/robots/{robotId}/members/{userUid}`: legacy account roles managed by admins
- `/robots/{robotId}/inviteCodes/{code}`: pending dashboard invitation metadata
- `/invitationsByCode/{code}`: code-to-robot mapping with role and expiry
- `/robots/{robotId}/deviceUid`: ESP32 registration marker required before a
  robot can be claimed
- `/users/{userUid}/robotIds/{robotId}`: that user's robot list; accepted
  invitation entries contain the code and are checked against the live mapping
- `/users/{userUid}/directory`: authenticated account email for the super-user
  directory
- `/users/{userUid}/webPresence/{connectionId}`: active authenticated web
  sessions; disconnected entries are removed automatically
- `/users/{userUid}/shopAdmin` and `/users/{userUid}/superUser`: role flags
  writable only by a different super-user
- `/users/{userUid}/profile`: private screen name and validated avatar options,
  readable and writable only by that account
- `/robots/{robotId}/config`: saved actions, Acts, settings, and Playground
  bindings
- `/robots/{robotId}/faceMeta` and `/faceData`: atomically updated face
  revisions, frame timing, and compressed bitmap frames; deletions retain tombstones
- `/robots/{robotId}/commands`: commands queued by the hosted pages and
  consumed by the ESP32
- `/robots/{robotId}/results`: command acknowledgments
- `/robots/{robotId}/state`: the latest robot status and heartbeat
- `/publicStore/profiles` and `/publicStore/handles`: signed-in users' public
  handles and their uniqueness index
- `/publicStore/items/{faces,actions,acts}`: public listings and per-account
  thumbs-up records; reads require sign-in

The ESP32 anonymous UID is the `robotId`; it authenticates using a refresh
token persisted in NVS, not an owner password. Cloud configuration changes are
synchronized to the robot and persisted in its existing NVS storage. Wi-Fi
SSIDs and passwords remain on-device and are never written to Realtime
Database. A robot must have internet access for cloud control; its local
access-point page is only for network provisioning.

## Action and Act editors

Use separators to group commands or Act steps, add descriptions, and collapse
groups. Commands and steps can also have comments, shown in their collapsed
summaries. Drag handles or use their arrow keys to reorder items. Expanded
separators move alone; collapsed separators move with their groups. Each routine
or Act supports up to 12 separators; descriptions and comments can each be up
to 80 characters, with 512 characters total for serialized metadata.
The editor opens when creating, editing or copying an item. Floating controls
provide Play, Reset and Save; changed items must be saved before whole-item
playback. Command and group previews use the editor's current contents.
Previews and Reset require compatible robot firmware and database rules.
The firmware currently in this repository does not implement these commands.
Reset requests a stop and runs Exit before moving joints to zero; Exit can
move the robot. Cloud Stop and Reset depend on connectivity and are not safety
interlocks. Unconfirmed commands may still run.

Deploy Hosting and the generated database rules together for this feature.
The robot ignores the editor metadata; it is included in configuration
downloads but is not stored in the robot's action or Act routines.

## Face Painter

The dashboard's **Face Painter** draws monochrome 128 × 64 frames, with
left/right and top/bottom symmetry, drawing, erasing, frame duplication,
reordering, timing, and a local animation preview with a moving playhead. The
Library shows all six slots: create a face in an empty slot, or edit, play/stop,
or delete a saved face using that slot's buttons. The editor saves to the
slot opened for editing; its floating save button highlights unsaved changes.
The preview, tracing-image controls, and layers are beside the drawing area.
Select frames and edit them using the integrated timeline and its controls. Use the
colored buttons above it to add a frame to Enter, Loop, or Exit. Each timeline
frame has its own routine, duration, duplicate, and delete controls.
The preview
button starts or immediately stops playback. Each robot has six face
slots. Each slot supports up to eight frames in each Enter, Loop, and Exit
routine; durations are 20–60000 ms. At least one Enter or Loop frame is
required. Without Loop frames, the last Enter frame stays visible until Exit.
Reassigned frames are inserted at the nearest boundary of the
destination routine. Drag timeline frames within or across routines, including
empty routines; focus a frame header and use the left/right arrow keys to
reorder it within its routine. A full eight-frame routine cannot accept another frame. Frame
reordering and routine changes support undo and redo.
Editor icon buttons have accessible names and hover tooltips; the account menu
retains text labels and supports keyboard dismissal.
Brush shapes, fill, line, spline, circle/oval and selection tools are available.
Shape handles remain editable until Apply (Enter) or Cancel (Esc). Up to six
layers are shared across frames; visibility controls the flattened bitmap sent
to the robot. Visible layers are fully opaque in the editor. Layer data is saved in the
cloud so it can be edited after loading. A tracing image can be added as an
onion layer; it stays on the device and is not saved.
Saving or deleting a face also queues a short-lived sync wake-up through the
robot's existing Firebase command stream. Periodic face-metadata checks remain
as a fallback if the robot is offline when the wake-up is sent. The robot
publishes face revisions immediately after storing or removing an offline copy,
and the live state listener updates the library's sync indicator without waiting
for its periodic face refresh.
When changed faces are being downloaded, the robot temporarily shows a
progress bar on its display; routine checks with no face changes leave the
display alone.
Frame overlay number controls independently show up to 23 previous and next frames in
Enter, Loop, Exit timeline order, without wrapping. Each overlaid frame uses a
distinct color matching its timeline marker; more distant frames fade. Where
overlays overlap, the nearest frame is shown (previous wins ties), and current
frame pixels take priority. These editor-only overlays respect layer visibility
and are not saved or included in playback.
Undo and redo cover drawing strokes, shapes, layers, frame edits, durations, and the face name;
use the buttons or Ctrl+Z and Ctrl+Shift+Z (Ctrl+Y also redoes). Loading or
starting a new face clears the editor history.
The Playground can play or stop a saved face, and an Action can select a face
by slot. Each Act step can also select an optional saved face. It starts before
the step and exits afterwards; eye and face commands in the Action can override
it. The selected face must synchronize before playback. Act step faces and the
Library's combined play/stop button require updated, connected firmware. Older
firmware cannot read the newer offline Act storage; back up Acts before
downgrading and restore them after connecting compatible firmware. Stopping a face or requesting a built-in
eye expression runs its Exit before returning to the eyes. Other display pages
and power-down take priority. Actions use the last synchronized offline version
of a slot; an Action that repeatedly selects a face can start it again after a
separate Stop Face command, so stop the Action to stop that repetition.

Save sends one atomic cloud update; a face changed since it was loaded must be
reloaded before saving over it.
The robot downloads one compressed frame at a time and publishes its saved
revision in its state. Each saved face's slot shows whether that revision is
synced, pending, or unavailable with an icon; the selected slot provides more detail. These statuses
describe saved cloud versions, not unsaved editor changes. If a refresh fails,
the sync status is shown as unavailable. Synchronization can take considerably
longer than a command, and
HTTPS requests during synchronization can temporarily delay commands. A face
being displayed is not replaced or deleted until playback finishes. Failed,
incomplete, or interrupted downloads retain the last complete offline copy and
are retried. A clock, Wi-Fi, or ID page pauses visible face playback; pending
Exit frames resume when the eyes page is shown.

Bitmap rows use one bit per pixel (1024 uncompressed bytes per frame), packed
least-significant-bit first and run-length encoded. A blank frame uses 16
compressed bytes; an incompressible frame uses at most 1032. Offline files use
two checksummed generations per slot to retain a valid copy after interrupted
writes. The worst-case compressed bitmap payload is approximately 291 KiB
for both copies of six full slots, plus metadata and filesystem overhead.
They live in the existing SPIFFS partition, not NVS. A completely erased
partition is initialized on first use; a nonblank partition that fails to
mount is never automatically formatted. Check serial logs for storage or sync
errors and preserve existing filesystem data before changing partitions.

Deploy both Hosting and the database rules and upload the new firmware to use
this feature. Older firmware does not understand face commands in saved
Actions; remove those commands before downgrading.

## Command latency

The robot listens to the command queue through the Realtime Database REST
event stream rather than waiting for its normal polling interval. The browser
continues to use the Firebase SDK and the existing queue and result paths.
Commands from the stream are persisted before execution, just like commands
recovered through polling.

To limit peak TLS memory, the robot closes the stream before executing a
command or making configuration, state, and result requests, then reconnects.
The initial stream snapshot recovers commands queued while it was disconnected.
If streaming fails or an event exceeds the bounded parser buffer, the robot
falls back to polling and retries streaming with bounded exponential backoff and
jitter. The parser uses a bounded event buffer and avoids keeping a second
full-size line buffer. A slow or failed HTTPS request can still delay commands;
this is not a hard real-time transport.

HTTPS clients use ESP-IDF's compiled-in CA bundle rather than pinning a Google
intermediate, and refuse TLS connections until the system clock has a plausible
UTC time. Keep the PlatformIO ESP32 framework current so its trust bundle
receives root-certificate updates. Certificate verification is never disabled.
Cloud configuration updates are validated with a specific rejection reason;
collection changes are deferred while an Action or Act is running and retried
on the next configuration poll.

If the robot displays **ID not ready**, Wi-Fi alone does not establish its
Firebase identity. **Firebase not set** means the firmware was built without
the local configuration file. After adding it, rebuild and upload the firmware.
If the screen says **Check cloud logs**, check the serial monitor at 115200 baud
for Firebase errors, and verify internet access and that Anonymous sign-in is
enabled. The first identity also requires a working system clock for HTTPS.

The robot records pending command IDs before executing them, so a failed result
upload does not repeat a calibration or other command. If the robot restarts
before recording the result, it reports an unknown outcome rather than running
the command again. A dashboard timeout does not prove that a command failed;
check the robot before retrying. While a command result cannot be published,
later cloud commands wait in the queue. Each command also writes its pending
record and result to NVS.
