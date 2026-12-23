FROM python:3.12-slim

WORKDIR /app

# The private link to a model that runs on Colab is an SSH connection.
RUN apt-get update && apt-get install -y --no-install-recommends openssh-client && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app

# /data holds the Google sign-in and the Colab worker notebook. It is a volume,
# and HOME points there so `docker exec ... colab` and the app share one sign-in.
RUN useradd --create-home --uid 1000 appuser \
    && mkdir -m 700 /data && chown -R appuser:appuser /app /data
ENV HOME=/data PYTHON_KEYRING_BACKEND=keyrings.alt.file.PlaintextKeyring
USER appuser

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
