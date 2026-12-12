from django.core.management.base import BaseCommand
from django.db.models import F, Q

from weather.limits import DIFFERENCE_TIME, LIMITS
from weather.models import WeatherMeasurement


class Command(BaseCommand):
    help = "Clean base with wrong value"

    def handle(self, *args, **kwargs):
        for field, (low, high) in LIMITS.items():
            out_of_range = Q(**{f"{field}__lt": low}) | Q(**{f"{field}__gt": high})
            count = WeatherMeasurement.objects.filter(out_of_range).update(**{field: None})
            self.stdout.write(f"{field}: {count} rows cleaned (limits)")

        stale = (
            Q(ground_temp_date__isnull=True)
            | Q(ground_temp_date__lt=F("air_temp_date") - DIFFERENCE_TIME)
            | Q(
                ground_temp_date__gt=F("air_temp_date") + DIFFERENCE_TIME
            )  # wrong date, error from the measuring device
        )
        count = (
            WeatherMeasurement.objects.exclude(ground_temp=None)
            .filter(stale)
            .update(ground_temp=None, ground_temp_date=None)
        )
        self.stdout.write(f"stale ground_temp: {count} rows cleaned (date)")
