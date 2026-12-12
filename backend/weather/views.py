from datetime import timedelta

from django.db.models import Avg, F, Max, Min
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.filters import OrderingFilter, SearchFilter
from rest_framework.generics import ListAPIView, RetrieveAPIView
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Station, WeatherMeasurement
from .serializers import StationDetailSerializer, StationSerializer, WeatherMeasurementSerializer

MAX_HOURS = 168  # 24 * 7 = 7 days


def parse_hours(request, default):
    """Return the ?hours= query param as an int in 1..MAX_HOURS, or `default` when it is absent."""
    value = request.query_params.get("hours")
    if value is None:
        return default
    try:
        hours = int(value)
    except ValueError:
        hours = None
    if hours is None or not 1 <= hours <= MAX_HOURS:
        raise ValidationError({"hours": f"Must be an integer between 1 and {MAX_HOURS}."})
    return hours


class StationListView(ListAPIView):
    queryset = Station.objects.all()
    serializer_class = StationSerializer
    filter_backends = [OrderingFilter, SearchFilter]
    ordering_fields = ["name"]
    ordering = ["name"]

    def get_queryset(self):
        search_value = self.request.query_params.get("search")
        if search_value:
            return Station.objects.filter(name__unaccent__icontains=search_value)
        else:
            return Station.objects.all()


class StationRetrieveView(RetrieveAPIView):
    queryset = Station.objects.all()
    serializer_class = StationDetailSerializer
    lookup_field = "code"


class StationMeasurementListView(ListAPIView):
    serializer_class = WeatherMeasurementSerializer
    pagination_class = None
    filter_backends = [OrderingFilter]
    ordering_fields = ["air_temp_date"]
    ordering = ["-air_temp_date"]

    def get_queryset(self):
        station = get_object_or_404(Station, code=self.kwargs["code"])
        hours = parse_hours(self.request, default=24)
        cutoff = timezone.now() - timedelta(hours=hours)
        return WeatherMeasurement.objects.filter(station=station, air_temp_date__gte=cutoff).select_related("station")


class WeatherMeasurementListView(ListAPIView):
    queryset = WeatherMeasurement.objects.all()
    serializer_class = WeatherMeasurementSerializer
    filter_backends = [OrderingFilter, SearchFilter]
    search_fields = ["station__name"]
    ordering_fields = ["station__name", "created_at"]
    ordering = ["-created_at"]  # Default sorting


class LatestMeasurementListView(ListAPIView):
    serializer_class = WeatherMeasurementSerializer
    pagination_class = None

    def get_queryset(self):
        hours = parse_hours(self.request, default=3)
        cutoff = timezone.now() - timedelta(hours=hours)
        queryset = (
            WeatherMeasurement.objects.filter(air_temp_date__gte=cutoff)
            .select_related("station")
            .order_by("station_id", F("air_temp_date").desc(nulls_last=True), "-created_at")
            .distinct("station_id")
        )
        return queryset


class WeatherStatsView(APIView):
    def get(self, request, *args, **kwargs):
        queryset = WeatherMeasurement.objects.all()
        station_code = request.query_params.get("station")
        if station_code:
            station = get_object_or_404(Station, code=station_code)
            queryset = queryset.filter(station=station)

        hours = parse_hours(request, default=None)
        if hours is not None:
            cutoff = timezone.now() - timedelta(hours=hours)
            queryset = queryset.filter(air_temp_date__gte=cutoff)

        stats = queryset.aggregate(
            # Air temp
            highest_air_temp=Max("air_temp"),
            lowest_air_temp=Min("air_temp"),
            average_air_temp=Avg("air_temp"),
            # Ground temp
            highest_ground_temp=Max("ground_temp"),
            lowest_ground_temp=Min("ground_temp"),
            average_ground_temp=Avg("ground_temp"),
            # Humidity
            average_humidity=Avg("humidity"),
        )

        stats["last_sync"] = WeatherMeasurement.objects.aggregate(last_sync=Max("created_at"))["last_sync"]

        return Response(stats)
