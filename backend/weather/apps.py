from django.apps import AppConfig
from django.contrib.postgres.lookups import Unaccent
from django.db.models import CharField


class WeatherConfig(AppConfig):
    name = "weather"

    def ready(self):
        CharField.register_lookup(Unaccent)
