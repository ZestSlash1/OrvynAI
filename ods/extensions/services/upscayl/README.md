# Upscayl Extension

Image upscaling for Orvyn via two parts:
1. **Host service** (`host/`): native Windows FastAPI wrapper around `upscayl-bin` on a GPU machine.
2. **Orvyn extension** (`app/`): Docker FastAPI proxy forwarding requests to the host over Tailscale (disabled by default).

## Host Setup (Windows GPU machine)
1. Run `host/install.ps1` to set up the Python environment and dependencies.
2. Set `UPSCAYL_TOKEN` to a shared bearer secret.
3. Set `UPSCAYL_BIND` to your Tailscale IP and run `host/run.ps1`.

## Enable in Orvyn
1. Rename `compose.yaml.disabled` to `compose.yaml`.
2. Set `UPSCAYL_REMOTE_URL` (e.g. `http://<tailscale-ip>:8000`) and `UPSCAYL_TOKEN` in your environment.

## Tools
- **Upscayl**: upscale an image.
- **Kandinsky 3**: text to image (heavy; first call downloads ~25 GB of weights on the host, needs most of a 12 GB GPU free; install with `host/install-kandinsky.ps1`).
- Web UI is served at `/` on port 3055.
- The UI is reachable in the dashboard at `/image-tools/` (sign-in required).

## Qwen GPU Offload
- Image jobs automatically stop running Strata Qwen instances before using the GPU.
- Set `QWEN_OFFLOAD=0` to disable offloading, or `QWEN_PROFILES` (comma-separated) to limit which profiles are managed.
- Stopped Qwen instances are restarted automatically after `QWEN_RESTORE_IDLE_S` (default `300`) seconds with no image job.

## License Note
`upscayl-bin` and its models are licensed under AGPL-3.0 and are not bundled in this repository.
