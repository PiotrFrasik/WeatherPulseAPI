from django.urls import reverse
from rest_framework import status
from rest_framework.test import APITestCase

from weather.models import Station, WeatherMeasurement


class WeatherAPITestCase(APITestCase):
    def setUp(self):
        self.station1 = Station.objects.create(name="WARSZAWA", code="125", latitude=52.23, longitude=21.01)
        self.station2 = Station.objects.create(name="WŁODAWA", code="345", latitude=51.55, longitude=23.52)

        self.stations_url = reverse("station_list")
        self.stats_url = reverse("weather_stats")

    def test_get_stations_list_success(self):
        """Test retrieving the list of all weather stations successfully."""
        # Test request
        response = self.client.get(self.stations_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        # Check if returned two stations
        self.assertEqual(len(response.data["results"]), 2)

        # Checking if data is correct
        self.assertEqual(response.data["results"][0]["name"], "WARSZAWA")
        self.assertEqual(response.data["results"][1]["name"], "WŁODAWA")

    def test_station_search_filter(self):
        """Test filtering the list of weather stations by name using the 'search' query parameter."""
        # send a GET query with the search parameter ?search=WŁODAWA
        response = self.client.get(self.stations_url, {"search": "WŁODAWA"})

        self.assertEqual(response.status_code, status.HTTP_200_OK)

        # The filter should cut off Warsaw and return ONLY 1 station (Włodawa)
        self.assertEqual(len(response.data["results"]), 1)
        self.assertEqual(response.data["results"][0]["name"], "WŁODAWA")

    def test_weather_stats_calculation(self):
        """Test calculation of the weather statistics."""
        WeatherMeasurement.objects.create(station=self.station1, air_temp=20.2, ground_temp=12.5, humidity=80.0)
        WeatherMeasurement.objects.create(station=self.station1, air_temp=10.1, ground_temp=-3.5, humidity=60.0)

        response = self.client.get(self.stats_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        # Air temperature
        self.assertEqual(response.data["highest_air_temp"], 20.2)
        self.assertEqual(response.data["lowest_air_temp"], 10.1)
        # Averages are floats, so compare them with a tolerance
        self.assertAlmostEqual(response.data["average_air_temp"], 15.15)

        # Ground temperature
        self.assertEqual(response.data["highest_ground_temp"], 12.5)
        self.assertEqual(response.data["lowest_ground_temp"], -3.5)
        self.assertAlmostEqual(response.data["average_ground_temp"], 4.5)

        # Humidity
        self.assertAlmostEqual(response.data["average_humidity"], 70.0)

    def test_weather_stats_empty_database(self):
        """Test that all statistics are None when there are no measurements."""
        response = self.client.get(self.stats_url)
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        expected_fields = {
            "highest_air_temp",
            "lowest_air_temp",
            "average_air_temp",
            "highest_ground_temp",
            "lowest_ground_temp",
            "average_ground_temp",
            "average_humidity",
            "last_sync",
        }
        self.assertEqual(set(response.data), expected_fields)

        for field in expected_fields:
            with self.subTest(field=field):
                self.assertIsNone(response.data[field])
