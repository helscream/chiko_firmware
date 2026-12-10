import re
import sys
from pathlib import Path

Import("env")

project_dir = Path(env.subst("$PROJECT_DIR"))
if env.subst("$PIOENV") == "chiko_main" and not env.IsCleanTarget():
    sys.path.insert(0, str(project_dir / "scripts"))
    from firmware_artifacts import publish_firmware

    def publish_built_firmware(target, source, env):
        build_dir = Path(env.subst("$BUILD_DIR"))
        version_header = build_dir / "chiko_build_version.h"
        if not version_header.is_file():
            raise RuntimeError("The firmware build version header is missing.")
        match = re.search(
            r'#define CHIKO_BUILD_VERSION "([^"]+)"',
            version_header.read_text(encoding="utf-8"),
        )
        if not match:
            raise RuntimeError("Could not read the firmware build version.")

        publish_firmware(
            project_dir,
            build_dir,
            env.GetProjectOption("custom_release_channel"),
            match.group(1),
        )

    env.AddPostAction("$BUILD_DIR/${PROGNAME}.bin", publish_built_firmware)
