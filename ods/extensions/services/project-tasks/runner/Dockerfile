# What a project task works in: OpenCode, git, and the usual tools for web and
# Python projects. bin/project_tasks.py builds and runs it, and passes the
# reviewed OpenCode release from installers/lib/opencode-release.tsv.
FROM node:22-bookworm@sha256:9e8b1147e80ab337b0f2f41bfac690fea276ca07260da6131096cee403152d63

RUN apt-get update \
    && apt-get install -y --no-install-recommends jq python3-pip python3-venv ripgrep sqlite3 \
    && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir --break-system-packages uv==0.14.0 \
    && corepack enable

ARG OPENCODE_URL
ARG OPENCODE_SHA256
RUN curl -fsSL "$OPENCODE_URL" -o /tmp/opencode.tar.gz \
    && echo "$OPENCODE_SHA256  /tmp/opencode.tar.gz" | sha256sum --check --quiet \
    && tar -xzf /tmp/opencode.tar.gz -C /usr/local/bin opencode \
    && rm /tmp/opencode.tar.gz \
    && opencode --version

COPY start-task /usr/local/bin/start-task
RUN chmod 755 /usr/local/bin/start-task

WORKDIR /work
