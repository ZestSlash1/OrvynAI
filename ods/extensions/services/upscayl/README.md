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
- **Generate**: new pictures and photo edits, on Colab with FLUX.2 klein, or new pictures on the home PC with Kandinsky 3 (below).
- **Kandinsky 3**: text to image on the home PC (heavy; first call downloads ~25 GB of weights on the host, needs most of a 12 GB GPU free; install with `host/install-kandinsky.ps1`).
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

Google gives this account one GPU machine at a time, so Enhance, Generate, Video and Muse Glimmer take turns. Enhance and
Generate show the machine, the GPU choice and the units left in their own panel, and can take over from another tool there.
Only use one Google account: Colab's rules forbid several accounts to get around its limits.

## Pictures and photo edits (Generate)
[FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4B) (Apache 2.0) runs on a Colab machine that starts
with the first picture. It needs only the Google sign-in from step 1 above.
- Without photos it makes a new picture. With photos it edits each one, or combines up to 4 into one picture.
- Any free GPU works: L4, then T4, G4 and A100. A T4 keeps the part that reads the prompt in 4 bits to fit its memory.
  In our tests on a T4, setup took 5 to 6 minutes, a new picture about 70 seconds, an edit about 90, and combining two photos 2 minutes.
- When Colab cannot start, or its units are used up, a new picture is made on the home PC if that is on. Edits need Colab.
- Photos are made smaller in the browser, and deleted here after each job. The newest 40 pictures are kept in `/data/images/pictures`.
- The machine stops with its Stop button, after `COLAB_IDLE_MINUTES` without a job, when the units are nearly used up, and when
  this service restarts.

A chat model can write the prompt: Qwen at home, or Muse Glimmer while it runs. Both are reached through LiteLLM with
`LITELLM_KEY`. Photos go to the model in a message before the request, because the home model server hands a photo that comes
with the request itself to Kandinsky SR. The writer declines edits that undress or sexualise a person in a photo.

## Muse Glimmer chat model (optional)
Runs [Muse Glimmer 1.5 30B Uncensored](https://huggingface.co/AtomicChat/Muse-Glimmer-1.5-30B-Uncensored-GGUF) on a Colab
machine, for chats and project tasks. Needs an outside model server at home (`EXTERNAL_LLM_*`), which answers whenever
Glimmer does not. One-time setup:
1. Sign in to Google as in step 1 above.
2. Set `ORVYN_STUDIO_URL=http://upscayl:8000` in `.env`, and recreate `litellm`, `dashboard-api` and `upscayl`.

Then choose it in the model menu of the chat. What happens:
- Studio asks Google for an L4. When there is none it asks at once for a T4, then a G4, then an A100, and begins again
  for up to 10 minutes. You can also pick one kind, which it asks for for up to 30 minutes, and change it meanwhile. The
  model at home keeps answering until Glimmer is ready.
- The machine downloads llama.cpp (a fixed build from its maintainers, each part checked by SHA-256) and the model, about
  19 GB. On a T4 this took 5 to 6 minutes in our tests. We have not been able to time an L4 yet.
- The model listens on the Colab machine only. `colab ssh` brings its port to this container, so it has no public address.
- LiteLLM asks Studio before each request for `ods/current` or `default` whether Glimmer answers now. Nothing restarts when
  the answer changes, and a request that names a model is never moved.
- The machine stops when you choose the home model or press Turn off, after `GLIMMER_IDLE_MINUTES` (default `15`) without
  a request, when contact is lost, and when this service restarts. Chats then go back to the model at home.
- When the Colab units are nearly used up (10 minutes left, or half a unit), the answer that is being written is finished,
  the machine stops, and the next request goes to the model at home. No machine is started without units.
- The model menu and the Projects page show what is left and for how long. A full bar is 600 units, a month of Colab Pro+.
  What a GPU uses in an hour is learned when it runs, and kept in `/data/gpu-rates.json`.

| GPU | Model file | Images | Notes |
|-----|------------|--------|-------|
| L4 | IQ4_XS, 15.2 GB | yes | The usual choice |
| A100, G4 | IQ4_XS, 15.2 GB | yes | Faster, and uses more units an hour |
| T4 | IQ3_S, 12.5 GB | no | Used 1.3 units an hour, read about 290 tokens a second and wrote about 7.5 |

The drafter file that the model's page offers is left out: people report crashes and damaged tool calls with it.

### Loading the home model on demand
`POST /home-model/load` asks the host service (`host/`) to start Strata's model when it is not running. The host service
needs `host/qwen.py` and `host/server.py` from this version. Set `QWEN_PROFILES` there when Strata has more than one profile.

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
