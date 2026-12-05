# Hive Code sandbox image: the environment user code runs in.
# No secrets, no network (enforced at `docker run`), non-root user.
FROM python:3.13-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends nodejs npm lua5.4 gcc g++ libc6-dev ruby \
 && ln -sf /usr/bin/lua5.4 /usr/local/bin/lua \
 && pip install --no-cache-dir pytest==8.* \
 && apt-get clean && rm -rf /var/lib/apt/lists/* /root/.cache \
 && useradd --uid 10001 --create-home --shell /usr/sbin/nologin sandbox

USER 10001:10001
WORKDIR /workspace
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 HOME=/tmp
