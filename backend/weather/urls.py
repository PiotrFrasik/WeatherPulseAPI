from django.urls import path

from .views import (
    LatestMeasurementListView,
    StationListView,
    StationMeasurementListView,
    StationRetrieveView,
    WeatherMeasurementListView,
    WeatherStatsView,
)

urlpatterns = [
    path("", WeatherMeasurementListView.as_view(), name="weather_measurement_list"),
    path("latest/", LatestMeasurementListView.as_view(), name="weather_measurement_latest"),
    path("stations/", StationListView.as_view(), name="station_list"),
    path("stations/<str:code>/", StationRetrieveView.as_view(), name="station_detail"),
    path("stations/<str:code>/measurements/", StationMeasurementListView.as_view(), name="station_measurements"),
    path("stats/", WeatherStatsView.as_view(), name="weather_stats"),
]
