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

## License Note
`upscayl-bin` and its models are licensed under AGPL-3.0 and are not bundled in this repository.
