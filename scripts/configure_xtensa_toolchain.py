import os
from pathlib import Path

Import("env")

if env.subst("$PIOENV") == "chiko_main":
    toolchain_dir = env.PioPlatform().get_package_dir(
        "toolchain-xtensa-esp-elf")
    if not toolchain_dir:
        raise RuntimeError("Could not locate the ESP32 Xtensa toolchain package.")

    compiler_name = "xtensa-esp32-elf-g++"
    if os.name == "nt":
        compiler_name += ".exe"

    toolchain_dir = Path(toolchain_dir)
    bin_dirs = (
        toolchain_dir / "bin",
        toolchain_dir / "xtensa-esp-elf" / "bin",
    )
    for bin_dir in bin_dirs:
        if (bin_dir / compiler_name).is_file():
            env.PrependENVPath("PATH", str(bin_dir))
            break
    else:
        raise RuntimeError(
            "Could not find {} in the ESP32 Xtensa toolchain package.".format(
                compiler_name))
