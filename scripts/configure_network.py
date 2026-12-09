from pathlib import Path
import os
import sys

Import("env")

sys.path.insert(0, str(Path(env.subst("$PROJECT_DIR")) / "scripts"))
from build_version import allocate_version

if env.subst("$PIOENV") == "chiko_main":
    framework_dir = env.PioPlatform().get_package_dir(
        "framework-arduinoespressif32")
    if not framework_dir:
        raise RuntimeError("Could not locate the ESP32 Arduino framework package.")
    network_include_dir = Path(framework_dir) / "libraries" / "Network" / "src"
    if not (network_include_dir / "Network.h").is_file():
        raise RuntimeError("ESP32 framework is missing libraries/Network/src/Network.h.")
    env.Append(CPPPATH=[str(network_include_dir)])

    build_dir = Path(env.subst("$BUILD_DIR"))
    if not env.IsCleanTarget():
        channel = env.GetProjectOption("custom_release_channel")
        remote = os.environ.get("CHIKO_BUILD_COUNTER_REMOTE",
                                env.GetProjectOption("custom_counter_remote"))
        version = allocate_version(env.subst("$PROJECT_DIR"), remote, channel)
        build_dir.mkdir(parents=True, exist_ok=True)
        header = build_dir / "chiko_build_version.h"
        header.write_text('#pragma once\n#define CHIKO_BUILD_VERSION "{}"\n'.format(version),
                          encoding="utf-8")
        print("Chikobot firmware version: " + version)
    env.Append(CPPPATH=[str(build_dir)])
