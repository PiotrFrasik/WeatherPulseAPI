from django.db.models import Avg, F, Max, Min
from rest_framework.filters import OrderingFilter, SearchFilter
from rest_framework.generics import ListAPIView, RetrieveAPIView
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import Station, WeatherMeasurement
from .serializers import StationDetailSerializer, StationSerializer, WeatherMeasurementSerializer


class StationListView(ListAPIView):
    queryset = Station.objects.all()
    serializer_class = StationSerializer
    filter_backends = [OrderingFilter, SearchFilter]
    ordering_fields = ["name"]
    ordering = ["name"]
    search_fields = ["name"]


class StationRetrieveView(RetrieveAPIView):
    queryset = Station.objects.all()
    serializer_class = StationDetailSerializer
    lookup_field = "code"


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
        queryset = (
            WeatherMeasurement.objects.select_related("station")
            .order_by("station_id", F("air_temp_date").desc(nulls_last=True), "-created_at")
            .distinct("station_id")
        )
        return queryset


class WeatherStatsView(APIView):
    def get(self, request, *args, **kwargs):
        stats = WeatherMeasurement.objects.aggregate(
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

        return Response(stats)
