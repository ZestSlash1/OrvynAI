# Upscayl Extension

Image upscaling for Orvyn via two parts:
1. **Host service** (`host/`): native Windows FastAPI wrapper around `upscayl-bin` on a GPU machine.
2. **Orvyn extension** (`app/`): Docker FastAPI proxy forwarding requests to the host over Tailscale (disabled by default).

## Host Setup (Windows GPU machine)
1. Run `host/install.ps1` to set up the Python environment and dependencies.
2. Set `UPSCAYL_TOKEN` to a shared bearer secret.
3. Set `UPSCAYL_BIND` to your Tailscale IP and run `host/run.ps1`.

## Enable in Orvyn
1. Set `UPSCAYL_REMOTE_URL` (e.g. `http://<tailscale-ip>:8000`) and `UPSCAYL_TOKEN` in your environment.
2. Start the `upscayl` service.

## Tools
- **Upscayl**: upscale an image.
- **Kandinsky 3**: text to image (heavy; first call downloads ~25 GB of weights on the host, needs most of a 12 GB GPU free; install with `host/install-kandinsky.ps1`).
- Web UI is served at `/` on port 3055.
- The UI is reachable in the dashboard at `/image-tools/` (sign-in required).

- **Kandinsky SR 2.0**: enhance an image. Runs on whichever GPU the proxy at `KANDINSKY_SR_URL` has online.
- **MiniMax H3**: text to a short video with sound. Runs only on a Google Colab L4.

## Google Colab GPU (optional)
The GPU menu can start and stop a Colab machine with Google's `colab` command line tool. One-time setup:
1. Sign in: `docker exec -it ods-upscayl colab usage`, open the link it prints and paste the code back.
2. Add the notebook that runs the Kandinsky SR worker: `docker cp worker.ipynb ods-upscayl:/data/colab-worker.ipynb`.
   It must read `ORVYN_REGISTER_TOKEN` from the environment (Colab's Secrets panel is not available here) and register
   with the proxy as provider `colab`. It is also given `KANDINSKY_IDLE_TIMEOUT_SEC` and should stop itself when idle.
3. Set `ORVYN_REGISTER_TOKEN` in `.env` and recreate the container.

A running machine uses compute units. It is stopped by the Stop button, after `COLAB_IDLE_MINUTES` (default `5`)
without a job, when the worker fails or disappears, and when this service restarts. `COLAB_GPU` (default `L4`) picks
the machine. The sign-in and notebook live in the `upscayl-data` volume. Worker output is in `/data/run/worker.log`.

## MiniMax H3 video (optional)
Making a video starts its own Colab L4, sends it the video program, downloads about 33 GB of weights there, and makes
the clip. In our tests setup took about 2 minutes, a 2 second 640x384 clip about 2 minutes, and a 5 second 960x544 clip
about 7 minutes. One-time setup:
1. Sign in to Google as in step 1 above.
2. Run `colab/minimax-h3-test.ipynb` in Colab on an L4. Its first run builds the video program, which takes about 25
   minutes. Save it with `DOWNLOAD_PROGRAM` in step 5.
3. Copy it in: `docker exec ods-upscayl mkdir -p /data/h3 && docker cp sd-cli-addada6-cuda89.gz ods-upscayl:/data/h3/`

- The [H3 licence](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE) excludes the EU, UK, South Korea and US.
  Each new machine's country is checked before any weights are downloaded. Up to 4 machines are tried.
- Enhance and Video cannot use Colab at the same time, because Google may refuse a second L4.
- The machine stops with its Stop button, after `COLAB_IDLE_MINUTES` without a job, and when this service restarts.
- The newest 20 clips are kept in `/data/h3/clips`. The last run's log is `/content/h3/last-clip.log` on the machine.
- To change the program version, update `SD_COMMIT` in the notebook and `PROGRAM` in `app/h3.py` together.

Tests: `pip install pytest`, then `pytest tests/`.

## Qwen GPU Offload
- Image jobs automatically stop running Strata Qwen instances before using the GPU.
- Set `QWEN_OFFLOAD=0` to disable offloading, or `QWEN_PROFILES` (comma-separated) to limit which profiles are managed.
- Stopped Qwen instances are restarted automatically after `QWEN_RESTORE_IDLE_S` (default `300`) seconds with no image job.

## License Note
`upscayl-bin` and its models are licensed under AGPL-3.0 and are not bundled in this repository.
