import os
import re
import subprocess
import uuid
from datetime import datetime, timezone
from pathlib import Path


def _git(repo, *args, input_text=None, check=True):
    environment = os.environ.copy()
    environment.update({
        "GIT_TERMINAL_PROMPT": "0",
        "GCM_INTERACTIVE": "Never",
        "GIT_AUTHOR_NAME": "Chikobot Build Counter",
        "GIT_AUTHOR_EMAIL": "build-counter@invalid",
        "GIT_COMMITTER_NAME": "Chikobot Build Counter",
        "GIT_COMMITTER_EMAIL": "build-counter@invalid",
    })
    try:
        result = subprocess.run(
            ["git", "-C", str(repo), *args], input=input_text,
            capture_output=True, text=True, env=environment, timeout=60)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise RuntimeError("Unable to run Git for the shared build counter.") from error
    if check and result.returncode:
        raise RuntimeError(
            "Shared build counter Git operation failed ({}). Check the remote, "
            "network, and push permissions.".format(args[0]))
    return result


def _remote_tip(repo, remote, ref):
    output = _git(repo, "ls-remote", "--refs", remote, ref).stdout.strip()
    if not output:
        return ""
    fields = output.split()
    if len(fields) != 2 or fields[1] != ref or not re.fullmatch(r"[0-9a-f]{40,64}", fields[0]):
        raise RuntimeError("Invalid shared build counter reference.")
    return fields[0]


def allocate_version(repo, remote, channel, day=None):
    if channel not in ("a", "b", "r"):
        raise ValueError("custom_release_channel must be a, b, or r.")
    if not remote or remote.startswith("-"):
        raise ValueError("A valid shared build counter remote is required.")
    date = day or datetime.now(timezone.utc).date()
    date_text = date.strftime("%Y%m%d")
    ref = "refs/heads/chiko-build-counter/" + date_text
    repo = Path(repo)
    tree = _git(repo, "mktree", input_text="").stdout.strip()

    for _ in range(20):
        previous = _remote_tip(repo, remote, ref)
        count = 0
        if previous:
            _git(repo, "fetch", "--no-tags", "--no-write-fetch-head", remote, ref)
            if _git(repo, "cat-file", "-e", previous + "^{commit}", check=False).returncode:
                continue
            message = _git(repo, "show", "-s", "--format=%B", previous).stdout.strip()
            match = re.fullmatch(
                r"Chikobot build counter " + date_text + r" ([0-9]{4})\nnonce [0-9a-f]{32}", message)
            if not match:
                raise RuntimeError("Shared build counter branch contains an invalid counter.")
            count = int(match.group(1))
        if count >= 9999:
            raise RuntimeError("The shared build counter has reached 9999 for " + date_text + ".")
        count += 1
        args = ["commit-tree", tree]
        if previous:
            args.extend(["-p", previous])
        commit = _git(repo, *args, input_text="Chikobot build counter {} {:04d}\nnonce {}\n".format(
            date_text, count, uuid.uuid4().hex)).stdout.strip()
        result = _git(repo, "push", "--porcelain", "--no-follow-tags", "--force-with-lease={}:{}".format(ref, previous),
                      remote, "{}:{}".format(commit, ref), check=False)
        if result.returncode == 0:
            return "{}{}{:04d}".format(channel, date_text, count)
        if _remote_tip(repo, remote, ref) == previous:
            raise RuntimeError("Could not update the shared build counter. Check push permissions and branch protection.")
    raise RuntimeError("Shared build counter changed repeatedly; retry the build.")
