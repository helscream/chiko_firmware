import hashlib
import json
import os
import re
from pathlib import Path


CHANNEL_NAMES = {"a": "alpha", "b": "beta", "r": "release"}
MAX_OTA_IMAGE_SIZE = 0x330000
VERSION_PATTERN = re.compile(r"^[abr][0-9]{12}$")


def publish_firmware(project_dir, build_dir, channel, version):
    channel_name = CHANNEL_NAMES.get(channel)
    if not channel_name:
        raise ValueError("Firmware channel must be alpha, beta, or release.")
    if not VERSION_PATTERN.fullmatch(version) or version[0] != channel:
        raise ValueError("Firmware version does not match its release channel.")

    source = Path(build_dir) / "firmware.bin"
    if not source.is_file():
        raise FileNotFoundError("PlatformIO did not produce firmware.bin.")
    size = source.stat().st_size
    if size <= 0 or size > MAX_OTA_IMAGE_SIZE:
        raise ValueError("Firmware image exceeds the OTA app partition size.")

    destination_dir = Path(project_dir) / "WebServer" / "public" / "firmware" / channel_name
    destination_dir.mkdir(parents=True, exist_ok=True)
    binary_name = version + ".bin"
    destination = destination_dir / binary_name
    temporary_binary = destination.with_suffix(".bin.tmp")
    digest = hashlib.sha256()
    with source.open("rb") as input_file, temporary_binary.open("wb") as output_file:
        while True:
            block = input_file.read(64 * 1024)
            if not block:
                break
            digest.update(block)
            output_file.write(block)
    os.replace(temporary_binary, destination)

    manifest = {
        "target": "chiko_main",
        "channel": channel_name,
        "version": version,
        "binary": binary_name,
        "size": size,
        "sha256": digest.hexdigest(),
    }
    manifest_path = destination_dir / "manifest.json"
    temporary_manifest = manifest_path.with_suffix(".json.tmp")
    temporary_manifest.write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary_manifest, manifest_path)

    old_binaries = sorted(
        (path for path in destination_dir.glob("*.bin") if path != destination),
        key=lambda path: path.name,
        reverse=True,
    )
    for old_binary in old_binaries[2:]:
        old_binary.unlink()

    print("Published {} firmware to {}".format(version, destination))
    return manifest
