# WeatherPulseAPI

**Live Demo:** [https://weatherpulseapi.onrender.com/api/schema/swagger-ui/](https://weatherpulseapi.onrender.com/api/schema/swagger-ui/)  
*(Note: As the project is hosted on a free cloud tier, the initial request may take up to 50 seconds to wake up the server).*

WeatherPulseAPI is a Django-based REST API that periodically aggregates real-time weather data from Poland's IMGW meteorological service using Celery and Redis. The system automatically stores these weather metrics in a PostgreSQL database and exposes clean API endpoints for weather stations, measurements, and statistics.

## Setup and Running

1. **Clone and navigate**:
   ```bash
   git clone https://github.com/PiotrFrasik/WeatherPulseAPI.git
   cd WeatherPulseAPI
   ```

2. **Environment Variables**:
   Copy `.env.example` to `.env` and update your variables:
   ```bash
   cp .env.example .env
   ```

3. **Start services**:
   ```bash
   docker compose up -d
   ```

4. **Dependencies** (the Django project lives in `backend/`; run the next steps there, [uv](https://docs.astral.sh/uv/) required):
   ```bash
   cd backend
   uv sync
   ```
   This installs Python 3.12 if needed, creates `.venv` and installs the exact versions from `uv.lock`. Add a package with `uv add <package>`.

5. **Migrations and Initial Data**:
   ```bash
   uv run python manage.py migrate
   uv run python manage.py fetch_weather
   ```

6. **Start Django & Celery**:
   - Run server: `uv run python manage.py runserver`
   - Run Celery (Windows): `uv run celery -A core worker -l info -P solo`

## API Endpoints

- `/api/` (GET) - API Root
- `/api/weather` (GET) - Weather measurements list
- `/api/weather/latest/` (GET) - Latest measurement of every station
- `/api/weather/stations/` (GET) - Weather stations list
- `/api/weather/stations/<code>/` (GET) - Station details with its latest measurement
- `/api/weather/stations/<code>/measurements/` (GET) - Measurements of one station from the last `hours` (default 24)
- `/api/weather/stats/` (GET) - Aggregated weather statistics
- `/api/schema/` (GET) - OpenAPI 3.0 schema
- `/api/docs/` (GET) - Swagger UI documentation

## Architecture & Fault Tolerance

- **Task Retries & Backoff**: Celery tasks use `@shared_task` configured with `autoretry_for=(Exception,)`, `retry_backoff=True`, and `max_retries=5` to automatically retry failed requests with exponential delay if the IMGW service is temporarily unavailable.
- **Request Timeouts**: HTTP requests to IMGW API enforce a 10-second timeout (`timeout=10`).
- **Idempotency**: Data ingestion uses `WeatherMeasurement.objects.update_or_create(station=..., air_temp_date=...)` along with a database constraint on `(station, air_temp_date)` to guarantee that re-fetching measurements never creates duplicate records.

## Running Tests

```bash
cd backend
uv run python manage.py test weather
```

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
