FROM python:3.11-slim@sha256:61e01f72680f86a5279ad510818ab7b2ee9f049822589d4e34e33e044360356c
WORKDIR /service
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt && useradd --uid 10001 --no-create-home finance
COPY . .
USER finance
CMD ["uvicorn","main:app","--host","0.0.0.0","--port","8008","--no-access-log","--timeout-graceful-shutdown","8"]
