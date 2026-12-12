from datetime import UTC, datetime

import requests
from django.core.management.base import BaseCommand
from django.utils.timezone import make_aware

from weather.limits import DIFFERENCE_TIME, value_in_range_or_none
from weather.models import Station, WeatherMeasurement

LINK = "https://danepubliczne.imgw.pl/api/data/meteo/"

# Model field -> IMGW field name
IMGW_FIELDS = {
    "ground_temp": "temperatura_gruntu",
    "air_temp": "temperatura_powietrza",
    "wind_speed": "wiatr_srednia_predkosc",
    "humidity": "wilgotnosc_wzgledna",
    "rainfall": "opad_10min",
}


class Command(BaseCommand):
    help = "Download actual weather from meteo-IMGW"

    def create_station_object(self, station_data):
        """Create a new station object"""
        try:
            return Station.objects.create(
                name=station_data["nazwa_stacji"],
                code=station_data["kod_stacji"],
                latitude=station_data["lat"],
                longitude=station_data["lon"],
            )
        except Exception as e:
            self.stdout.write(self.style.ERROR(f"Error creating station: {e}"))
        return None

    def create_weather_measurement_object(self, station_data):
        """Create a new weather measurement object"""

        def datetime_converting(datetime_str) -> datetime | None:
            """Converting str to datetime"""
            if datetime_str is None:
                return None
            # IMGW timestamps are UTC; set it explicitly, independent of TIME_ZONE.
            return make_aware(datetime.strptime(datetime_str, "%Y-%m-%d %H:%M:%S"), UTC)

        def float_converting(data) -> float | None:
            """Converting str to float"""
            if data is None:
                return None

            try:
                data = float(data)
            except ValueError:
                self.stdout.write(
                    self.style.WARNING(f"Invalid number {data!r} at station {station_data.get('kod_stacji')}")
                )
                data = None
            return data

        def parse_reading(field_name) -> float | None:
            """Get a reading from IMGW data for a model field, convert it to float and check its limits."""
            raw = station_data.get(IMGW_FIELDS[field_name])
            return value_in_range_or_none(float_converting(raw), field_name)

        def fresh_ground_temp_date(air_temp_date) -> datetime | None:
            ground_temp_date = datetime_converting(station_data.get("temperatura_gruntu_data"))

            if ground_temp_date is None or air_temp_date is None:
                return None

            time_difference = abs(air_temp_date - ground_temp_date)

            return ground_temp_date if time_difference <= DIFFERENCE_TIME else None

        def save_measurement(station, air_temp_date) -> tuple[WeatherMeasurement, bool] | None:
            readings = {field: parse_reading(field) for field in IMGW_FIELDS}

            ground_temp_date = fresh_ground_temp_date(air_temp_date)
            # drop ground_temp when its reading is stale
            if ground_temp_date is None:
                readings["ground_temp"] = None

            if all(value is None for value in readings.values()):
                return None

            return WeatherMeasurement.objects.update_or_create(
                station=station,
                air_temp_date=air_temp_date,
                defaults={
                    **readings,
                    "ground_temp_date": ground_temp_date,
                },
            )

        try:
            station = Station.objects.get(code=station_data["kod_stacji"])
            air_temp_date = datetime_converting(station_data.get("temperatura_powietrza_data"))
            return save_measurement(station, air_temp_date)

        except Exception as e:
            self.stdout.write(self.style.ERROR(f"Error getting object - station : {e}"))
        return None

    def handle(self, *args, **kwargs):
        # Download weather's data from IMGW
        try:
            data = requests.get(LINK, timeout=10)
        except Exception as e:
            self.stdout.write(self.style.ERROR(f"Error downloading data: {e}"))
            return

        if data.status_code != 200:
            self.stdout.write(self.style.ERROR(f"IMGW returned HTTP {data.status_code}"))
            return

        try:
            stations_data = data.json()
        except ValueError as e:
            self.stdout.write(self.style.ERROR(f"IMGW returned invalid JSON: {e}"))
            return

        existing_station_codes = set(Station.objects.values_list("code", flat=True))

        if isinstance(stations_data, list):
            # Check if station already exists
            for station_info in stations_data:
                if station_info["kod_stacji"] not in existing_station_codes:
                    self.create_station_object(station_info)
                    # Update the set of existing station codes
                    existing_station_codes.add(station_info["kod_stacji"])
                # Create weather measurement object
                self.create_weather_measurement_object(station_info)
