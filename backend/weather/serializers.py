from django.db.models import F
from rest_framework import serializers

from .models import Station, WeatherMeasurement


class StationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Station
        fields = ["id", "code", "name", "latitude", "longitude"]


class StationDetailSerializer(StationSerializer):
    latest = serializers.SerializerMethodField()

    class Meta(StationSerializer.Meta):
        fields = StationSerializer.Meta.fields + ["latest"]

    def get_latest(self, obj):
        measurements = obj.measurements.order_by(F("air_temp_date").desc(nulls_last=True)).first()
        return WeatherMeasurementSerializer(measurements).data if measurements else None


class WeatherMeasurementSerializer(serializers.ModelSerializer):
    station = serializers.CharField(source="station.name", read_only=True)
    station_code = serializers.CharField(source="station.code", read_only=True)

    class Meta:
        model = WeatherMeasurement
        fields = [
            "id",
            "station",
            "station_code",
            "created_at",
            "ground_temp",
            "ground_temp_date",
            "air_temp",
            "air_temp_date",
            "wind_speed",
            "humidity",
            "rainfall",
        ]
