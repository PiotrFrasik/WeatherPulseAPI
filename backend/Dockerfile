FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.12.7 /uv /uvx /bin/

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/venv \
    PATH="/opt/venv/bin:$PATH"

WORKDIR /app

# Create non-privileged user
RUN adduser --disabled-password --no-create-home appuser

COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev

COPY . .
RUN SECRET_KEY=dummy DB_PASSWORD=dummy python manage.py collectstatic --noinput
RUN chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

CMD sh -c "python manage.py migrate && python manage.py fetch_weather && gunicorn core.wsgi:application --bind 0.0.0.0:8000 --workers 3"
