FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY requirements.txt .
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/* \
 && pip install --no-cache-dir -r requirements.txt && useradd --uid 10002 --create-home hive
COPY . .
RUN mkdir -p /app/data && chown -R hive /app/data
USER hive
EXPOSE 8000
# Runs database migrations, then starts the API. $PORT is set by hosts like Render.
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --proxy-headers --forwarded-allow-ips='*'"]
