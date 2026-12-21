
# ChikoBot Firmware

Firmware and libraries for ChikoBot, an ESP32-based robot platform. This project includes main robot logic, hardware drivers, face/eye animation, and a suite of test and example applications.

## Features
- Modular code for robot control, sensors, and peripherals
- OLED face/eye animation with U8g2
- Accelerometer (BMA250) support
- Multiple test and example programs
- PlatformIO-based build system

## Project Structure

```
├── src/main_code/        # Main application code
├── src/examples/         # Example sketches and test programs
├── lib/                  # Libraries (face, sensors, etc.)
├── platformio.ini        # PlatformIO configuration
└── README.md             # This file
```

## Firebase Web Application

The Playground, Actions, Acts, Calibration, and Settings pages are hosted by
Firebase Hosting from `WebServer/public/`. They use Firebase Authentication
and Realtime Database to send commands and store robot configuration. The
ESP32 authenticates to Firebase and polls for commands; its local access point
serves only the Wi-Fi provisioning page needed when no configured network is
available. See [`WebServer/README.md`](WebServer/README.md) for Firebase setup.

Acts are ordered sequences of saved custom actions. Each step can choose its
loop count and whether to run that action's Enter and Exit routines. Acts can
also be assigned to Playground direction or custom buttons.

The cloud Settings page includes a global joint-speed limit of 100-720 degrees
per second, per-joint angle limits, and configurable power-button stop/sleep
behavior. Wi-Fi credentials are configured only from the robot's local
access-point setup page. The power button can stop actions on press and use a
configurable hold duration for deep sleep and wake.
Status LED settings control its enable state, brightness, and activity
indication. The single-color LED uses a continuous fast blink in access-point
mode, with distinct patterns for connection, low-battery, and update states.
Existing settings are migrated automatically when the stored format is upgraded.
Playground can route each of the six double-tap sensor sides to any saved
Action, Act, or Face, or restore its built-in default. Actions and Faces can
run 1–5 loops per double-tap assignment; Acts always run once. The defaults
are Top: look up, Bottom: look down, Left: clock, Right: Wi-Fi, Back: robot ID,
and Front: built-in dance. Each sensor side has its own Save control. See the
[double-tap assignment API and firmware contract](WebServer/README.md#playground-double-tap-assignment-api-and-firmware-contract)
for the cloud endpoint, Firebase schema and rules, capability version, storage
migration, and shared playback libraries. The Actions editor retains a
per-action trigger toggle; new Actions are disabled until assigned in
Playground. The Actions editor can expand or collapse all commands and
proportionally scale joint-command speeds across its routines.

## Shared Firmware Communication and Controls

Cloud-backed firmware features use the shared `lib/chiko_firebase` client,
initialized by `lib/chikobot/chikobot.cpp`. Add settings handling through its
configuration callback, export applied values through the shared state
callback, and call `notifyChikoFirebaseStateChanged()` after runtime state
changes. The dashboard's shared `WebServer/public/cloud.js` client publishes
live robot snapshots as `chiko:robot-state` events; Playground features should
use that event for synchronization feedback instead of creating their own
Firebase state listeners.
State callbacks serialize into a `String` and must return failure if their JSON
document overflows or serialization is incomplete. The shared client sends the
complete string payload and streams responses with a smaller-reservation
fallback and geometric growth, so future state/configuration fields are not
constrained by a hard-coded 4 KB state buffer. Known-length HTTP response
bodies are limited to 64 KiB to protect the ESP32 heap.
When adding stack-backed character arrays to an ArduinoJson document, pass them
through a `const char*` pointer so the document copies the text before the
source storage expires. Passing a const character array directly can make the
document retain a pointer to temporary state and publish corrupted strings.
For configuration sync, the robot first reads Firebase's shallow section
index and then fetches Actions, Acts, Settings, and Playground individually
instead of buffering the full configuration document.

Alarm scheduling, its API contract, runtime behavior, and troubleshooting are
documented in [`WebServer/README.md`](./WebServer/README.md#alarm-synchronization-contract-and-diagnosis).
Settings, Actions, Acts, and Playground changes are written to Realtime
Database with a section revision and a `syncConfig` notification. The robot
applies the changed section and publishes state immediately; periodic revision
checks recover if a notification is missed. Alarm sync status compares the
saved alarm list with the alarms reported in the robot's live state. On serial
at 115200 baud, look for `Applied N alarm settings`, `Rejected cloud
configuration`, `Applied changed settings configuration`, and `Failed to read
configuration revisions` to distinguish a rejected alarm from a communication
or publication delay. Firebase TLS starts only after system time is valid, so
an initial `Waiting for valid system time before Firebase TLS` message is
expected until NTP completes.

Firebase uses the ESP32 Arduino framework's `HTTPClient` and secure Wi-Fi
client for HTTPS. Response reading uses the Arduino `Client` interface rather
than depending directly on the framework's `NetworkClient` type. The framework
`Network` library remains a required PlatformIO dependency: the framework's
Wi-Fi headers include it. Its networking implementation cannot be replaced by
a local robot communication API because Firebase is reached over Wi-Fi/HTTPS.
Known-length response buffers are allocated after the HTTPS request begins,
then the TLS connection is closed before copying the response into a `String`.
Do not reserve a large response buffer before TLS certificate verification;
doing so can starve the TLS handshake. Configuration section requests keep
those response buffers smaller. In serial errors, `-10` is
`HTTPC_ERROR_STREAM_WRITE` (response-buffer failure), not an HTTP transport
status; HTTP 200 confirms the server returned a successful response.

The main loop polls `pollChikoPowerButton()` as the common physical stop
control. When stop is enabled, a press calls `stopCustomAction()` (the shared
runner stop for saved Actions and Acts) and stops built-in Chiko actions; a
configured hold can start the power-off countdown. New motion features should
use the shared action/Act runner or extend this central stop path rather than
adding a feature-specific POWER-button handler. The FUNCTION button toggles
Wi-Fi mode while the Wi-Fi screen is open.

## Requirements
- ESP32 Dev Board (e.g., ESP32-DevKitC)
- Windows, macOS, or Linux PC

## Step-by-Step: Install VS Code and PlatformIO

### 1. Install Visual Studio Code
- Download VS Code from [https://code.visualstudio.com/](https://code.visualstudio.com/)
- Run the installer and follow the prompts to complete installation.

### 2. Install PlatformIO Extension for VS Code
- Open VS Code.
- Go to the Extensions view (Ctrl+Shift+X).
- Search for `PlatformIO IDE`.
- Click **Install** on the PlatformIO IDE extension (by PlatformIO Labs).
- Wait for installation to complete (it may take a few minutes).

### 3. Clone the Project Repository
Open a terminal (in VS Code: Ctrl+` or use your OS terminal) and run:
```
git clone https://gitlab.com/chikobot/chiko_firmware.git
cd chiko_firmware
```

### 4. Open the Project in VS Code
- In VS Code, go to `File > Open Folder...`
- Select the `chiko_firmware` directory you just cloned.

### 5. Configure PlatformIO for Your Board (Optional)
- Open `platformio.ini` in the project root.
- Make sure the `board` field in your environment matches your ESP32 board (e.g., `esp32dev`).
- Save the file if you make changes.

### 6. Build, Upload, and Monitor
- Open the PlatformIO sidebar (alien icon on the left).
- Under "PROJECT TASKS", expand your desired environment (e.g., `chiko_main`).
- Click **Build** to compile, **Upload** to flash, and **Monitor** to view serial output.
- Default serial baud rate is 115200.

---

## Quick Start (Summary)
1. Install VS Code
2. Install PlatformIO IDE extension
3. Clone this repo and open it in VS Code
4. Build, upload, and monitor using PlatformIO sidebar

## Running Examples
- Each example or test has its own environment in `platformio.ini`.
- To run an example, build/upload the corresponding environment.
- You can add new examples in the `examples/` folder and create a new environment with a `build_src_filter` in `platformio.ini`.

## Test Your OWN Code
1. Edit `src/main_code/main.cpp´.
2. Select `chiko_main` environment under "PROJECT TASKS"
3. Build and upload the `main.cpp`.
4. Monitor the out using `Serial Terminal`.

## VS Code/PlatformIO Tips
- Use the PlatformIO sidebar for all build, upload, and monitor tasks.
- Use "Clean" if you encounter strange build errors.
- You can have multiple environments for different tests/examples.
- Use `build_src_filter` to control which files are compiled for each environment.

## Detailed Tutorials, Library Discription and Workflow
1. [How to setup the development envoirnment](https://github.com/helscream/chiko_firmware/wiki/Setup-Development-Environment).
2. [Tutorails](https://github.com/helscream/chiko_firmware/wiki/Firmware-Tutorial)
3. All more in the [Wiki](https://github.com/helscream/chiko_firmware/wiki) of the Repo.

## OTA firmware updates

Successful non-clean `chiko_main` builds publish a versioned image and SHA-256
manifest under `WebServer/public/firmware/` for the channel selected by
`custom_release_channel`. Three binaries and version manifests are retained per
channel, with a no-cache catalog and a legacy latest manifest. Deploy the
Firebase Hosting site after building. Robot admins are notified of newer
firmware when Settings opens and can select a retained version, including a
reinstall or downgrade, with beta builds available by opt-in. OTA requires a
robot already running compatible firmware and a dual-app partition layout;
older robots need a one-time wired flash. Keep the robot powered on and
connected during installation. A newly installed image that fails to boot may
require wired recovery. OTA uses the shared secure client, but currently
disables certificate validation for its two requests because Firebase Hosting's
chain is rejected by the ESP verifier. This does not disable certificate
validation for other Firebase traffic; see the OTA security warning in
[`WebServer/README.md`](WebServer/README.md#ota-firmware-updates).

## Contributing
Contributions are welcome! Please fork the repo and submit a merge request.

## License
See `LICENSE` file for details.

## Authors
ChikoBot Team and contributors.
