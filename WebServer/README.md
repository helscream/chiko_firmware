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
Use the shared `chiko-brand` wordmark and icon from `public/brand.css` across
the site. The brand name is **Chikobot** and the icon's eyes are `#00b8e6`.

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
4. Create a Realtime Database and deploy `database.rules.json`. A signed-in
   user can claim an unclaimed robot once. The rules grant access only to that
   robot's anonymous device UID and its claimed owner.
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

The `chiko_main` PlatformIO environment explicitly adds the ESP32 framework's
`Networking` library and resolves its `Network.h` include directory at build
time. This works around the current framework package omitting that transitive
include path from its Wi-Fi library build.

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
- `/robots/{robotId}/deviceUid`: ESP32 registration marker required before a
  robot can be claimed
- `/users/{userUid}/robotIds/{robotId}`: that user's robot list
- `/robots/{robotId}/config`: saved actions, Acts, settings, and Playground
  bindings
- `/robots/{robotId}/faceMeta` and `/faceData`: face revisions, frame timing,
  and compressed bitmap frames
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

## Face Painter

The dashboard's **Face Painter** draws monochrome 128 × 64 frames, with
left/right and top/bottom symmetry, drawing, erasing, frame duplication,
reordering, timing, and a local animation preview. Each robot has six face
slots. Each slot supports up to eight frames in each Enter, Loop, and Exit
routine; durations are 20–60000 ms. At least one Enter or Loop frame is
required. Without Loop frames, the last Enter frame stays visible until Exit.
The Playground can play or stop a saved face, and an Action can select a face
by slot; Acts can use those Actions. Stopping a face or requesting a built-in
eye expression runs its Exit before returning to the eyes. Other display pages
and power-down take priority. Actions use the last synchronized offline version
of a slot; an Action that repeatedly selects a face can start it again after a
separate Stop Face command, so stop the Action to stop that repetition.

Save sends one atomic cloud update; simultaneous editors use last-save-wins.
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

To limit peak TLS memory, the robot closes the stream before executing a
command or making configuration, state, and result requests, then reconnects.
The initial stream snapshot recovers commands queued while it was disconnected.
If streaming fails or an event exceeds the bounded parser buffer, the robot
falls back to polling and periodically retries streaming. A slow or failed
HTTPS request can still delay commands; this is not a hard real-time transport.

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
