import hashlib
import json
import os
import re
from pathlib import Path


CHANNEL_NAMES = {"a": "alpha", "b": "beta", "r": "release"}
MAX_OTA_IMAGE_SIZE = 0x330000
VERSION_PATTERN = re.compile(r"^[abr][0-9]{12}$")


def _write_json(path, value):
    temporary_path = path.with_suffix(path.suffix + ".tmp")
    temporary_path.write_text(
        json.dumps(value, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary_path, path)


def _manifest_for(binary_path, channel_name, version):
    digest = hashlib.sha256()
    with binary_path.open("rb") as image:
        for block in iter(lambda: image.read(64 * 1024), b""):
            digest.update(block)
    return {
        "target": "chiko_main",
        "channel": channel_name,
        "version": version,
        "binary": binary_path.name,
        "size": binary_path.stat().st_size,
        "sha256": digest.hexdigest(),
    }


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

    version_prefix = channel
    matching_binaries = (
        path for path in destination_dir.glob("*.bin")
        if re.fullmatch(version_prefix + r"[0-9]{12}\.bin", path.name))
    binaries = []
    for binary_path in matching_binaries:
        binary_size = binary_path.stat().st_size
        if binary_size <= 0 or binary_size > MAX_OTA_IMAGE_SIZE:
            binary_path.unlink()
            continue
        binaries.append(binary_path)
    binaries.sort(
        key=lambda path: path.stem[1:],
        reverse=True,
    )
    retained = binaries[:3]
    versions_dir = destination_dir / "versions"
    versions_dir.mkdir(exist_ok=True)
    manifests = []
    retained_versions = set()
    for binary_path in retained:
        retained_version = binary_path.stem
        retained_versions.add(retained_version)
        if retained_version == version:
            manifest = {
                "target": "chiko_main",
                "channel": channel_name,
                "version": version,
                "binary": binary_name,
                "size": size,
                "sha256": digest.hexdigest(),
            }
        else:
            manifest = _manifest_for(binary_path, channel_name, retained_version)
        manifests.append(manifest)
        _write_json(versions_dir / (retained_version + ".json"), manifest)

    for binary_path in binaries[3:]:
        binary_path.unlink()
    for manifest_path in versions_dir.glob("*.json"):
        if manifest_path.stem not in retained_versions:
            manifest_path.unlink()

    latest = manifests[0]
    _write_json(destination_dir / "manifest.json", latest)
    _write_json(destination_dir / "catalog.json", {
        "target": "chiko_main",
        "channel": channel_name,
        "versions": manifests,
    })

    print("Published {} firmware to {}".format(version, destination))
    return next((entry for entry in manifests if entry["version"] == version), latest)
