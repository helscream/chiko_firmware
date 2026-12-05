import gzip
from pathlib import Path

Import("env")

project_dir = Path(env.subst("$PROJECT_DIR"))
build_dir = Path(env.subst("$BUILD_DIR"))
output_dir = build_dir / "generated"
output_dir.mkdir(parents=True, exist_ok=True)

pages = (
    ("REMOTE_PAGE_GZIP", "remote.html"),
    ("CUSTOM_ACTIONS_PAGE_GZIP", "actions.html"),
    ("ACTS_PAGE_GZIP", "acts.html"),
    ("CALIBRATION_PAGE_GZIP", "calibration.html"),
    ("SETTINGS_PAGE_GZIP", "settings.html"),
)

lines = []
for symbol, filename in pages:
    source = (project_dir / "lib" / "chiko_wifi" / "web_pages" / filename)
    compressed = gzip.compress(source.read_bytes(), compresslevel=9, mtime=0)
    lines.append("const uint8_t {}[] PROGMEM = {{".format(symbol))
    for start in range(0, len(compressed), 16):
        chunk = compressed[start:start + 16]
        lines.append("  " + ", ".join("0x{:02x}".format(byte) for byte in chunk) + ",")
    lines.append("};")

header = "\n".join(lines) + "\n"
output = output_dir / "generated_web_pages.h"
if not output.exists() or output.read_text(encoding="ascii") != header:
    output.write_text(header, encoding="ascii")

env.Append(CPPPATH=[str(output_dir)])
