# Hive Code execution runner. Needs access to a Docker daemon to start sandbox
# containers. Give it NO application secrets: only RUNNER_TOKEN.
FROM python:3.13-slim
RUN apt-get update && apt-get install -y --no-install-recommends docker.io \
 && apt-get clean && rm -rf /var/lib/apt/lists/*
WORKDIR /runner
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY runner.py .
EXPOSE 9000
CMD ["uvicorn", "runner:app", "--host", "0.0.0.0", "--port", "9000"]
