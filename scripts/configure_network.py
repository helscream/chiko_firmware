from pathlib import Path

Import("env")

if env.subst("$PIOENV") == "chiko_main":
    framework_dir = env.PioPlatform().get_package_dir(
        "framework-arduinoespressif32")
    if not framework_dir:
        raise RuntimeError("Could not locate the ESP32 Arduino framework package.")
    network_include_dir = Path(framework_dir) / "libraries" / "Network" / "src"
    if not (network_include_dir / "Network.h").is_file():
        raise RuntimeError("ESP32 framework is missing libraries/Network/src/Network.h.")
    env.Append(CPPPATH=[str(network_include_dir)])
