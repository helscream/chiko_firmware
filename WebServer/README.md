# Chikobot Firebase Web Server

The pages in `public/` are hosted by Firebase Hosting. They use Firebase
Authentication and Realtime Database directly; the ESP32 is a Firebase client
and does not expose a robot-control HTTP server. The ESP32 retains a small
access-point page at `/` solely for entering Wi-Fi credentials when it cannot
connect to a configured network.
The older pages under `lib/chiko_wifi/web_pages/` are not served or included
in the firmware; the hosted pages in `public/` are the active dashboard.
The dashboard adapts to phone, tablet, and desktop widths and automatically
follows the device's light or dark appearance setting.
The public landing page is at `/`; use **Open dashboard** to sign in and
manage a robot at `/dashboard`.
The dashboard opens the Playground; its shared navigation and live robot status
remain available on every dashboard page. Joint calibration is under Settings.
Admins can use the gear on Playground controls to assign the arrows and rename
or assign shortcuts in place; Save applies the shared settings, and Cancel
discards edits. The Stop button remains available while editing.
The selected robot's firmware version appears in Settings. Older firmware
continues to display its previous identifier or reports it as unavailable.
Admins can change the shared robot name (1–32 ASCII letters, digits, spaces,
underscores or hyphens). This reconnects Wi-Fi, changes the access-point SSID,
and changes the station hostname. Updating firmware is required to edit it.
Settings also controls the servo idle timeout (1–3600 seconds, default 30).
After that long without motion or an active routine, the servos turn off:
the robot can lose posture or fall. A motion request automatically powers them
back on and may move the robot; a manual power-off remains off until manually
enabled. During an Action or Act, double taps are ignored except the active
Action's assigned tap, which requests a graceful stop. Previewed Actions have
no assigned tap; an Act uses the current step's Action assignment.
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
icons in `public/icons.js`. The brand and title SVGs contain their own styling;
other icon colors come from CSS and inherited custom properties. Battery icons
include empty plus ten 10% levels, with and without charging; the displayed
icon rounds to the nearest 10%, while the tooltip retains the estimated
percentage.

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
   once; admins can invite accounts by their verified email address.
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
7. Double-tap the robot's back to show its robot ID. Sign in to the hosted
   dashboard, choose **Add robot**, and enter that ID. A successfully claimed
   robot appears in the account's robot selector.
8. Deploy the site and database rules from this folder:

   ```sh
   firebase deploy --only hosting,database
   ```

**ID-only claiming is a bearer-credential flow:** anyone who sees an
unclaimed robot's ID can claim it first. Only show or share the ID with the
person who should own that robot. A claimed robot cannot be claimed by another
account.

Google sign-in uses a pop-up. If it is blocked, allow pop-ups for the
dashboard and try again. A robot belongs to the Firebase account that claimed
it; switching sign-in methods does not transfer ownership to a different
account. If Firebase reports that an email is already in use with another
provider, sign in with the existing method.

## Sharing a robot

The original owner is an admin and cannot be removed or demoted. In Settings,
admins enter the exact email address used by the recipient's account and choose
member or admin. The recipient verifies that email, signs in again and enters the
robot ID using **Add robot**. No email is sent automatically; share the robot ID
with the intended recipient separately. Email addresses must match exactly.

Admins can change settings and edit or delete everyone's creations. Members can
play content and create their own actions, Acts and faces, but can edit or delete
only their own. Existing creations without an author belong to the original
owner. Removing access does not delete the person's creations. A member can
also use Add robot with the robot ID to repair a missing robot-list entry after
the admin has granted access. Revoking an invitation immediately removes its
access, even if an old index entry remains. Legacy membership records continue
to work; if an account has both a legacy membership and an invitation, remove
both entries to revoke all access.

The dashboard writes directly to Realtime Database. Rules enforce roles,
creation ownership, action and face limits, and atomic face revision changes.
The dashboard and firmware validate the compressed face encoding; database
rules cannot decode and verify its bitmap contents. Only share access with
trusted people: a user bypassing the dashboard can submit malformed compressed
frames, which the robot rejects during synchronization.

### Migration from the earlier backend

Back up the database before migrating. Build and install the new firmware on
each robot first, then wait for it to connect and publish its capabilities.
Disable or delete any previously deployed management endpoint before deploying
Hosting and database rules together; this causes a brief interruption in
management operations during the cutover. The dashboard refuses to change
actions, Acts or faces until the corresponding new firmware is connected.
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
the emulator. Never point them at a production service. They exercise email
sign-up, verification, invitation linking and revocation; they do not verify a
real Google consent pop-up or the production provider configuration.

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
- `/robots/{robotId}/invitations/{encodedEmail}`: admin-managed email invitations
- `/robots/{robotId}/deviceUid`: ESP32 registration marker required before a
  robot can be claimed
- `/users/{userUid}/robotIds/{robotId}`: that user's robot list; invitation
  entries contain the encoded email key and are checked against the live invitation
- `/robots/{robotId}/config`: saved actions, Acts, settings, and Playground
  bindings
- `/robots/{robotId}/faceMeta` and `/faceData`: atomically updated face
  revisions, frame timing, and compressed bitmap frames; deletions retain tombstones
- `/robots/{robotId}/commands`: commands queued by the hosted pages and
  consumed by the ESP32
- `/robots/{robotId}/results`: command acknowledgments
- `/robots/{robotId}/state`: the latest robot status and heartbeat

The ESP32 anonymous UID is the `robotId`; it authenticates using a refresh
token persisted in NVS, not an owner password. Cloud configuration changes are
synchronized to the robot and persisted in its existing NVS storage. Wi-Fi
SSIDs and passwords remain on-device and are never written to Realtime
Database. A robot must have internet access for cloud control; its local
access-point page is only for network provisioning.

The dashboard navigation, robot selector, and robot status stay visible while
scrolling, smoothly docking at the top of the page. The selector's dot shows
online or offline status; hover over it for details. Page status messages also
appear in this strip with a brief pulse for new messages, and Settings has a
floating Save button. Status and editor collapse animations respect the system's
reduced-motion preference.

## Action and Act editors

Use separators to group subsequent commands or Act steps up to the next
separator. A separator can have a description and can collapse or expand its
group; moving or removing it changes the group boundaries. Each command or
step can also have an optional comment shown in its collapsed summary. These
are editor metadata, not robot commands, and are saved and copied with the item.
Each Action routine has controls to collapse or expand all its commands and
separator groups independently of the other routines.
Command summaries show the command type and, for joint movements, their speed.
The inline tree connects each routine or Act to its groups and ordered items.
Play on a command or separator runs the current selection once, without saving
it or automatically running the rest of the Action. Act step and group Play
uses the saved referenced Actions with the editor's current loop, Enter and
Exit options. Empty groups cannot be played. These previews require updated
firmware and database rules; older firmware rejects them.
Drag the handle on a command or Act step to reorder it within its routine or
Act, including across separator boundaries. Use the handle's arrow keys or
the move buttons for keyboard reordering; Escape cancels an active drag.
Separators can also be reordered: an expanded separator moves alone, while a
collapsed separator moves with its commands or steps through the next separator.
Moving a separator changes the group boundaries at its destination.
Collapsing a group does not change execution. Each routine or Act supports up
to 12 separators; descriptions and comments can each be up to 80 characters,
with 512 characters total for the item's serialized metadata including
positions. The floating Save button keeps the item open for further editing;
use New in the editor to start another item. The editor opens when creating,
editing or copying an item and closes on Cancel.

Deploy Hosting and the generated database rules together for this feature.
The robot ignores the editor metadata; it is included in configuration
downloads but is not stored in the robot's action or Act routines.

The editor has floating Play, Reset and Save controls. Whole-item Play uses the
saved item and is disabled for an edited Action or Act until changes are saved;
the Save button is highlighted while changes are pending. Play changes to Stop
for any active or unconfirmed routine and when the reported state is stale.
Play is disabled until a recent status is available. Reset requests a stop,
runs the current routine's Exit, then moves all joints to zero at 50% speed.
Reset does not enable joint power and is rejected if the joints are disabled
or another non-Action motion is active. Stop can cancel a pending reset before
the robot begins processing its zero movement; once processing begins, Stop
does not guarantee cancellation. Reset requires updated firmware and database rules.
An unconfirmed start or reset may still have
run; an unconfirmed Stop does not mean the robot stopped. Stop interrupts the
current routine and then runs its configured Exit routine, which can move the
joints. Already commanded joint movements can continue until they finish or
an Exit command changes their targets. An Action command/group preview has no
automatic Exit routine; an Act preview uses the current step's Exit behavior.
An Action selection leaves its final eye or face state visible after completion.
When enabled in Settings, the physical
power button requests the same local stop without relying on Wi-Fi. Cloud
control depends on the network and must not be treated as an emergency stop.
Neither stop is a safety interlock: a previously queued cloud start can still
run after a physical stop, and commands from different clients can race.

## Face Painter

The dashboard's **Face Painter** draws monochrome 128 × 64 frames, with
an always-visible pixel grid, symmetry guides, left/right and top/bottom symmetry,
drawing, erasing, flood fill, frame duplication,
reordering, timing, and a local animation preview.
The preview timeline shows frames in duration proportion; its playhead follows
Enter, repeats Loop, and moves to Exit when Preview exit is pressed. The timeline
uses the same snapshot as the running preview, so edits appear after it ends or
is restarted.
The pencil and eraser offer icon buttons for square, horizontal rectangular, and
two diagonal 1:3 brushes. The size slider sets brush thickness from 1 to 16 pixels; diagonal
brushes are rasterized onto the pixel grid. The snapped brush preview is clipped
at the canvas edges and replaces the pointer over the drawing area for pencil
and eraser, showing their selected shape and size. Fill affects only enclosed unlit
areas; areas connected to the canvas edge are left unchanged.
Each robot has six face slots. Each slot supports up to eight frames in each Enter, Loop, and Exit
routine; durations are 20–60000 ms. At least one Enter or Loop frame is
required. Without Loop frames, the last Enter frame stays visible until Exit.
Editor and account icon buttons have accessible names and hover tooltips;
sign-in controls retain text labels.
The Playground can play or stop a saved face, and an Action can select a face
by slot; Acts can use those Actions. Stopping a face or requesting a built-in
eye expression runs its Exit before returning to the eyes. Other display pages
and power-down take priority. Actions use the last synchronized offline version
of a slot; an Action that repeatedly selects a face can start it again after a
separate Stop Face command, so stop the Action to stop that repetition.

Save sends one atomic cloud update; a face changed since it was loaded must be
reloaded before saving over it.
The robot downloads one compressed frame at a time and publishes its saved
revision in its state. The dashboard reports when that revision is available
offline. Synchronization can take considerably longer than a command, and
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
While a command result is awaiting publication, the robot checks the queue for
an explicit Stop and handles it separately without re-executing the pending
command. Before acknowledging that Stop, the robot removes earlier queued
Action and Act starts; their callers will see an unconfirmed command. Firebase
push-key ordering depends on client clocks, so this is not a guarantee across
unsynchronized clients. Stop still cannot reach the robot if its network
connection fails.

To limit peak TLS memory, the robot closes the stream before executing a
command or making configuration, state, and result requests, then reconnects.
The initial stream snapshot recovers commands queued while it was disconnected.
If streaming fails or an event exceeds the bounded parser buffer, the robot
falls back to polling and periodically retries streaming. A slow or failed
HTTPS request can still delay commands; this is not a hard real-time transport.
The local Wi-Fi setup server runs only in access-point mode, freeing its task
stack for TLS while the robot is connected to a network. TLS failures can still
prevent cloud commands, including Stop, from reaching the robot.

The firmware trusts Google's WR1 intermediate in addition to its roots to
reduce peak TLS verification memory for the current database certificate chain.
WR1 expires in February 2029, and Google can rotate intermediates earlier;
maintainers should review the embedded trust certificates when chains change.
The roots remain available for other chains, subject to the robot's memory.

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
