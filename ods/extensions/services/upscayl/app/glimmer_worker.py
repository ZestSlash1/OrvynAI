"""Runs on the Colab machine: gets llama.cpp and a chat model, then serves it.

Studio sends this file with `colab exec`. GLIMMER_TASK is a base64 JSON object
that names the action. Lines starting with MARK report progress back as JSON.
"""

import base64
import contextlib
import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import threading
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

MARK = "@glimmer "
WORK = Path("/content/glimmer")
PROGRAM = WORK / "app" / "llama-server"
MODELS = WORK / "models"
LOG = WORK / "server.log"
PORT = 18080  # Colab uses 8080 itself
HEARTBEAT_SECONDS = 60

# llama.cpp b13642 as its maintainers publish it, in a container image, and the
# two NVIDIA libraries it needs that Colab lacks. Every piece is checked against
# its SHA-256. The CUDA 12 build works on every Colab GPU: the CUDA 13 build is
# newer than Colab's driver, which then refuses it on all but the L4.
REGISTRY = "https://ghcr.io/v2/ggml-org/llama.cpp/blobs/sha256:"
REGISTRY_TOKEN = "https://ghcr.io/token?scope=repository:ggml-org/llama.cpp:pull"
PYPI = "https://files.pythonhosted.org/packages/"
PIECES = (  # address, SHA-256, which of its files to keep
    (REGISTRY, "b033738bce04f760582999ad26fef3a7673c9d39399ad1e52e7deb12d6f2e93f", "app/"),
    (REGISTRY, "ef037114c59aa5eea4f73032bc9b1d9101db4dc1acb5363d274332ea32d3fcea", "app/llama-server"),
    (
        PYPI + "0d/9b/a997b638fcd068ad6e4d53b8551a7d30fe8b404d6f1804abf1df69838932/"
        "nvidia_cuda_runtime_cu12-12.8.90-py3-none-manylinux2014_x86_64.manylinux_2_17_x86_64.whl",
        "adade8dcbd0edf427b7204d480d6066d33902cab2a4707dcfc48a2d0fd44ab90",
        "/libcudart.so",
    ),
    (
        PYPI + "dc/61/e24b560ab2e2eaeb3c839129175fb330dfcfc29e5203196e5541a4c44682/"
        "nvidia_cublas_cu12-12.8.4.1-py3-none-manylinux_2_27_x86_64.whl",
        "8ac4e771d5a348c551b2a426eda6193c19aa630236b418086020df5ba9667142",
        "/libcublas",
    ),
)


def report(**event):
    print(MARK + json.dumps(event), flush=True)


def fetch_program():
    """Get llama.cpp and its libraries, then check that it can use the GPU."""
    PROGRAM.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(REGISTRY_TOKEN, timeout=30) as response:
        token = json.load(response)["token"]
    archive = WORK / "piece"
    for address, digest, wanted in PIECES:
        if address == REGISTRY:
            download(address + digest, digest, archive, {"Authorization": f"Bearer {token}"})
        else:
            download(address, digest, archive, {})
        unpack(archive, wanted)
        archive.unlink()
    check = subprocess.run([str(PROGRAM), "--list-devices"], capture_output=True, text=True, env=program_env())
    if check.returncode or "CUDA0" not in check.stdout + check.stderr:
        raise RuntimeError(f"llama.cpp cannot use this machine's GPU: {last_line(check.stdout + check.stderr)}")


def download(url, digest, path, headers):
    found = hashlib.sha256()
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=60) as response, path.open("wb") as file:
        while chunk := response.read(2**20):
            found.update(chunk)
            file.write(chunk)
    if found.hexdigest() != digest:
        raise RuntimeError("A part of llama.cpp arrived damaged. Try again.")


def unpack(archive, wanted):
    """Put the wanted files of an archive next to the program, without their folders."""
    if zipfile.is_zipfile(archive):
        with zipfile.ZipFile(archive) as wheel:
            for name in wheel.namelist():
                if wanted in name:
                    with wheel.open(name) as source, (PROGRAM.parent / Path(name).name).open("wb") as target:
                        shutil.copyfileobj(source, target)
        return
    with tarfile.open(archive) as layer:
        for member in layer:
            if wanted in member.name and not member.isdir():
                member.name = Path(member.name).name
                layer.extract(member, PROGRAM.parent, filter="data")


def program_env():
    return os.environ | {"LD_LIBRARY_PATH": f"{PROGRAM.parent}:/usr/lib64-nvidia"}


def last_line(text):
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return lines[-1][:300] if lines else "no details were given"


def fetch_models(task):
    """Download the model files, and report how many percent have arrived as the step."""
    os.environ["HF_HUB_DISABLE_PROGRESS_BARS"] = "1"
    from huggingface_hub import hf_hub_download

    finished = threading.Event()
    total = task["bytes"]

    def follow():
        while not finished.wait(3):
            done = sum(stored_bytes(path) for path in MODELS.rglob("*"))
            report(phase="Downloading the model", step=min(99, round(100 * done / total)))

    follower = threading.Thread(target=follow, daemon=True)
    follower.start()
    try:
        for filename in task["files"]:
            # token=False: the files are public, and asking Colab for a saved token takes 10 seconds.
            hf_hub_download(task["repo"], filename, revision=task["revision"], local_dir=MODELS, token=False)
    finally:
        finished.set()
        follower.join()


def stored_bytes(path):
    """What a file takes up on disk. Unfinished downloads reserve their full size at once."""
    try:
        return path.stat().st_blocks * 512
    except FileNotFoundError:  # renamed or removed between listing and reading it
        return 0


def setup(task):
    MODELS.mkdir(parents=True, exist_ok=True)
    report(phase="Getting llama.cpp")
    fetch_program()
    report(phase="Downloading the model", step=0)
    fetch_models(task)


def is_healthy():
    with contextlib.suppress(OSError, urllib.error.URLError):
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/health", timeout=5) as response:
            return response.status == 200
    return False


def serve(task):
    """Run the model server for as long as this machine lives.

    This keeps the notebook busy on purpose. Google takes an idle one away.
    """
    report(phase="Loading the model onto the GPU")
    command = [str(PROGRAM), "--host", "127.0.0.1", "--port", str(PORT), *task["options"]]
    with LOG.open("w") as log:
        server = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT, cwd=MODELS, env=program_env())
    while server.poll() is None and not is_healthy():
        time.sleep(1)
    while server.poll() is None:
        report(serving=True)
        with contextlib.suppress(subprocess.TimeoutExpired):
            server.wait(HEARTBEAT_SECONDS)
    raise RuntimeError(f"The model server stopped: {server_error()}")


def server_error():
    """Why the server stopped: the first error in its log, or else its last line."""
    lines = LOG.read_text(errors="replace").splitlines()
    first = next((line for line in lines if " E " in line), None)
    return last_line(first.split(" E ", 1)[1] if first else "\n".join(lines))


def main():
    report(started=True)
    task = json.loads(base64.b64decode(os.environ["GLIMMER_TASK"]))
    try:
        {"setup": setup, "serve": serve}[task["action"]](task)
    except Exception as exc:
        report(error=str(exc))  # shown in Orvyn; the traceback stays in the log
        raise
    report(done=True)


if __name__ == "__main__":
    main()
